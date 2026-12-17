import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { memorySql } from "./bridge-test-helpers.ts";
import {
  ensureLevels,
  levelBody,
  levelProps,
  messageXp,
  reactionXp,
  restoreLevelRole,
} from "./level.ts";

const message = {
  guild_id: "1430889676264177687",
  channel_id: "1577233432050798783",
  author: { id: "424242424242424242", username: "atheeq", global_name: "Atheeq" },
  member: { nick: "atheeq", roles: [] },
};

describe("level announcements", () => {
  it("includes level, earned tier and rank in one message", () => {
    const body = levelBody(message, 15, false, {
      tier: { name: "Sprout" },
      earned: true,
      rank: 7,
    });

    expect(body.content).toBe("atheeq reached level 15 · earned Sprout · rank #7");
  });

  it("shows the tier without earned when it did not change", () => {
    const body = levelBody(message, 32, false, {
      tier: { name: "Sapling" },
      earned: false,
      rank: 10,
    });

    expect(body.content).toBe("atheeq reached level 32 · Sapling · rank #10");
  });

  it("puts an earned tier and rank on the card subtitle", () => {
    const props = levelProps(message, 15, { tier: { name: "Sprout" }, earned: true, rank: 7 });

    expect(props.title).toBe("atheeq reached level 15");
    expect(props.subtitle).toBe("Earned Sprout · Rank #7");
  });

  it("puts an unchanged tier and rank on the card subtitle", () => {
    const props = levelProps(message, 32, { tier: { name: "Sapling" }, earned: false, rank: 10 });

    expect(props.subtitle).toBe("Sapling · Rank #10");
  });

  it("still shows a rank before the first tier", () => {
    const props = levelProps(message, 4, { rank: 50 });

    expect(props.subtitle).toBe("Rank #50");
  });
});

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
      if (url.includes("/roles/")) return new Response(null, { status: 204 });
      if (url.includes("/messages")) {
        return new Response(JSON.stringify({ id: "posted" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }),
  );
  return calls;
}

const fluxerEnv = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
  FLUXER_MEDIA_URL: "https://media.fluxer.test",
  LEVEL_CHANNEL_ID: "111111111111111111",
  FLUXER_LEVEL_CHANNEL_ID: "222222222222222222",
  FLUXER_LEVEL_ROLE_SEED: "555555555555555555",
};

