import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  avatarUrlFor,
  memberAvatarUrlFor,
  normalizeMessageBody,
  parseDestination,
} from "./platform.ts";
import { post } from "./messaging.ts";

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
      if (url === "https://fluxer.com/.well-known/fluxer") {
        return new Response(JSON.stringify(discovery), { status: 200 });
      }
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "1" }), { status: 200 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("platform destinations", () => {
  it("rejects omitted, empty, and null platforms instead of defaulting", () => {
    const channelId = "123456789012345678";
    expect(parseDestination(undefined, channelId)).toEqual({ error: "invalid platform" });
    expect(parseDestination("", channelId)).toEqual({ error: "invalid platform" });
    expect(parseDestination(null, channelId)).toEqual({ error: "invalid platform" });
  });

  it("accepts the two supported platforms and rejects others", () => {
    expect(parseDestination("discord", "123456789012345678")).toEqual({
      destination: { platform: "discord", channelId: "123456789012345678" },
    });
    expect(parseDestination("fluxer", "1582437333112717343")).toEqual({
      destination: { platform: "fluxer", channelId: "1582437333112717343" },
    });
    expect(parseDestination("slack", "123456789012345678")).toEqual({
      error: "invalid platform",
    });
    expect(parseDestination(null, "123456789012345678")).toEqual({
      error: "invalid platform",
    });
  });

  it("keeps Discord snowflake validation and allows Fluxer IDs", () => {
    expect(parseDestination("discord", "12345")).toEqual({ error: "invalid channelId" });
    expect(parseDestination("fluxer", "12345")).toEqual({
      destination: { platform: "fluxer", channelId: "12345" },
    });
    expect(parseDestination("fluxer", "not-an-id")).toEqual({ error: "invalid channelId" });
    expect(parseDestination("fluxer", "123456789012345678901234")).toEqual({
      error: "invalid channelId",
    });
  });
});

describe("payload normalization", () => {
  it("leaves Discord payloads untouched", () => {
    const body = { content: "hi", allowed_mentions: { parse: [] } };
    expect(normalizeMessageBody("discord", body)).toBe(body);
  });

  it("uses empty allowed_mentions for Fluxer, including nested message bodies", () => {
    expect(
      normalizeMessageBody("fluxer", {
        embeds: [{ title: "Hi" }],
        allowed_mentions: { parse: [] },
      }),
    ).toEqual({
      embeds: [{ title: "Hi" }],
      allowed_mentions: {},
    });

    expect(
      normalizeMessageBody("fluxer", {
        name: "Post",
        message: { content: "hi", allowed_mentions: { parse: [], replied_user: false } },
      }),
    ).toEqual({
      name: "Post",
      message: { content: "hi", allowed_mentions: {} },
    });
  });

  it("does not collapse allowed_mentions that intentionally parse users", () => {
    const body = { allowed_mentions: { parse: ["users"], users: ["1"] } };
    expect(normalizeMessageBody("fluxer", body)).toEqual(body);
  });
});

describe("platform avatar URLs", () => {
  it("preserves Discord URLs", () => {
    expect(avatarUrlFor("discord", { id: "4194304", avatar: "hash" })).toBe(
      "https://cdn.discordapp.com/avatars/4194304/hash.png?size=128",
    );
    expect(
      memberAvatarUrlFor("discord", {
        guild_id: "123456789012345678",
        avatar: "memberhash",
        user: { id: "4194304" },
      }),
    ).toBe(
      "https://cdn.discordapp.com/guilds/123456789012345678/users/4194304/avatars/memberhash.png?size=128",
    );
  });

  it("builds Fluxer URLs with animated extensions and default avatars", () => {
    expect(
      avatarUrlFor(
        "fluxer",
        { id: "4194304", avatar: "a_animated" },
        "https://media.fluxer.test/",
        160,
      ),
    ).toBe("https://media.fluxer.test/avatars/4194304/a_animated.gif?size=160");
    expect(avatarUrlFor("fluxer", { id: "4194304", avatar: "still" })).toBe(
      "https://fluxerusercontent.com/avatars/4194304/still.webp?size=128",
    );
    expect(
      memberAvatarUrlFor("fluxer", {
        guild_id: "223456789012345678",
        avatar: "member",
        user: { id: "4194304" },
      }),
    ).toBe(
      "https://fluxerusercontent.com/guilds/223456789012345678/users/4194304/avatars/member.webp?size=128",
    );
    expect(avatarUrlFor("fluxer", { id: "4194304" })).toBe(
      "https://fluxerusercontent.com/embed/avatars/1.png",
    );
  });
});

describe("messaging dispatch", () => {
  it("posts to Discord with the original payload", async () => {
    const calls = stubFetch();
    await post(
      env,
      { platform: "discord", channelId: "123456789012345678" },
      {
        content: "hi",
        allowed_mentions: { parse: [] },
      },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://discord.com/api/v10/channels/123456789012345678/messages");
    expect(calls[0].init?.headers).toMatchObject({ authorization: "Bot discord-token" });
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({
      content: "hi",
      allowed_mentions: { parse: [] },
    });
  });

  it("posts to Fluxer with normalized mentions and the Fluxer token", async () => {
    const calls = stubFetch();
    await post(
      env,
      { platform: "fluxer", channelId: "1582437333112717343" },
      {
        embeds: [{ title: "Hi" }],
        allowed_mentions: { parse: [] },
      },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://fluxer.test/api/channels/1582437333112717343/messages");
    expect(calls[0].init?.headers).toMatchObject({ authorization: "Bot fluxer-token" });
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({
      embeds: [{ title: "Hi" }],
      allowed_mentions: {},
    });
  });
});
