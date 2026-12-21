import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { memorySql } from "./bridge-test-helpers.ts";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import { Gateway } from "./gateway.ts";
import { ensureLevels } from "./level.ts";

const discovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
    webapp: "https://fluxer.test",
  },
};

const baseEnv = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
  FLUXER_MEDIA_URL: "https://media.fluxer.test",
};

type FetchCall = { url: string; init?: RequestInit };

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function stubFetch(extra?: (url: string) => Response | undefined): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init });
      if (url === "https://fluxer.com/.well-known/fluxer") {
        return new Response(JSON.stringify(discovery), { status: 200 });
      }
      const custom = extra?.(url);
      if (custom) return custom;
      if (url === "https://discord.com/api/v10/users/@me") {
        return new Response(JSON.stringify({ id: "800000000000000001" }), { status: 200 });
      }
      if (url === "https://fluxer.test/api/users/@me") {
        return new Response(JSON.stringify({ id: "800000000000000002" }), { status: 200 });
      }
      if (url.includes("/messages") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "posted" }), { status: 200 });
      }
      if (url.includes("/roles/")) return new Response(null, { status: 204 });
      return new Response("not found", { status: 404 });
    }),
  );
  return calls;
}

function makeGateway(env: Record<string, unknown>, sql = memorySql().sql) {
  const waits: Promise<unknown>[] = [];
  const ctx = {
    storage: { sql },
    waitUntil(work: Promise<unknown>) {
      waits.push(work);
    },
  };
  const gateway = Object.create(Gateway.prototype) as Gateway;
  Object.assign(gateway, {
    env,
    ctx,
    discordSeen: new Set<string>(),
    fluxerSeen: new Set<string>(),
    discordSessionId: null,
    discordSequence: null,
    discordTries: 0,
    discordError: null,
    discordRetryAt: null,
    discordBotUserId: null,
    fluxerSessionId: null,
    fluxerSequence: null,
    fluxerTries: 0,
    fluxerError: null,
    fluxerRetryAt: null,
    fluxerBotUserId: null,
    lastPreview: null,
    lastWelcome: null,
    lastBoost: null,
    lastLevel: null,
    lastReaction: null,
    lastBridge: null,
    lastFluxerBridge: null,
    lastFluxerPreview: null,
    lastFluxerWelcome: null,
    lastFluxerLevel: null,
    lastFluxerReaction: null,
  });
  return { gateway, waits, sql };
}