const xpMessage = {
  guild_id: "999999999999999999",
  channel_id: "333333333333333333",
  content: "hello",
  author: { id: "424242424242424242", username: "alice", global_name: "Alice" },
  member: { nick: "alice", roles: [] },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("platform-scoped levels", () => {
  it("migrates a legacy user_id table to platform-scoped rows", () => {
    const { sql } = memorySql();
    sql.exec(
      `CREATE TABLE levels (
        user_id TEXT PRIMARY KEY,
        xp INTEGER NOT NULL,
        last_xp_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
    );
    sql.exec(
      "INSERT INTO levels (user_id, xp, last_xp_at) VALUES ('424242424242424242', 120, 1000)",
    );

    ensureLevels(sql);
    ensureLevels(sql);

    const primary = sql
      .exec<{ name: string; pk: number }>("PRAGMA table_info(levels)")
      .toArray()
      .filter((column) => Number(column.pk) > 0)
      .map((column) => column.name)
      .sort();
    expect(primary).toEqual(["platform", "user_id"]);

    const rows = sql
      .exec<{ platform: string; user_id: string; xp: number; last_reaction_at: number }>(
        "SELECT platform, user_id, xp, last_reaction_at FROM levels",
      )
      .toArray();
    expect(rows).toEqual([
      {
        platform: "discord",
        user_id: "424242424242424242",
        xp: 120,
        last_reaction_at: 0,
      },
    ]);
  });

  it("awards Fluxer XP separately and posts to the Fluxer level channel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { sql } = memorySql();
    ensureLevels(sql);
    sql.exec(
      `INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at)
       VALUES ('discord', ?, 60, 0, 0), ('fluxer', ?, 60, 0, 0)`,
      "424242424242424242",
      "424242424242424242",
    );
    const calls = stubFetch();

    await expect(messageXp(xpMessage, fluxerEnv, sql, "fluxer")).resolves.toBe("posted");

    expect(calls.some((call) => call.url.startsWith("https://discord.com/"))).toBe(false);
    expect(
      calls.some(
        (call) =>
          call.url === "https://fluxer.test/api/channels/222222222222222222/messages" &&
          call.init?.method === "POST",
      ),
    ).toBe(true);

    const rows = sql
      .exec<{ platform: string; xp: number }>(
        "SELECT platform, xp FROM levels WHERE user_id = ? ORDER BY platform",
        "424242424242424242",
      )
      .toArray();
    expect(rows.find((row) => row.platform === "discord")?.xp).toBe(60);
    expect(rows.find((row) => row.platform === "fluxer")?.xp ?? 0).toBeGreaterThan(60);
  });

  it("falls back to the Fluxer source channel, never the Discord channel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { sql } = memorySql();
    ensureLevels(sql);
    sql.exec(
      `INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at)
       VALUES ('fluxer', ?, 60, 0, 0)`,
      "424242424242424242",
    );
    const calls = stubFetch();

    await expect(
      messageXp(xpMessage, { ...fluxerEnv, FLUXER_LEVEL_CHANNEL_ID: undefined }, sql, "fluxer"),
    ).resolves.toBe("posted");

    expect(
      calls.some(
        (call) => call.url === "https://fluxer.test/api/channels/333333333333333333/messages",
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.includes("/channels/111111111111111111/") ||
          call.url.startsWith("https://discord.com/"),
      ),
    ).toBe(false);
  });

  it("awards reaction XP to the Fluxer balance", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { sql } = memorySql();
    ensureLevels(sql);
    sql.exec(
      `INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at)
       VALUES ('fluxer', ?, 50, 0, 0)`,
      "424242424242424242",
    );
    const calls = stubFetch();

    await expect(
      reactionXp(
        {
          guild_id: "999999999999999999",
          channel_id: "333333333333333333",
          user_id: "424242424242424242",
          member: { roles: [], user: { id: "424242424242424242", username: "alice" } },
        },
        fluxerEnv,
        sql,
        "fluxer",
      ),
    ).resolves.toBe("posted");

    expect(
      calls.some(
        (call) => call.url === "https://fluxer.test/api/channels/222222222222222222/messages",
      ),
    ).toBe(true);
    const xp = sql
      .exec<{ xp: number }>(
        "SELECT xp FROM levels WHERE platform = 'fluxer' AND user_id = ?",
        "424242424242424242",
      )
      .toArray()[0]?.xp;
    expect(xp).toBe(75);
  });

  it("restores level roles through the Fluxer role endpoint", async () => {
    const { sql } = memorySql();
    ensureLevels(sql);
    sql.exec(
      `INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at)
       VALUES ('fluxer', ?, 0, 0, 0)`,
      "424242424242424242",
    );
    const calls = stubFetch();

    const result = await restoreLevelRole(
      {
        guild_id: "999999999999999999",
        roles: [],
        user: { id: "424242424242424242" },
      },
      fluxerEnv,
      sql,
      "fluxer",
    );

    expect(result?.tier?.name).toBe("Seed");
    expect(result?.earned).toBe(true);
    const roleCall = calls.find((call) => call.url.includes("/roles/"));
    expect(roleCall?.url).toBe(
      "https://fluxer.test/api/guilds/999999999999999999/members/424242424242424242/roles/555555555555555555",
    );
    expect(roleCall?.init?.method).toBe("PUT");
    expect(
      (roleCall?.init?.headers as Record<string, string> | undefined)?.["x-audit-log-reason"],
    ).toBe(encodeURIComponent("Level 0 reward"));
    expect(calls.some((call) => call.url.startsWith("https://discord.com/"))).toBe(false);
  });

  it("skips Fluxer role syncing when no Fluxer token is configured", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sql } = memorySql();
    ensureLevels(sql);
    sql.exec(
      `INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at)
       VALUES ('fluxer', ?, 0, 0, 0)`,
      "424242424242424242",
    );
    const calls = stubFetch();

    const result = await restoreLevelRole(
      {
        guild_id: "999999999999999999",
        roles: [],
        user: { id: "424242424242424242" },
      },
      { ...fluxerEnv, FLUXER_BOT_TOKEN: undefined },
      sql,
      "fluxer",
    );

    expect(result).toBeNull();
    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
  });
});
