import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { resetFluxerDiscovery } from "./fluxer.ts";

const CHANNEL = "123456789012345678";
const SECRET = "gateway-secret";
const env = { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: SECRET };
const FLUXER_CHANNEL = "1234567890";
const FLUXER_GUILD = "123456789";
const FLUXER_THREAD = "2222222222";
const FLUXER_MESSAGE = "3333333333";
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
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

type Upload = { data: Uint8Array; filename: string };
type FetchInit = RequestInit & { headers: Record<string, string>; body: any };
type FetchCall = { url: string; init: FetchInit };

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function forumRequest(body: unknown, file?: Upload[] | null, secret = SECRET): Request {
  if (!file) {
    return new Request("https://worker.test/forum/posts", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-secret": secret },
      body: JSON.stringify(body),
    });
  }

  const form = new FormData();
  form.set("payload_json", JSON.stringify(body));
  for (const [index, upload] of file.entries()) {
    form.append(`files[${index}]`, new Blob([upload.data]), upload.filename);
  }
  return new Request("https://worker.test/forum/posts", {
    method: "POST",
    headers: { "x-gateway-secret": secret },
    body: form,
  });
}

function stubDiscord({
  channelStatus = 200,
  postStatus = 201,
}: { channelStatus?: number; postStatus?: number } = {}): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: urlOf(input), init: init as FetchInit });
      if (urlOf(input).endsWith(`/channels/${CHANNEL}`)) {
        return new Response(
          JSON.stringify({ id: CHANNEL, guild_id: "987654321098765432", type: 15 }),
          {
            status: channelStatus,
          },
        );
      }
      return new Response(
        JSON.stringify({ id: "123456789012345679", message: { id: "123456789012345680" } }),
        { status: postStatus },
      );
    }),
  );
  return calls;
}

const discoveryUrl = "https://fluxer.com/.well-known/fluxer";

function stubFluxerForum({
  channel = { id: FLUXER_CHANNEL, guild_id: FLUXER_GUILD, type: 15 },
  discovery = fluxerDiscovery,
  postStatus = 201,
  postError = false,
}: {
  channel?: Record<string, unknown>;
  discovery?: unknown;
  postStatus?: number;
  postError?: boolean;
} = {}): FetchCall[] {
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
      if (url.endsWith(`/channels/${FLUXER_CHANNEL}`)) {
        return new Response(JSON.stringify(channel), { status: 200 });
      }
      if (postError) throw new Error("offline");
      return new Response(
        JSON.stringify({
          id: FLUXER_THREAD,
          message: { id: FLUXER_MESSAGE },
        }),
        { status: postStatus },
      );
    }),
  );
  return calls;
}

afterEach(() => {
  resetFluxerDiscovery();
  vi.unstubAllGlobals();
});

