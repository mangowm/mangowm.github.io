import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const CHANNEL = "123456789012345678";
const MESSAGE = "987654321098765432";
const SECRET = "gateway-secret";
const EMBEDS = [{ title: "Hello", description: "Edited", color: 0xd97706 }];

const env = { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: SECRET };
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

afterEach(() => vi.unstubAllGlobals());

describe("edit endpoint", () => {
  it("rejects a request without the gateway secret", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS }, "wrong"),
    );

    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("patches embeds and relays the Discord response", async () => {
    const calls = stubDiscord(200, '{"id":"987654321098765432"}');
    const response = await run(edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS }));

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
    const response = await run(edit({ channelId: "nope", messageId: MESSAGE, embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid channelId" });
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid message", async () => {
    const calls = stubDiscord();
    const response = await run(edit({ channelId: CHANNEL, messageId: "nope", embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid messageId" });
    expect(calls).toHaveLength(0);
  });

  it("rejects fields other than channelId, messageId and embeds", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS, content: "hi" }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unsupported fields: content" });
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid embed", async () => {
    const calls = stubDiscord();
    const response = await run(
      edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: [{ title: "a".repeat(257) }] }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "embeds[0].title must be at most 256 characters",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing or empty embed list", async () => {
    const calls = stubDiscord();

    expect((await run(edit({ channelId: CHANNEL, messageId: MESSAGE }))).status).toBe(400);
    expect((await run(edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: [] }))).status).toBe(
      400,
    );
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
    const response = await run(edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS }));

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

    const response = await run(edit({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS }));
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
