import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";

const CHANNEL = "123456789012345678";
const SECRET = "gateway-secret";
const env = { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: SECRET };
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

afterEach(() => vi.unstubAllGlobals());

describe("forum posts endpoint", () => {
  it("creates a forum post from JSON without an image", async () => {
    const calls = stubDiscord();
    const response = await handle(
      forumRequest({ channelId: CHANNEL, name: " Hello ", content: " Post body " }),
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
      forumRequest({ channelId: CHANNEL, name: " Image post " }, [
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
      forumRequest({ channelId: CHANNEL, name: "Bad image" }, [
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
      forumRequest({ channelId: CHANNEL, name: "Too many files" }, [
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
    const empty = await handle(forumRequest({ channelId: CHANNEL, name: "Empty" }), env, deps);
    expect(empty.status).toBe(400);
    await expect(empty.json()).resolves.toEqual({
      error: "content, embeds or a PNG image is required",
    });

    const unauthorized = await handle(
      forumRequest({ channelId: CHANNEL, name: "Private" }, null, "wrong"),
      env,
      deps,
    );
    expect(unauthorized.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
