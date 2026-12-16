import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const CHANNEL = "123456789012345678";
const SECRET = "gateway-secret";
const EMBEDS = [{ title: "Hello", description: "From mao", color: 0xd97706 }];

const env = { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: SECRET };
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

afterEach(() => vi.unstubAllGlobals());

describe("send endpoint", () => {
  it("rejects a request without the gateway secret", async () => {
    const calls = stubDiscord();
    const response = await run(send({ channelId: CHANNEL, embeds: EMBEDS }, "wrong"));

    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("posts embeds and relays the Discord response", async () => {
    const calls = stubDiscord(200, '{"id":"1"}');
    const response = await run(send({ channelId: CHANNEL, embeds: EMBEDS }));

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
        { channelId: CHANNEL, embeds: [{ title: "  Hello  " }] },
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
    form.set("payload_json", JSON.stringify({ channelId: CHANNEL, embeds: EMBEDS }));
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
    form.set("payload_json", JSON.stringify({ channelId: CHANNEL, embeds: EMBEDS }));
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
    form.set("payload_json", JSON.stringify({ channelId: CHANNEL, embeds: EMBEDS }));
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
        { channelId: CHANNEL, embeds: EMBEDS },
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
      send({ channelId: CHANNEL, embeds: [{ title: "  Hello  ", color: "#d97706" }] }),
    );

    expect(response.status).toBe(200);
    expect(JSON.parse(calls[0].init.body)).toEqual({
      embeds: [{ title: "Hello", color: 0xd97706 }],
    });
  });

  it("rejects an invalid embed", async () => {
    const calls = stubDiscord();
    const response = await run(send({ channelId: CHANNEL, embeds: [{ title: "a".repeat(257) }] }));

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
    const response = await run(send({ channelId: "nope", embeds: EMBEDS }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid channelId" });
    expect(calls).toHaveLength(0);
  });

  it("rejects fields other than channelId and embeds", async () => {
    const calls = stubDiscord();
    const response = await run(send({ channelId: CHANNEL, embeds: EMBEDS, content: "hi" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unsupported fields: content" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing or empty embed list", async () => {
    const calls = stubDiscord();

    expect((await run(send({ channelId: CHANNEL }))).status).toBe(400);
    expect((await run(send({ channelId: CHANNEL, embeds: [] }))).status).toBe(400);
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
    const response = await run(send({ channelId: CHANNEL, embeds: ["hi"] }));

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("relays a Discord error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(400, '{"message":"Invalid Form Body","code":50035}');
    const response = await run(send({ channelId: CHANNEL, embeds: EMBEDS }));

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

    const response = await run(send({ channelId: CHANNEL, embeds: EMBEDS }));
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