describe("forum posts endpoint", () => {
  it("creates a forum post from JSON without an image", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({
        channelId: CHANNEL,
        platform: "discord",
        name: " Hello ",
        content: " Post body ",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      channelId: CHANNEL,
      threadId: "123456789012345679",
      messageId: "123456789012345680",
    });
    expect(calls).toHaveLength(2);
    expect(calls[1].init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[1].init.body)).toMatchObject({
      name: "Hello",
      message: { content: "Post body", allowed_mentions: { parse: [] } },
    });
  });

  it("allows a forum PNG to be referenced by its embed image URL", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest(
        {
          channelId: CHANNEL,
          platform: "discord",
          name: "Image embed",
          embeds: [{ title: "Screenshot", image: { url: "attachment://image.png" } }],
        },
        [{ data: png, filename: "image.png" }],
      ),
      env,
      deps,
    );

    expect(response.status).toBe(201);
    expect(JSON.parse(calls[1].init.body.get("payload_json")).message.embeds[0].image.url).toBe(
      "attachment://image.png",
    );
  });

  it("forwards one valid PNG as an indexed multipart attachment", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({ channelId: CHANNEL, platform: "discord", name: " Image post " }, [
        { data: png, filename: "upload.bin" },
      ]),
      env,
      deps,
    );

    expect(response.status).toBe(201);
    expect(calls).toHaveLength(2);
    const init = calls[1].init;
    expect(init.headers["content-type"]).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);
    expect(JSON.parse(init.body.get("payload_json"))).toMatchObject({
      name: "Image post",
      message: { attachments: [{ id: 0, filename: "image.png" }] },
    });
    const upload = init.body.get("files[0]");
    expect(upload.name).toBe("image.png");
    expect(upload.type).toBe("image/png");
    expect(new Uint8Array(await upload.arrayBuffer())).toEqual(png);
  });

  it("rejects a non-PNG image before making a forum post", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({ channelId: CHANNEL, platform: "discord", name: "Bad image" }, [
        { data: new Uint8Array([1, 2, 3]), filename: "bad.png" },
      ]),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "image must be a PNG" });
    expect(calls).toHaveLength(0);
  });

  it("rejects multiple files for forum posts", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({ channelId: CHANNEL, platform: "discord", name: "Too many files" }, [
        { data: png, filename: "one.png" },
        { data: png, filename: "two.png" },
      ]),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "at most 1 file is supported" });
    expect(calls).toHaveLength(0);
  });

  it("rejects image-less posts and protects the endpoint with the gateway secret", async () => {
    const calls = stubDiscord();
    const empty = await handle(
      forumRequest({ channelId: CHANNEL, platform: "discord", name: "Empty" }),
      env,
      deps,
    );
    expect(empty.status).toBe(400);
    await expect(empty.json()).resolves.toEqual({
      error: "content, embeds or a PNG image is required",
    });

    const unauthorized = await handle(
      forumRequest({ channelId: CHANNEL, platform: "discord", name: "Private" }, null, "wrong"),
      env,
      deps,
    );
    expect(unauthorized.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe("forum posts endpoint (fluxer)", () => {
  it("creates a Fluxer forum post and returns a Fluxer webapp URL", async () => {
    const calls = stubFluxerForum();
    const response = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "fluxer",
        name: " Hello ",
        content: " Post body ",
        tags: ["12345"],
      }),
      fluxerEnv,
      deps,
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      channelId: FLUXER_CHANNEL,
      threadId: FLUXER_THREAD,
      messageId: FLUXER_MESSAGE,
      url: `https://fluxer.test/channels/${FLUXER_GUILD}/${FLUXER_THREAD}`,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe(`https://fluxer.test/api/channels/${FLUXER_CHANNEL}`);
    expect(calls[0].init.method).toBeUndefined();
    expect(calls[0].init.headers.authorization).toBe("Bot fluxer-token");
    expect(calls[1].url).toBe(`https://fluxer.test/api/channels/${FLUXER_CHANNEL}/threads`);
    expect(calls[1].init.method).toBe("POST");
    expect(calls[1].init.headers.authorization).toBe("Bot fluxer-token");
    const body = JSON.parse(calls[1].init.body);
    expect(body).toMatchObject({
      name: "Hello",
      message: { content: "Post body", allowed_mentions: {} },
      applied_tags: ["12345"],
    });
    expect(body.message.allowed_mentions).toEqual({});
  });

  it("falls back to https://fluxer.com when discovery has no webapp", async () => {
    stubFluxerForum({
      discovery: {
        endpoints: {
          api: "https://fluxer.test/api",
          gateway: "wss://fluxer.test/gateway",
          media: "https://fluxer.test/media",
        },
      },
    });
    const response = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "fluxer",
        name: "Fallback",
        content: "Body",
      }),
      fluxerEnv,
      deps,
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      url: `https://fluxer.com/channels/${FLUXER_GUILD}/${FLUXER_THREAD}`,
    });
  });

  it("uploads a PNG to Fluxer as multipart", async () => {
    const calls = stubFluxerForum();
    const response = await handle(
      forumRequest(
        {
          channelId: FLUXER_CHANNEL,
          platform: "fluxer",
          name: "Image post",
          embeds: [{ title: "Screenshot", image: { url: "attachment://image.png" } }],
        },
        [{ data: png, filename: "upload.bin" }],
      ),
      fluxerEnv,
      deps,
    );

    expect(response.status).toBe(201);
    expect(calls).toHaveLength(2);
    const init = calls[1].init;
    expect(calls[1].url).toBe(`https://fluxer.test/api/channels/${FLUXER_CHANNEL}/threads`);
    expect(init.headers["content-type"]).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);
    expect(JSON.parse(init.body.get("payload_json"))).toMatchObject({
      name: "Image post",
      message: {
        attachments: [{ id: 0, filename: "image.png" }],
        allowed_mentions: {},
      },
    });
    const upload = init.body.get("files[0]");
    expect(upload.name).toBe("image.png");
    expect(upload.type).toBe("image/png");
    expect(new Uint8Array(await upload.arrayBuffer())).toEqual(png);
  });

  it("keeps Discord URL and payload unchanged with an explicit discord platform", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({
        channelId: CHANNEL,
        platform: "discord",
        name: "Discord post",
        content: "Body",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      channelId: CHANNEL,
      url: "https://discord.com/channels/987654321098765432/123456789012345679",
    });
    expect(JSON.parse(calls[1].init.body).message.allowed_mentions).toEqual({ parse: [] });
  });

  it("rejects a non-forum Fluxer channel", async () => {
    stubFluxerForum({
      channel: { id: FLUXER_CHANNEL, guild_id: FLUXER_GUILD, type: 0 },
    });
    const response = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "fluxer",
        name: "Text channel",
        content: "Body",
      }),
      fluxerEnv,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "channel is not a forum or media channel",
    });
  });

  it("rejects invalid platforms", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({
        channelId: CHANNEL,
        platform: "matrix",
        name: "Nope",
        content: "Body",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing platform without making a fetch", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({ channelId: CHANNEL, name: "Missing platform", content: "Body" }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(calls).toHaveLength(0);
  });

  it("validates channel and tag IDs per platform", async () => {
    const calls = stubDiscord();
    const discordShort = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "discord",
        name: "Short",
        content: "Body",
      }),
      env,
      deps,
    );
    expect(discordShort.status).toBe(400);
    await expect(discordShort.json()).resolves.toEqual({ error: "invalid channelId" });

    const fluxerLong = await handle(
      forumRequest({
        channelId: "1".repeat(23),
        platform: "fluxer",
        name: "Long",
        content: "Body",
      }),
      fluxerEnv,
      deps,
    );
    expect(fluxerLong.status).toBe(400);
    await expect(fluxerLong.json()).resolves.toEqual({ error: "invalid channelId" });

    const discordShortTag = await handle(
      forumRequest({
        channelId: CHANNEL,
        platform: "discord",
        name: "Short tag",
        content: "Body",
        tags: ["12345"],
      }),
      env,
      deps,
    );
    expect(discordShortTag.status).toBe(400);
    await expect(discordShortTag.json()).resolves.toEqual({ error: "invalid tag id" });

    const fluxerLongTag = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "fluxer",
        name: "Long tag",
        content: "Body",
        tags: ["1".repeat(23)],
      }),
      fluxerEnv,
      deps,
    );
    expect(fluxerLongTag.status).toBe(400);
    await expect(fluxerLongTag.json()).resolves.toEqual({ error: "invalid tag id" });
    expect(calls).toHaveLength(0);
  });

  it("does not fall back to Discord when the Fluxer token is missing", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "fluxer",
        name: "No token",
        content: "Body",
      }),
      { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: SECRET },
      deps,
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "fluxer unavailable" });
    expect(calls).toHaveLength(0);
  });

  it("reports a Fluxer post failure without falling back to Discord", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubFluxerForum({ postError: true });
    const response = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "fluxer",
        name: "Offline",
        content: "Body",
      }),
      fluxerEnv,
      deps,
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "fluxer unavailable" });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => !call.url.includes("discord.com"))).toBe(true);
  });

  it("reports a Fluxer lookup failure without falling back to Discord", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(urlOf(input));
        throw new Error("offline");
      }),
    );

    const response = await handle(
      forumRequest({
        channelId: FLUXER_CHANNEL,
        platform: "fluxer",
        name: "Offline",
        content: "Body",
      }),
      fluxerEnv,
      deps,
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "fluxer unavailable" });
    expect(urls.some((url) => url.includes("discord.com"))).toBe(false);
  });
});
