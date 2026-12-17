import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { avatarUrl, imagesFor, memberAvatarUrl, postCard } from "./card.ts";

const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
};

const discovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
    webapp: "https://fluxer.test",
  },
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
      return new Response(JSON.stringify({ id: "created" }), { status: 200 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("card avatars", () => {
  it("keeps Discord avatar URLs byte-for-byte identical", () => {
    expect(avatarUrl({ id: "4194304", avatar: "hash" })).toBe(
      "https://cdn.discordapp.com/avatars/4194304/hash.png?size=128",
    );
    expect(avatarUrl({ id: "4194304", discriminator: "0002" })).toBe(
      "https://cdn.discordapp.com/embed/avatars/2.png",
    );
    expect(
      memberAvatarUrl({
        guild_id: "123456789012345678",
        avatar: "memberhash",
        user: { id: "4194304" },
      }),
    ).toBe(
      "https://cdn.discordapp.com/guilds/123456789012345678/users/4194304/avatars/memberhash.png?size=128",
    );
  });

  it("builds Fluxer avatar URLs with the media base", () => {
    expect(
      avatarUrl(
        { id: "4194304", avatar: "a_animated" },
        { platform: "fluxer", mediaBase: "https://media.fluxer.test/" },
      ),
    ).toBe("https://media.fluxer.test/avatars/4194304/a_animated.gif?size=128");
    expect(
      memberAvatarUrl(
        {
          guild_id: "223456789012345678",
          avatar: "member",
          user: { id: "4194304" },
        },
        { platform: "fluxer", mediaBase: "https://media.fluxer.test" },
      ),
    ).toBe(
      "https://media.fluxer.test/guilds/223456789012345678/users/4194304/avatars/member.webp?size=128",
    );
    expect(avatarUrl({ id: "4194304" }, { platform: "fluxer" })).toBe(
      "https://fluxerusercontent.com/embed/avatars/1.png",
    );
  });
});

describe("card image allowlist", () => {
  const allow = (mediaBase?: string) => {
    const images = imagesFor(mediaBase) as { allowUrl?: (url: string) => boolean };
    return (url: string) => Boolean(images.allowUrl?.(url));
  };

  it("allows Discord, jsDelivr and Fluxer media hosts", () => {
    const allowed = allow();
    expect(allowed("https://cdn.discordapp.com/avatars/1/a.png")).toBe(true);
    expect(allowed("https://cdn.jsdelivr.net/gh/mangowm/mangowm/x.png")).toBe(true);
    expect(allowed("https://fluxerusercontent.com/avatars/1/a.webp")).toBe(true);
    expect(allowed("https://example.com/a.png")).toBe(false);
  });

  it("also allows a configured custom media host", () => {
    const allowed = allow("https://media.fluxer.test/api");
    expect(allowed("https://media.fluxer.test/avatars/1/a.webp")).toBe(true);
    expect(allowed("https://other.fluxer.test/avatars/1/a.webp")).toBe(false);
  });
});

describe("postCard destination", () => {
  it("posts card attachments to Fluxer through the messaging facade", async () => {
    const calls = stubFetch();
    const card = {
      data: new Uint8Array([1, 2, 3]),
      filename: "card.webp",
      type: "image/webp",
    };

    const response = await postCard(
      env,
      { platform: "fluxer", channelId: "1234567890" },
      { embeds: [{ color: 1, description: "Level up" }] },
      card,
    );

    expect(response.ok).toBe(true);
    const post = calls.find((call) => call.url.endsWith("/channels/1234567890/messages"));
    expect(post).toBeTruthy();
    expect(post!.url).toBe("https://fluxer.test/api/channels/1234567890/messages");
    expect(post!.init?.body).toBeInstanceOf(FormData);
    const body = post!.init?.body as FormData;
    const payload = JSON.parse(body.get("payload_json") as string) as {
      embeds: { image?: { url: string } }[];
      attachments: { filename: string }[];
    };
    expect(payload.embeds[0].image).toEqual({ url: "attachment://card.webp" });
    expect(payload.attachments).toEqual([{ id: 0, filename: "card.webp" }]);
    expect(body.get("files[0]")).toBeTruthy();
  });
});
