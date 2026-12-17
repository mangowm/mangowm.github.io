import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { resetFluxerDiscovery } from "./fluxer.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const CHANNEL = "123456789012345678";
const FLUXER_CHANNEL = "1234567890";
const SECRET = "gateway-secret";
const EMBEDS = [{ title: "Hello", description: "From mao", color: 0xd97706 }];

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

const send = (body: unknown, secret = SECRET) =>
  new Request("https://worker.test/send", {
    method: "POST",
    headers: { "content-type": "application/json", "x-gateway-secret": secret },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const run = (request: Request) => handle(request, env, deps);
const runFluxer = (request: Request) => handle(request, fluxerEnv, deps);

function sendFile(
  body: unknown,
  file: { data: string; type: string; filename: string },
  secret = SECRET,
) {
  const form = new FormData();
  form.set("payload_json", JSON.stringify(body));
  form.set("files[0]", new Blob([file.data], { type: file.type }), file.filename);
  return new Request("https://worker.test/send", {
    method: "POST",
    headers: { "x-gateway-secret": secret },
    body: form,
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

type FetchInit = RequestInit & { headers: Record<string, string>; body: any };
type FetchCall = { url: string; init: FetchInit };

function stubDiscord(status = 200, body = "{}") {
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

function stubFluxer(
  options: {
    status?: number;
    body?: string;
    discovery?: unknown;
  } = {},
) {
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

describe("send endpoint", () => {
  it("rejects a request without the gateway secret", async () => {
    const calls = stubDiscord();
    const response = await run(
      send({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }, "wrong"),
    );

    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("posts embeds and relays the Discord response", async () => {
    const calls = stubDiscord(200, '{"id":"1"}');
    const response = await run(send({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual({ id: "1" });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/channels/${CHANNEL}/messages`);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.authorization).toBe("Bot bot-token");
    expect(calls[0].init.headers["content-type"]).toBe("application/json");
    expect(calls[0].init.headers["user-agent"]).toContain("DiscordBot");

    expect(JSON.parse(calls[0].init.body)).toEqual({ embeds: EMBEDS });
  });

  it("uses uploaded files in embed image URLs", async () => {
    const calls = stubDiscord();
    const response = await run(
      sendFile(
        {
          channelId: CHANNEL,
          platform: "discord",
          embeds: [{ title: "Screenshot", image: { url: "attachment://screen.png" } }],
        },
        { data: "image bytes", type: "image/png", filename: "screen.png" },
      ),
    );

    expect(response.status).toBe(200);
    const payload = JSON.parse(calls[0].init.body.get("payload_json"));
    expect(payload.embeds[0].image.url).toBe("attachment://screen.png");
    expect(payload.attachments).toEqual([{ id: 0, filename: "screen.png" }]);
  });

  it("rejects embed image references without a matching attachment", async () => {
    const calls = stubDiscord();
    const response = await run(
      send({
        channelId: CHANNEL,
        platform: "discord",
        embeds: [{ title: "Missing", image: { url: "attachment://missing.png" } }],
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "embeds[0].image.url references an attachment that is not being uploaded",
    });
    expect(calls).toHaveLength(0);
  });

  it("uploads one file with validated embeds", async () => {
    const calls = stubDiscord(200, '{"id":"1"}');
    const response = await run(
      sendFile(
        { channelId: CHANNEL, platform: "discord", embeds: [{ title: "  Hello  " }] },
        { data: "file bytes", type: "text/plain", filename: "notes.txt" },
      ),
    );

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers["content-type"]).toBeUndefined();
    expect(calls[0].init.body).toBeInstanceOf(FormData);
    expect(calls[0].init.body.get("payload_json")).toBe(
      JSON.stringify({
        embeds: [{ title: "Hello" }],
        attachments: [{ id: 0, filename: "notes.txt" }],
      }),
    );
    const uploaded = calls[0].init.body.get("files[0]");
    expect(uploaded.name).toBe("notes.txt");
    expect(uploaded.type).toBe("text/plain");
    expect(await uploaded.text()).toBe("file bytes");
  });

  it("uploads multiple files with indexed attachment metadata", async () => {
    const calls = stubDiscord();
    const form = new FormData();
    form.set(
      "payload_json",
      JSON.stringify({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }),
    );
    form.set("files[0]", new Blob(["first"]), "first.txt");
    form.set("files[1]", new Blob(["second"]), "second.txt");
    const response = await run(
      new Request("https://worker.test/send", {
        method: "POST",
        headers: { "x-gateway-secret": SECRET },
        body: form,
      }),
    );

    expect(response.status).toBe(200);
    expect(calls[0].init.body.get("payload_json")).toBe(
      JSON.stringify({
        embeds: EMBEDS,
        attachments: [
          { id: 0, filename: "first.txt" },
          { id: 1, filename: "second.txt" },
        ],
      }),
    );
    expect(calls[0].init.body.get("files[0]").name).toBe("first.txt");
    expect(calls[0].init.body.get("files[1]").name).toBe("second.txt");
  });

  it("accepts Discord-compatible sparse file indexes", async () => {
    const calls = stubDiscord();
    const form = new FormData();
    form.set(
      "payload_json",
      JSON.stringify({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }),
    );
    form.set("files[42]", new Blob(["sparse"]), "sparse.txt");
    const response = await run(
      new Request("https://worker.test/send", {
        method: "POST",
        headers: { "x-gateway-secret": SECRET },
        body: form,
      }),
    );

    expect(response.status).toBe(200);
    expect(JSON.parse(calls[0].init.body.get("payload_json"))).toEqual({
      embeds: EMBEDS,
      attachments: [{ id: 0, filename: "sparse.txt" }],
    });
    expect(calls[0].init.body.get("files[0]").name).toBe("sparse.txt");
  });

  it("rejects more than ten files", async () => {
    const calls = stubDiscord();
    const form = new FormData();
    form.set(
      "payload_json",
      JSON.stringify({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }),
    );
    for (let index = 0; index < 11; index += 1) {
      form.set(`files[${index}]`, new Blob(["x"]), `${index}.txt`);
    }
    const response = await run(
      new Request("https://worker.test/send", {
        method: "POST",
        headers: { "x-gateway-secret": SECRET },
        body: form,
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "at most 10 files are supported" });
    expect(calls).toHaveLength(0);
  });

  it("rejects an empty upload", async () => {
    const calls = stubDiscord();
    const response = await run(
      sendFile(
        { channelId: CHANNEL, platform: "discord", embeds: EMBEDS },
        {
          data: "",
          type: "text/plain",
          filename: "empty.txt",
        },
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "file is empty" });
    expect(calls).toHaveLength(0);
  });

  it("normalizes embeds before posting", async () => {
    const calls = stubDiscord();
    const response = await run(
      send({
        channelId: CHANNEL,
        platform: "discord",
        embeds: [{ title: "  Hello  ", color: "#d97706" }],
      }),
    );

    expect(response.status).toBe(200);
    expect(JSON.parse(calls[0].init.body)).toEqual({
      embeds: [{ title: "Hello", color: 0xd97706 }],
    });
  });

  it("rejects an invalid embed", async () => {
    const calls = stubDiscord();
    const response = await run(
      send({ channelId: CHANNEL, platform: "discord", embeds: [{ title: "a".repeat(257) }] }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "embeds[0].title must be at most 256 characters",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects malformed json", async () => {
    const calls = stubDiscord();
    const response = await run(send("{"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid json" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a non-object body", async () => {
    const calls = stubDiscord();
    const response = await run(send([]));

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid channel", async () => {
    const calls = stubDiscord();
    const response = await run(send({ channelId: "nope", platform: "discord", embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid channelId" });
    expect(calls).toHaveLength(0);
  });

  it("rejects fields other than channelId and embeds", async () => {
    const calls = stubDiscord();
    const response = await run(
      send({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS, content: "hi" }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unsupported fields: content" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing or empty embed list", async () => {
    const calls = stubDiscord();

    expect((await run(send({ channelId: CHANNEL, platform: "discord" }))).status).toBe(400);
    expect((await run(send({ channelId: CHANNEL, platform: "discord", embeds: [] }))).status).toBe(
      400,
    );
    expect(calls).toHaveLength(0);
  });

  it("rejects more than ten embeds", async () => {
    const calls = stubDiscord();
    const embeds = Array.from({ length: 11 }, () => ({ title: "x" }));
    const response = await run(send({ channelId: CHANNEL, embeds }));

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects embeds that are not objects", async () => {
    const calls = stubDiscord();
    const response = await run(send({ channelId: CHANNEL, platform: "discord", embeds: ["hi"] }));

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("relays a Discord error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(400, '{"message":"Invalid Form Body","code":50035}');
    const response = await run(send({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: 50035 });
  });

  it("reports a Discord network failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const response = await run(send({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }));
    expect(response.status).toBe(502);
  });

  it("rejects other methods", async () => {
    const response = await run(
      new Request("https://worker.test/send", {
        headers: { "x-gateway-secret": SECRET },
      }),
    );

    expect(response.status).toBe(405);
  });
});

describe("send endpoint (fluxer)", () => {
  it("posts embeds to the discovered Fluxer API with the Fluxer token", async () => {
    const calls = stubFluxer({ status: 200, body: '{"id":"1"}' });
    const response = await runFluxer(
      send({ channelId: FLUXER_CHANNEL, platform: "fluxer", embeds: EMBEDS }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual({ id: "1" });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://fluxer.test/api/channels/${FLUXER_CHANNEL}/messages`);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.authorization).toBe("Bot fluxer-token");
    expect(calls[0].init.headers["content-type"]).toBe("application/json");
    expect(calls[0].init.headers["user-agent"]).toContain("mao");
    expect(JSON.parse(calls[0].init.body)).toEqual({ embeds: EMBEDS });
  });

  it("prefers FLUXER_API_URL over the discovered API base", async () => {
    const calls = stubFluxer({ status: 200, body: "{}" });
    const directEnv = { ...fluxerEnv, FLUXER_API_URL: "https://fluxer.direct/api/" };

    const response = await handle(
      send({ channelId: FLUXER_CHANNEL, platform: "fluxer", embeds: EMBEDS }),
      directEnv,
      deps,
    );

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://fluxer.direct/api/channels/${FLUXER_CHANNEL}/messages`);
  });

  it("uploads multipart files to Fluxer", async () => {
    const calls = stubFluxer({ status: 200, body: '{"id":"1"}' });
    const response = await runFluxer(
      sendFile(
        {
          channelId: FLUXER_CHANNEL,
          platform: "fluxer",
          embeds: [{ title: "  Hello  " }],
        },
        { data: "file bytes", type: "text/plain", filename: "notes.txt" },
      ),
    );

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://fluxer.test/api/channels/${FLUXER_CHANNEL}/messages`);
    expect(calls[0].init.headers.authorization).toBe("Bot fluxer-token");
    expect(calls[0].init.headers["content-type"]).toBeUndefined();
    expect(calls[0].init.body).toBeInstanceOf(FormData);
    expect(calls[0].init.body.get("payload_json")).toBe(
      JSON.stringify({
        embeds: [{ title: "Hello" }],
        attachments: [{ id: 0, filename: "notes.txt" }],
      }),
    );
    const uploaded = calls[0].init.body.get("files[0]");
    expect(uploaded.name).toBe("notes.txt");
    expect(await uploaded.text()).toBe("file bytes");
  });

  it("relays a Fluxer error response", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFluxer({ status: 400, body: '{"message":"Invalid Form Body","code":50035}' });
    const response = await runFluxer(
      send({ channelId: FLUXER_CHANNEL, platform: "fluxer", embeds: EMBEDS }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: 50035 });
  });

  it("accepts an explicit discord platform with unchanged payloads", async () => {
    const calls = stubDiscord(200, '{"id":"1"}');
    const response = await run(send({ channelId: CHANNEL, platform: "discord", embeds: EMBEDS }));

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/channels/${CHANNEL}/messages`);
    expect(calls[0].init.headers.authorization).toBe("Bot bot-token");
    expect(JSON.parse(calls[0].init.body)).toEqual({ embeds: EMBEDS });
  });

  it("rejects invalid platforms", async () => {
    const calls = stubDiscord();
    const response = await run(send({ channelId: CHANNEL, platform: "matrix", embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing platform without making a fetch", async () => {
    const calls = stubDiscord();
    const response = await run(send({ channelId: CHANNEL, embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(calls).toHaveLength(0);
  });

  it("validates IDs per platform", async () => {
    const calls = stubDiscord();
    const discordShort = await run(
      send({ channelId: FLUXER_CHANNEL, platform: "discord", embeds: EMBEDS }),
    );
    expect(discordShort.status).toBe(400);
    await expect(discordShort.json()).resolves.toEqual({ error: "invalid channelId" });

    const fluxerLong = await runFluxer(
      send({ channelId: "1".repeat(23), platform: "fluxer", embeds: EMBEDS }),
    );
    expect(fluxerLong.status).toBe(400);
    await expect(fluxerLong.json()).resolves.toEqual({ error: "invalid channelId" });
    expect(calls).toHaveLength(0);
  });

  it("does not fall back to Discord when the Fluxer token is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubDiscord();
    const response = await handle(
      send({ channelId: FLUXER_CHANNEL, platform: "fluxer", embeds: EMBEDS }),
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
      send({ channelId: FLUXER_CHANNEL, platform: "fluxer", embeds: EMBEDS }),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "fluxer unavailable" });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((url) => url.startsWith("https://fluxer.test/api/"))).toBe(true);
    expect(urls.some((url) => url.includes("discord.com"))).toBe(false);
  });
});
