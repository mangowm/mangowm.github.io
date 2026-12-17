import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { resetFluxerDiscovery } from "./fluxer.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const CHANNEL = "123456789012345678";
const MESSAGE = "987654321098765432";
const FLUXER_CHANNEL = "1234567890";
const FLUXER_MESSAGE = "9876543210";
const SECRET = "gateway-secret";
const EMBEDS = [{ title: "Hello", description: "Edited", color: 0xd97706 }];

const env = { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: SECRET };
const fluxerEnv = {
  DISCORD_BOT_TOKEN: "bot-token",
  GATEWAY_SECRET: SECRET,
  FLUXER_BOT_TOKEN: "fluxer-token",
};
const fluxerDiscovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
    webapp: "https://fluxer.test",
  },
};
const deps = {
  getGateway: () => ({
    start: async () => ({}),
    state: async () => ({}),
    importLevels: async () => 0,
    exportLevels: async () => [],
  }),
};

type FetchInit = RequestInit & { headers: Record<string, string>; body: any };
type FetchCall = { url: string; init: FetchInit };

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const edit = (body: unknown, secret = SECRET): Request =>
  new Request("https://worker.test/messages", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-gateway-secret": secret },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const run = (request: Request): Promise<Response> => handle(request, env, deps);
const runFluxer = (request: Request): Promise<Response> => handle(request, fluxerEnv, deps);

function stubDiscord(status = 200, body = "{}"): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: urlOf(input), init: init as FetchInit });
      return new Response(body, { status });
    }),
  );
  return calls;
}

const discoveryUrl = "https://fluxer.com/.well-known/fluxer";

function stubFluxer(options: { status?: number; body?: string; discovery?: unknown } = {}) {
  const { status = 200, body = "{}", discovery = fluxerDiscovery } = options;
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url === discoveryUrl) {
        return new Response(JSON.stringify(discovery), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      calls.push({ url, init: init as FetchInit });
      return new Response(body, { status });
    }),
  );
  return calls;
}

afterEach(() => {
  resetFluxerDiscovery();
  vi.unstubAllGlobals();
});

