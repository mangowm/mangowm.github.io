import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { previewMessage } from "./preview.ts";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const publicKeyHex = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString(
  "hex",
);

const manifest = {
  base: "https://mangowm.github.io/docs/_previews/",
  pages: {
    "/docs/wm/quick-start/": {
      title: "Quick Start",
      sections: {
        "initial-setup": {
          title: "Initial Setup",
          parts: ["wm/quick-start/initial-setup.webp"],
        },
      },
    },
    "/docs/bar/": {
      title: "mangobar",
      sections: {
        configuration: { title: "Configuration", parts: ["bar/configuration/configuration.webp"] },
      },
    },
    "/docs/wm/configuration/": { title: "Configuration", sections: {} },
  },
};

const longManifest = {
  ...manifest,
  pages: {
    "/docs/wm/quick-start/": {
      title: "Quick Start",
      sections: {
        "initial-setup": {
          title: "Initial Setup",
          parts: ["a.webp", "b.webp", "c.webp", "d.webp", "e.webp"],
        },
      },
    },
  },
};

const env = {
  DISCORD_PUBLIC_KEY: publicKeyHex,
  DISCORD_BOT_TOKEN: "bot-token",
  GATEWAY_SECRET: "gateway-secret",
};

const gateway = {
  start: async () => ({ online: false }),
  state: async () => ({ online: true, session: true, tries: 0, error: null }),
  importLevels: async () => 0,
  exportLevels: async () => [],
};

const deps = { getGateway: () => gateway };
const run = (request: Request, environment = env) => handle(request, environment, deps);

type FetchInit = RequestInit & { headers: Record<string, string>; body: any };
type FetchCall = { url: string; init: FetchInit };

type ReplyBody = {
  type?: number;
  data: {
    embeds: { title: string; image: { url: string } }[];
    flags?: number;
    content?: string;
  };
};

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function interaction(payload: unknown, signature?: string): Request {
  const body = JSON.stringify(payload);
  const timestamp = "1700000000";
  const value = signature ?? sign(null, Buffer.from(timestamp + body), privateKey).toString("hex");

  return new Request("https://worker.test/", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": value,
      "x-signature-timestamp": timestamp,
    },
    body,
  });
}

const message = (content: string) => ({
  id: "456",
  content,
  channel_id: "123",
  author: { bot: false },
});

const preview = (url: string) => ({
  type: 2,
  data: { name: "preview", options: [{ name: "url", type: 3, value: url }] },
});

const stubManifest = (value: unknown = manifest) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(value))),
  );

const stubApi = (value: unknown = manifest): FetchCall[] => {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init: init as FetchInit });
      if (url.endsWith("index.json")) return new Response(JSON.stringify(value));
      return new Response("{}", { status: 200 });
    }),
  );
  return calls;
};

afterEach(() => vi.unstubAllGlobals());

