import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { boostMessage, boostProps } from "./boost.ts";

const message = {
  guild_id: "1430889676264177687",
  channel_id: "1577233432050798783",
  type: 8,
  author: { id: "4194304", username: "atheeq", global_name: "Atheeq" },
  member: { nick: "Atheeq", user: { id: "4194304" } },
};

const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  BOOST_CHANNEL_ID: "123456789012345678",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("boost cards", () => {
  it("stays Discord-only", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(boostMessage(message, env, "fluxer")).resolves.toBe("unsupported");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps Discord boost props and channel behavior", async () => {
    expect(boostProps(message).title).toBe("Thanks, Atheeq");
    expect(boostProps(message).avatar).toBe("https://cdn.discordapp.com/embed/avatars/1.png");
    await expect(boostMessage(message, { DISCORD_BOT_TOKEN: "bot-token" })).resolves.toBe(
      "no-channel",
    );
  });
});