function bridgeMeta(sql: SqlStorage, key: string): string | null {
  return (
    sql.exec<{ value: string }>("SELECT value FROM bridge_meta WHERE key = ?", key).toArray()[0]
      ?.value ?? null
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("gateway Fluxer dispatch", () => {
  it("captures the Fluxer bot user id from READY", async () => {
    const { gateway, waits, sql } = makeGateway(baseEnv);
    gateway.dispatchFluxer({
      op: 0,
      t: "READY",
      d: { session_id: "fluxer-session", user: { id: "900000000000000001" } },
    });

    expect(bridgeMeta(sql, "bot_user_id:fluxer")).toBe("900000000000000001");
    expect(gateway.snapshotFluxer()).toMatchObject({ session: true });
    await Promise.all(waits);
  });

  it("falls back to /users/@me when READY omits the Fluxer user", async () => {
    const calls = stubFetch();
    const { gateway, waits, sql } = makeGateway(baseEnv);
    gateway.dispatchFluxer({
      op: 0,
      t: "READY",
      d: { session_id: "fluxer-session" },
    });
    await Promise.all(waits);

    expect(bridgeMeta(sql, "bot_user_id:fluxer")).toBe("800000000000000002");
    expect(calls.some((call) => call.url === "https://fluxer.test/api/users/@me")).toBe(true);
  });

  it("captures and falls back for the Discord bot user id", async () => {
    const calls = stubFetch();
    const first = makeGateway(baseEnv);
    first.gateway.dispatchDiscord({
      op: 0,
      t: "READY",
      d: { session_id: "discord-session", user: { id: "900000000000000002" } },
    });
    expect(bridgeMeta(first.sql, "bot_user_id:discord")).toBe("900000000000000002");
    await Promise.all(first.waits);

    const second = makeGateway(baseEnv);
    second.gateway.dispatchDiscord({
      op: 0,
      t: "READY",
      d: { session_id: "discord-session" },
    });
    await Promise.all(second.waits);
    expect(bridgeMeta(second.sql, "bot_user_id:discord")).toBe("800000000000000001");
    expect(calls.some((call) => call.url === "https://discord.com/api/v10/users/@me")).toBe(true);
  });

  it("runs preview and XP on Fluxer message creates alongside the bridge", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubFetch();
    const { gateway, waits, sql } = makeGateway({
      ...baseEnv,
      LEVEL_CHANNEL_ID: "111111111111111111",
      FLUXER_LEVEL_CHANNEL_ID: "222222222222222222",
    });
    ensureLevels(sql);
    sql.exec(
      `INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at)
       VALUES ('fluxer', ?, 60, 0, 0)`,
      "424242424242424242",
    );

    gateway.dispatchFluxer({
      op: 0,
      t: "MESSAGE_CREATE",
      d: {
        id: "500000000000000001",
        guild_id: "999999999999999999",
        channel_id: "333333333333333333",
        content: "hello",
        author: { id: "424242424242424242", username: "alice" },
        member: { nick: "alice", roles: [] },
      },
    });
    await Promise.all(waits);

    expect(gateway.snapshotFluxer()).toMatchObject({
      lastPreview: { outcome: "no-link" },
      lastLevel: { outcome: "posted" },
    });
    expect(
      calls.some(
        (call) => call.url === "https://fluxer.test/api/channels/222222222222222222/messages",
      ),
    ).toBe(true);
    expect(calls.some((call) => call.url.startsWith("https://discord.com/"))).toBe(false);
  });

  it("awards Fluxer reaction XP from MESSAGE_REACTION_ADD", async () => {
    const { gateway, waits, sql } = makeGateway(baseEnv);
    ensureLevels(sql);
    gateway.dispatchFluxer({
      op: 0,
      t: "MESSAGE_REACTION_ADD",
      d: {
        guild_id: "999999999999999999",
        channel_id: "333333333333333333",
        user_id: "424242424242424242",
        member: { roles: [], user: { id: "424242424242424242", username: "alice" } },
      },
    });
    await Promise.all(waits);

    expect(gateway.snapshotFluxer().lastReaction?.outcome).toBe("no-level");
    expect(
      sql
        .exec<{ xp: number }>(
          "SELECT xp FROM levels WHERE platform = 'fluxer' AND user_id = ?",
          "424242424242424242",
        )
        .toArray()[0]?.xp,
    ).toBe(25);
  });

  it("applies Fluxer role panel reactions alongside XP and cleans up the reaction", async () => {
    const { gateway, waits, sql } = makeGateway(baseEnv);
    ensureLevels(sql);
    const messageId = "500000000000000009";
    const roleId = "111111111111111111";
    const userId = "424242424242424242";
    gateway.savePanelConfig(`fluxer:${messageId}`, {
      platform: "fluxer",
      mode: "add",
      roles: [{ emoji: "✅", roleId, label: "Verify" }],
      replies: { added: "Verified" },
    });
    gateway.fluxerBotUserId = "900000000000000001";

    const calls = stubFetch((url) => {
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      return undefined;
    });

    gateway.dispatchFluxer({
      op: 0,
      t: "MESSAGE_REACTION_ADD",
      d: {
        guild_id: "999999999999999999",
        channel_id: "333333333333333333",
        message_id: messageId,
        user_id: userId,
        emoji: { name: "✅" },
        member: { roles: [], user: { id: userId, username: "alice" } },
      },
    });
    await Promise.all(waits);

    expect(
      calls.some(
        (call) =>
          call.url.endsWith(`/guilds/999999999999999999/members/${userId}/roles/${roleId}`) &&
          call.init?.method === "PUT",
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(
            `/channels/333333333333333333/messages/${messageId}/reactions/${encodeURIComponent("✅")}/${userId}`,
          ) && call.init?.method === "DELETE",
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.endsWith("/users/@me/channels") ||
          (call.url.includes("/messages") && call.init?.method === "POST"),
      ),
    ).toBe(false);
    expect(gateway.snapshotFluxer().lastReaction?.outcome).toBe("no-level");
  });

  it("ignores Fluxer bot reactions for role panels", async () => {
    const { gateway, waits } = makeGateway(baseEnv);
    const messageId = "500000000000000010";
    const roleId = "111111111111111111";
    gateway.savePanelConfig(`fluxer:${messageId}`, {
      platform: "fluxer",
      mode: "add",
      roles: [{ emoji: "✅", roleId, label: "Verify" }],
    });
    gateway.fluxerBotUserId = "900000000000000001";
    const calls = stubFetch();

    for (const event of [
      {
        user_id: "900000000000000001",
        member: { roles: [], user: { id: "900000000000000001", bot: true } },
      },
      {
        user_id: "424242424242424242",
        member: { roles: [], user: { id: "424242424242424242", bot: true } },
      },
    ]) {
      gateway.dispatchFluxer({
        op: 0,
        t: "MESSAGE_REACTION_ADD",
        d: {
          guild_id: "999999999999999999",
          channel_id: "333333333333333333",
          message_id: messageId,
          emoji: { name: "✅" },
          ...event,
        },
      });
    }
    await Promise.all(waits);

    expect(
      calls.some((call) => call.url.includes("/roles/") || call.url.includes("/reactions/")),
    ).toBe(false);
  });

  it("dedupes replayed Fluxer reaction panel events", async () => {
    const { gateway, waits } = makeGateway(baseEnv);
    const messageId = "500000000000000011";
    const roleId = "111111111111111111";
    const userId = "424242424242424242";
    gateway.savePanelConfig(`fluxer:${messageId}`, {
      platform: "fluxer",
      mode: "add",
      roles: [{ emoji: "✅", roleId, label: "Verify" }],
    });
    gateway.fluxerBotUserId = "900000000000000001";
    const calls = stubFetch((url) => {
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      return undefined;
    });

    const event = {
      guild_id: "999999999999999999",
      channel_id: "333333333333333333",
      message_id: messageId,
      user_id: userId,
      emoji: { name: "✅" },
      member: { roles: [], user: { id: userId, username: "alice" } },
    };
    gateway.dispatchFluxer({ op: 0, s: 7, t: "MESSAGE_REACTION_ADD", d: event });
    gateway.dispatchFluxer({ op: 0, s: 7, t: "MESSAGE_REACTION_ADD", d: event });
    await Promise.all(waits);

    expect(
      calls.filter(
        (call) =>
          call.url.endsWith(`/guilds/999999999999999999/members/${userId}/roles/${roleId}`) &&
          call.init?.method === "PUT",
      ),
    ).toHaveLength(1);
    expect(calls.some((call) => call.url.endsWith("/users/@me/channels"))).toBe(false);
  });

  it("removes the role when the member reacts again with a new sequence", async () => {
    const { gateway, waits } = makeGateway(baseEnv);
    const messageId = "500000000000000014";
    const roleId = "111111111111111111";
    const userId = "424242424242424242";
    gateway.savePanelConfig(`fluxer:${messageId}`, {
      platform: "fluxer",
      mode: "toggle",
      roles: [{ emoji: "✅", roleId, label: "Verify" }],
    });
    gateway.fluxerBotUserId = "900000000000000001";
    const calls = stubFetch((url) => {
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      if (url.endsWith(`/members/${userId}/roles/${roleId}`))
        return new Response(null, { status: 204 });
      return undefined;
    });

    const event = {
      guild_id: "999999999999999999",
      channel_id: "333333333333333333",
      message_id: messageId,
      user_id: userId,
      emoji: { name: "✅" },
      member: { roles: [], user: { id: userId, username: "alice" } },
    };
    gateway.dispatchFluxer({ op: 0, s: 10, t: "MESSAGE_REACTION_ADD", d: event });
    gateway.dispatchFluxer({
      op: 0,
      s: 11,
      t: "MESSAGE_REACTION_ADD",
      d: { ...event, member: { ...event.member, roles: [roleId] } },
    });
    await Promise.all(waits);

    const roleCalls = calls.filter((call) =>
      call.url.endsWith(`/guilds/999999999999999999/members/${userId}/roles/${roleId}`),
    );
    expect(roleCalls.map((call) => call.init?.method)).toEqual(["PUT", "DELETE"]);
  });

  it("logs a Fluxer reaction cleanup 403 without failing the role change", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { gateway, waits } = makeGateway(baseEnv);
    const messageId = "500000000000000012";
    const roleId = "111111111111111111";
    const userId = "424242424242424242";
    gateway.savePanelConfig(`fluxer:${messageId}`, {
      platform: "fluxer",
      mode: "add",
      roles: [{ emoji: "✅", roleId, label: "Verify" }],
    });
    gateway.fluxerBotUserId = "900000000000000001";
    const calls = stubFetch((url) => {
      if (url.includes("/reactions/")) return new Response("forbidden", { status: 403 });
      return undefined;
    });

    gateway.dispatchFluxer({
      op: 0,
      t: "MESSAGE_REACTION_ADD",
      d: {
        guild_id: "999999999999999999",
        channel_id: "333333333333333333",
        message_id: messageId,
        user_id: userId,
        emoji: { name: "✅" },
        member: { roles: [], user: { id: userId, username: "alice" } },
      },
    });
    await Promise.all(waits);

    expect(
      calls.some(
        (call) =>
          call.url.endsWith(`/guilds/999999999999999999/members/${userId}/roles/${roleId}`) &&
          call.init?.method === "PUT",
      ),
    ).toBe(true);
    expect(error.mock.calls.some((args) => args.join(" ").includes("MANAGE_MESSAGES"))).toBe(true);
  });

  it("applies Fluxer custom emoji role panel reactions", async () => {
    const { gateway, waits } = makeGateway(baseEnv);
    const messageId = "500000000000000013";
    const roleId = "111111111111111111";
    const userId = "424242424242424242";
    const emoji = { id: "1583186837252349967", name: "aerynos" };
    gateway.savePanelConfig(`fluxer:${messageId}`, {
      platform: "fluxer",
      mode: "toggle",
      roles: [{ emoji: "aerynos:1583186837252349967", roleId, label: "Aerynos" }],
    });
    gateway.fluxerBotUserId = "900000000000000001";
    const calls = stubFetch((url) => {
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      return undefined;
    });

    gateway.dispatchFluxer({
      op: 0,
      t: "MESSAGE_REACTION_ADD",
      d: {
        guild_id: "999999999999999999",
        channel_id: "333333333333333333",
        message_id: messageId,
        user_id: userId,
        emoji,
        member: { roles: [], user: { id: userId, username: "alice" } },
      },
    });
    await Promise.all(waits);

    expect(
      calls.some(
        (call) =>
          call.url.endsWith(`/guilds/999999999999999999/members/${userId}/roles/${roleId}`) &&
          call.init?.method === "PUT",
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(
            `/channels/333333333333333333/messages/${messageId}/reactions/${encodeURIComponent("aerynos:1583186837252349967")}/${userId}`,
          ) && call.init?.method === "DELETE",
      ),
    ).toBe(true);
  });

  it("runs welcome and level-role restore on Fluxer member adds", async () => {
    const { gateway, waits } = makeGateway(baseEnv);
    gateway.dispatchFluxer({
      op: 0,
      t: "GUILD_MEMBER_ADD",
      d: {
        guild_id: "999999999999999999",
        joined_at: "1700000000000",
        user: { id: "424242424242424242", username: "alice" },
        roles: [],
      },
    });
    await Promise.all(waits);

    expect(gateway.snapshotFluxer()).toMatchObject({
      lastWelcome: { outcome: "no-channel" },
    });
  });

  it("scopes gateway level import and export by platform", () => {
    const { gateway, sql } = makeGateway({});
    ensureLevels(sql);

    expect(gateway.importLevels([["424242424242424242", 50]], "fluxer")).toBe(1);
    expect(gateway.importLevels([["424242424242424242", 75]], "discord")).toBe(1);
    expect(gateway.exportLevels("fluxer")).toEqual([{ user_id: "424242424242424242", xp: 50 }]);
    expect(gateway.exportLevels("discord")).toEqual([{ user_id: "424242424242424242", xp: 75 }]);
    expect(
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM xp_buckets WHERE platform = 'discord' AND bucket = 0",
        )
        .toArray()[0]?.n,
    ).toBe(1);
  });
});
