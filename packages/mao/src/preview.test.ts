import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { previewMessage } from "./preview.ts";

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
  },
};

const discovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
    webapp: "https://fluxer.test",
  },
};

const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
};

type FetchCall = { url: string; init?: RequestInit };

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function stubFetch(): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init });
      if (url === "https://fluxer.com/.well-known/fluxer") {
        return new Response(JSON.stringify(discovery), { status: 200 });
      }
      if (url.endsWith("index.json")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "posted" }), { status: 200 });
    }),
  );
  return calls;
}

const message = (content: string, channel = "1234567890") => ({
  id: "456",
  channel_id: channel,
  content,
  author: { bot: false },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Fluxer previews", () => {
  it("posts embeds to the Fluxer source channel", async () => {
    const calls = stubFetch();
    await expect(
      previewMessage(
        message("https://mangowm.github.io/docs/wm/quick-start/#initial-setup"),
        env,
        "fluxer",
      ),
    ).resolves.toBe("posted");

    const post = calls.find(
      (call) => call.url === "https://fluxer.test/api/channels/1234567890/messages",
    );
    expect(post).toBeTruthy();
    expect(calls.some((call) => call.url.startsWith("https://discord.com/"))).toBe(false);
    const body = JSON.parse(post!.init?.body as string) as {
      embeds: { title: string; image: { url: string } }[];
    };
    expect(body.embeds[0].title).toBe("Initial Setup");
    expect(body.embeds[0].image.url).toBe(
      "https://mangowm.github.io/docs/_previews/wm/quick-start/initial-setup.webp",
    );
  });

  it("normalizes mention payloads for Fluxer correction replies", async () => {
    const calls = stubFetch();
    await expect(
      previewMessage(message("https://mangowm.github.io/docs/wm/missing/"), env, "fluxer"),
    ).resolves.toBe("page");

    const post = calls.find(
      (call) => call.url === "https://fluxer.test/api/channels/1234567890/messages",
    );
    expect(post).toBeTruthy();
    const body = JSON.parse(post!.init?.body as string) as {
      content: string;
      message_reference: unknown;
      allowed_mentions: unknown;
    };
    expect(body.content).toBe("Page not found.");
    expect(body.message_reference).toEqual({ message_id: "456", fail_if_not_exists: false });
    expect(body.allowed_mentions).toEqual({});
  });
});
