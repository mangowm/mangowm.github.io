import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { clip, discordAvatar, discordName, fluxerAvatar, fluxerName } from "./bridge.ts";
import { env, prepareBridgeTest, resetBridgeTest } from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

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

  it("falls back to Discord default avatars", () => {
    expect(discordAvatar({ id: "1", author: { id: "4194304" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/1.png",
    );
    expect(discordAvatar({ id: "1", author: { id: "4194304", discriminator: "0" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/1.png",
    );
    expect(discordAvatar({ id: "1", author: { id: "4194304", discriminator: "1234" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/4.png",
    );
    expect(discordAvatar({ id: "1", author: { id: "not-a-snowflake" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/0.png",
    );
    expect(discordAvatar({ id: "1", author: { username: "legacy" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/0.png",
    );
    expect(discordAvatar({ id: "1" })).toBeNull();
  });

  it("builds Fluxer avatars with the media base and Fluxcord format", () => {
    expect(
      fluxerAvatar(
        {
          id: "1",
          guild_id: "2",
          member: { avatar: "a_member-hash" },
          author: { id: "3", avatar: "user-hash" },
        },
        undefined,
        "https://fluxer.test/media/",
      ),
    ).toBe("https://fluxer.test/media/guilds/2/users/3/avatars/a_member-hash.gif?size=160");

    expect(
      fluxerAvatar({
        id: "1",
        author: { id: "3", avatar: "user-hash" },
      }),
    ).toBe("https://fluxerusercontent.com/avatars/3/user-hash.webp?size=160");

    expect(
      fluxerAvatar(
        { id: "1", author: { id: "3", avatar: "user-hash" } },
        { ...env, FLUXER_MEDIA_URL: "https://media.override/" },
      ),
    ).toBe("https://media.override/avatars/3/user-hash.webp?size=160");
  });

  it("falls back to Fluxer default avatars", () => {
    expect(
      fluxerAvatar({ id: "1", author: { id: "4194304" } }, undefined, "https://fluxer.test/media"),
    ).toBe("https://fluxer.test/media/embed/avatars/1.png");
    expect(fluxerAvatar({ id: "1", author: { id: "not-a-snowflake" } })).toBe(
      "https://fluxerusercontent.com/embed/avatars/0.png",
    );
    expect(
      fluxerAvatar(
        { id: "1", author: { id: "3" } },
        { ...env, FLUXER_MEDIA_URL: "https://media.override/" },
      ),
    ).toBe("https://media.override/embed/avatars/0.png");
    expect(fluxerAvatar({ id: "1", author: { username: "no-id" } })).toBeNull();
  });

  it("uses the display name for Fluxer messages", () => {
    expect(fluxerName({ id: "1", author: { username: "user", global_name: "global" } })).toBe(
      "global",
    );
  });
});
