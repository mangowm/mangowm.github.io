import { describe, expect, it } from "vite-plus/test";
import {
  bridgeChannel,
  bridgeChannels,
  clip,
  discordAvatar,
  discordName,
  fluxerAvatar,
  fluxerName,
  webhookFromUrl,
  type BridgeEnv,
} from "./bridge.ts";

const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  BRIDGE_CHANNELS: JSON.stringify([
    { discord: "123456789012345678", fluxer: "223456789012345678" },
    { discord: "323456789012345678", fluxer: "423456789012345678" },
  ]),
} satisfies BridgeEnv;

describe("bridge channels", () => {
  it("reads discord/fluxer pairs", () => {
    expect(bridgeChannels(env)).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "323456789012345678", fluxer: "423456789012345678" },
    ]);
  });

  it("drops invalid entries and duplicates", () => {
    const channels = bridgeChannels({
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "not-a-channel", fluxer: "423456789012345678" },
        { discord: 1, fluxer: "423456789012345678" },
        "nope",
      ]),
    });

    expect(channels).toHaveLength(1);
  });

  it("returns an empty list for bad JSON", () => {
    expect(bridgeChannels({ ...env, BRIDGE_CHANNELS: "{" })).toEqual([]);
  });

  it("finds a mapping in either direction", () => {
    expect(bridgeChannel(env, "discord", "123456789012345678")?.fluxer).toBe("223456789012345678");
    expect(bridgeChannel(env, "fluxer", "223456789012345678")?.discord).toBe("123456789012345678");
    expect(bridgeChannel(env, "discord", "999999999999999999")).toBeNull();
  });
});

describe("bridge formatting", () => {
  it("clips long content to the target limit", () => {
    expect(clip("hello", 10)).toBe("hello");
    expect(clip("hello world", 6)).toBe("hello…");
  });

  it("uses the member nickname first", () => {
    expect(
      discordName({
        id: "1",
        member: { nick: "nick" },
        author: { username: "user", global_name: "global" },
      }),
    ).toBe("nick");
  });

  it("builds Discord avatars from the member or user hash", () => {
    expect(
      discordAvatar({
        id: "1",
        guild_id: "2",
        member: { avatar: "member-hash" },
        author: { id: "3", avatar: "user-hash" },
      }),
    ).toBe("https://cdn.discordapp.com/guilds/2/users/3/avatars/member-hash.png?size=128");

    expect(discordAvatar({ id: "1", author: { id: "3", avatar: "user-hash" } })).toBe(
      "https://cdn.discordapp.com/avatars/3/user-hash.png?size=128",
    );
  });

  it("builds Fluxer avatars and uses gif for animated hashes", () => {
    expect(
      fluxerAvatar({
        id: "1",
        guild_id: "2",
        member: { avatar: "a_member-hash" },
        author: { id: "3", avatar: "user-hash" },
      }),
    ).toBe("https://fluxerusercontent.com/guilds/2/users/3/avatars/a_member-hash.gif");

    expect(fluxerAvatar({ id: "1", author: { id: "3", avatar: "user-hash" } })).toBe(
      "https://fluxerusercontent.com/avatars/3/user-hash.png",
    );
  });

  it("uses the display name for Fluxer messages", () => {
    expect(fluxerName({ id: "1", author: { username: "user", global_name: "global" } })).toBe(
      "global",
    );
  });
});

describe("webhook URLs", () => {
  it("extracts the id and token", () => {
    expect(webhookFromUrl("https://discord.com/api/webhooks/123456789012345678/token_abc")).toEqual(
      {
        id: "123456789012345678",
        token: "token_abc",
      },
    );
  });

  it("rejects unrelated URLs", () => {
    expect(webhookFromUrl("https://example.com/webhooks/nope")).toBeNull();
  });
});