describe("edit endpoint", () => {
  it("rejects a request without the gateway secret", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit(
        { channelId: CHANNEL, messageId: MESSAGE, platform: "discord", embeds: EMBEDS },
        "wrong",
      ),
    );

    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("patches embeds and relays the Discord response", async () => {
    const calls = stubDiscord(200, '{"id":"987654321098765432"}');
    const response = await run(
      edit({ channelId: CHANNEL, messageId: MESSAGE, platform: "discord", embeds: EMBEDS }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual({ id: MESSAGE });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://discord.com/api/v10/channels/${CHANNEL}/messages/${MESSAGE}`,
    );
    expect(calls[0].init.method).toBe("PATCH");
    expect(calls[0].init.headers.authorization).toBe("Bot bot-token");
    expect(calls[0].init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[0].init.body)).toEqual({ embeds: EMBEDS });
  });

  it("normalizes embeds before patching", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({
        channelId: CHANNEL,
        messageId: MESSAGE,
        platform: "discord",
        embeds: [{ title: "  Hello  ", color: "#d97706" }],
      }),
    );

    expect(response.status).toBe(200);
    expect(JSON.parse(calls[0].init.body)).toEqual({
      embeds: [{ title: "Hello", color: 0xd97706 }],
    });
  });

  it("rejects an invalid channel", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({ channelId: "nope", messageId: MESSAGE, platform: "discord", embeds: EMBEDS }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid channelId" });
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid message", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({ channelId: CHANNEL, messageId: "nope", platform: "discord", embeds: EMBEDS }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid messageId" });
    expect(calls).toHaveLength(0);
  });

  it("rejects fields other than channelId, messageId and embeds", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({
        channelId: CHANNEL,
        messageId: MESSAGE,
        platform: "discord",
        embeds: EMBEDS,
        content: "hi",
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unsupported fields: content" });
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid embed", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({
        channelId: CHANNEL,
        messageId: MESSAGE,
        platform: "discord",
        embeds: [{ title: "a".repeat(257) }],
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "embeds[0].title must be at most 256 characters",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing or empty embed list", async () => {
    const calls = stubDiscord();

    expect(
      (await run(edit({ channelId: CHANNEL, messageId: MESSAGE, platform: "discord" }))).status,
    ).toBe(400);
    expect(
      (await run(edit({ channelId: CHANNEL, messageId: MESSAGE, platform: "discord", embeds: [] })))
        .status,
    ).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects malformed json", async () => {
    const calls = stubDiscord();
    const response = await run(edit("{"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid json" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a non-object body", async () => {
    const calls = stubDiscord();
    const response = await run(edit([]));

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("relays a Discord error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(404, '{"message":"Unknown Message","code":10008}');
    const response = await run(
      edit({ channelId: CHANNEL, messageId: MESSAGE, platform: "discord", embeds: EMBEDS }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: 10008 });
  });

  it("reports a Discord network failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const response = await run(
      edit({ channelId: CHANNEL, messageId: MESSAGE, platform: "discord", embeds: EMBEDS }),
    );
    expect(response.status).toBe(502);
  });

  it("rejects other methods", async () => {
    const response = await run(
      new Request("https://worker.test/messages", {
        headers: { "x-gateway-secret": SECRET },
      }),
    );

    expect(response.status).toBe(405);
  });
});

describe("edit endpoint (fluxer)", () => {
  it("patches embeds through the Fluxer API", async () => {
    const calls = stubFluxer({ status: 200, body: `{"id":"${FLUXER_MESSAGE}"}` });
    const response = await runFluxer(
      edit({
        channelId: FLUXER_CHANNEL,
        messageId: FLUXER_MESSAGE,
        platform: "fluxer",
        embeds: EMBEDS,
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: FLUXER_MESSAGE });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://fluxer.test/api/channels/${FLUXER_CHANNEL}/messages/${FLUXER_MESSAGE}`,
    );
    expect(calls[0].init.method).toBe("PATCH");
    expect(calls[0].init.headers.authorization).toBe("Bot fluxer-token");
    expect(calls[0].init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[0].init.body)).toEqual({ embeds: EMBEDS });
  });

  it("accepts an explicit discord platform with unchanged payloads", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({
        channelId: CHANNEL,
        messageId: MESSAGE,
        platform: "discord",
        embeds: EMBEDS,
      }),
    );

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://discord.com/api/v10/channels/${CHANNEL}/messages/${MESSAGE}`,
    );
    expect(calls[0].init.headers.authorization).toBe("Bot bot-token");
    expect(JSON.parse(calls[0].init.body)).toEqual({ embeds: EMBEDS });
  });

  it("rejects invalid platforms", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({
        channelId: CHANNEL,
        messageId: MESSAGE,
        platform: "matrix",
        embeds: EMBEDS,
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing platform without making a fetch", async () => {
    const calls = stubDiscord();
    const response = await run(edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(calls).toHaveLength(0);
  });

  it("validates channel and message IDs per platform", async () => {
    const calls = stubDiscord();
    const discordShort = await run(
      edit({
        channelId: FLUXER_CHANNEL,
        messageId: FLUXER_MESSAGE,
        platform: "discord",
        embeds: EMBEDS,
      }),
    );
    expect(discordShort.status).toBe(400);
    await expect(discordShort.json()).resolves.toEqual({ error: "invalid channelId" });

    const fluxerLong = await runFluxer(
      edit({
        channelId: FLUXER_CHANNEL,
        messageId: "1".repeat(23),
        platform: "fluxer",
        embeds: EMBEDS,
      }),
    );
    expect(fluxerLong.status).toBe(400);
    await expect(fluxerLong.json()).resolves.toEqual({ error: "invalid messageId" });
    expect(calls).toHaveLength(0);
  });

  it("does not fall back to Discord when the Fluxer token is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubDiscord();
    const response = await handle(
      edit({
        channelId: FLUXER_CHANNEL,
        messageId: FLUXER_MESSAGE,
        platform: "fluxer",
        embeds: EMBEDS,
      }),
      { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: SECRET },
      deps,
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "fluxer unavailable" });
    expect(calls).toHaveLength(0);
  });

  it("reports a Fluxer network failure without falling back to Discord", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input);
        if (url === discoveryUrl) {
          return new Response(JSON.stringify(fluxerDiscovery), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        urls.push(url);
        throw new Error("offline");
      }),
    );

    const response = await runFluxer(
      edit({
        channelId: FLUXER_CHANNEL,
        messageId: FLUXER_MESSAGE,
        platform: "fluxer",
        embeds: EMBEDS,
      }),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "fluxer unavailable" });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((url) => url.startsWith("https://fluxer.test/api/"))).toBe(true);
    expect(urls.some((url) => url.includes("discord.com"))).toBe(false);
  });
});