describe("worker", () => {
  it("answers the ping", async () => {
    const response = await run(interaction({ type: 1 }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ type: 1 });
  });

  it("rejects a bad signature", async () => {
    const response = await run(interaction({ type: 1 }, "00".repeat(64)));
    expect(response.status).toBe(401);
  });

  it("returns the section image for a WM docs URL", async () => {
    stubManifest();
    const url = "https://mangowm.github.io/docs/wm/quick-start/#initial-setup";
    const body = (await (await run(interaction(preview(url)))).json()) as ReplyBody;

    expect(body.type).toBe(4);
    expect(body.data.embeds[0].title).toBe("Initial Setup");
    expect(body.data.embeds[0].image.url).toBe(
      "https://mangowm.github.io/docs/_previews/wm/quick-start/initial-setup.webp",
    );
  });

  it("returns one image per request", async () => {
    stubManifest(longManifest);
    const url = "https://mangowm.github.io/docs/wm/quick-start/#initial-setup";
    const body = (await (await run(interaction(preview(url)))).json()) as ReplyBody;

    expect(body.data.embeds).toHaveLength(1);
    expect(body.data.embeds[0].image.url).toBe("https://mangowm.github.io/docs/_previews/a.webp");
  });

  it("accepts Bar docs URLs for previews", async () => {
    stubManifest();
    const response = await run(
      interaction(preview("https://mangowm.github.io/docs/bar/#configuration")),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as ReplyBody;
    expect(body.data.embeds[0].title).toBe("Configuration");
    expect(body.data.embeds[0].image.url).toBe(
      "https://mangowm.github.io/docs/_previews/bar/configuration/configuration.webp",
    );
  });

  it("asks for an anchor", async () => {
    stubManifest();
    const body = (await (
      await run(interaction(preview("https://mangowm.github.io/docs/wm/quick-start/")))
    ).json()) as ReplyBody;

    expect(body.data.flags).toBe(64);
    expect(body.data.content).toBe("That link has no section.");
  });

  it("reports pages without previews", async () => {
    stubManifest();
    const url = "https://mangowm.github.io/docs/v0.18.4/#intro";
    const body = (await (await run(interaction(preview(url)))).json()) as ReplyBody;

    expect(body.data.flags).toBe(64);
    expect(body.data.content).toContain("no previews");
  });

  it("reports unknown anchors", async () => {
    stubManifest();
    const url = "https://mangowm.github.io/docs/wm/quick-start/#nope";
    const body = (await (await run(interaction(preview(url)))).json()) as ReplyBody;

    expect(body.data.flags).toBe(64);
    expect(body.data.content).toBe("No section `#nope`.");
  });

  it("rejects other hosts", async () => {
    const url = "https://example.com/docs/wm/quick-start/#initial-setup";
    const body = (await (await run(interaction(preview(url)))).json()) as ReplyBody;

    expect(body.data.flags).toBe(64);
    expect(body.data.content).toContain("docs link");
  });

  it("rejects unknown commands", async () => {
    const response = await run(interaction({ type: 2, data: { name: "nope" } }));
    expect(response.status).toBe(404);
  });

  it("posts an image for a bare WM docs link", async () => {
    const calls = stubApi();
    await previewMessage(
      message("https://mangowm.github.io/docs/wm/quick-start/#initial-setup"),
      env,
    );

    const post = calls.find(
      (call) => call.url === "https://discord.com/api/v10/channels/123/messages",
    );
    expect(post).toBeTruthy();
    expect(post!.init.body).toContain("wm/quick-start/initial-setup.webp");
  });

  it("posts an image for a link with text around it", async () => {
    const calls = stubApi();
    await previewMessage(
      message("see https://mangowm.github.io/docs/wm/quick-start/#initial-setup"),
      env,
    );

    const post = calls.find(
      (call) => call.url === "https://discord.com/api/v10/channels/123/messages",
    );
    expect(post).toBeTruthy();
    expect(post!.init.body).toContain("quick-start/initial-setup.webp");
  });

  it("ignores messages without a docs link", async () => {
    const calls = stubApi();
    await previewMessage(message("no link here"), env);
    expect(calls).toHaveLength(0);
  });

  it("replies to a docs page that does not exist", async () => {
    const calls = stubApi();
    await previewMessage(message("https://mangowm.github.io/docs/wm/nope/"), env);

    const post = calls.find(
      (call) => call.url === "https://discord.com/api/v10/channels/123/messages",
    );
    expect(post).toBeTruthy();
    const body = JSON.parse(post!.init.body) as {
      content: string;
      message_reference: unknown;
      allowed_mentions: unknown;
    };
    expect(body.content).toBe("Page not found.");
    expect(body.message_reference).toEqual({ message_id: "456", fail_if_not_exists: false });
    expect(body.allowed_mentions).toEqual({ parse: [], replied_user: false });
  });

  it("replies to an unknown section", async () => {
    const calls = stubApi();
    await previewMessage(message("https://mangowm.github.io/docs/wm/quick-start/#nope"), env);

    const post = calls.find(
      (call) => call.url === "https://discord.com/api/v10/channels/123/messages",
    );
    expect(post).toBeTruthy();
    const body = JSON.parse(post!.init.body) as { content: string };
    expect(body.content).toBe("No section `#nope`.");
  });

  it("stays quiet for a docs page without a section", async () => {
    const calls = stubApi();
    await previewMessage(message("https://mangowm.github.io/docs/wm/quick-start/"), env);

    const post = calls.find(
      (call) => call.url === "https://discord.com/api/v10/channels/123/messages",
    );
    expect(post).toBeUndefined();
  });

  it("stays quiet for a docs page without sections", async () => {
    const calls = stubApi();
    await previewMessage(message("https://mangowm.github.io/docs/wm/configuration/"), env);

    const post = calls.find(
      (call) => call.url === "https://discord.com/api/v10/channels/123/messages",
    );
    expect(post).toBeUndefined();
  });

  it("stays quiet for a versioned docs link", async () => {
    const calls = stubApi();
    await previewMessage(
      message("https://mangowm.github.io/docs/wm/v0.19.10/quick-start/#initial-setup"),
      env,
    );

    const post = calls.find(
      (call) => call.url === "https://discord.com/api/v10/channels/123/messages",
    );
    expect(post).toBeUndefined();
  });

  it("ignores other bots", async () => {
    const calls = stubApi();
    const event = message("https://mangowm.github.io/docs/wm/quick-start/#initial-setup");
    event.author.bot = true;

    await previewMessage(event, env);
    expect(calls).toHaveLength(0);
  });

  it("connects the gateway", async () => {
    const start = vi.fn(async () => ({ online: false }));
    const withGateway = { getGateway: () => ({ ...gateway, start }) };
    const request = new Request("https://worker.test/connect", {
      method: "POST",
      headers: { "x-gateway-secret": env.GATEWAY_SECRET },
    });

    expect((await handle(request, env, withGateway)).status).toBe(200);
    expect(start).toHaveBeenCalledOnce();
  });

  it("reports the gateway status", async () => {
    const request = new Request("https://worker.test/status", {
      headers: { "x-gateway-secret": env.GATEWAY_SECRET },
    });

    const body = (await (await run(request)).json()) as {
      online: boolean;
      session: boolean;
    };
    expect(body).toMatchObject({ online: true, session: true });
  });

  it("rejects an unsigned gateway connect", async () => {
    const request = new Request("https://worker.test/connect", {
      method: "POST",
      headers: { "x-gateway-secret": "wrong" },
    });

    expect((await run(request)).status).toBe(401);
  });

  it("reports the Fluxer gateway status", async () => {
    const fluxer = {
      start: async () => ({ online: false }),
      state: async () => ({ online: true, session: true, tries: 0, error: null }),
    };
    const request = new Request("https://worker.test/fluxer/status", {
      headers: { "x-gateway-secret": env.GATEWAY_SECRET },
    });

    const response = await handle(request, env, {
      getGateway: () => gateway,
      getFluxerGateway: () => fluxer,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ online: true, session: true });
  });

  it("connects the Fluxer gateway", async () => {
    const start = vi.fn(async () => ({ online: true }));
    const request = new Request("https://worker.test/fluxer/connect", {
      method: "POST",
      headers: { "x-gateway-secret": env.GATEWAY_SECRET },
    });

    const response = await handle(request, env, {
      getGateway: () => gateway,
      getFluxerGateway: () => ({ start, state: async () => ({}) }),
    });
    expect(response.status).toBe(200);
    expect(start).toHaveBeenCalledOnce();
  });

  it("returns 503 when the Fluxer bridge is not configured", async () => {
    const request = new Request("https://worker.test/fluxer/status", {
      headers: { "x-gateway-secret": env.GATEWAY_SECRET },
    });

    expect((await run(request)).status).toBe(503);
  });

  it("rejects an unsigned Fluxer status request", async () => {
    const request = new Request("https://worker.test/fluxer/status", {
      headers: { "x-gateway-secret": "wrong" },
    });

    expect((await run(request)).status).toBe(401);
  });
});
