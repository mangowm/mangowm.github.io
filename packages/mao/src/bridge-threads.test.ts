import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  channelMeta,
  ensureBridge,
  linkFor,
  mapAppliedTags,
  mappingForChannel,
  markThreadDeleting,
  mirrorThreadCreate,
  relayDiscordCreate,
  relayDiscordDelete,
  relayDiscordUpdate,
  relayFluxerCreate,
  relayFluxerDelete,
  relayFluxerUpdate,
  resolveBridgeContext,
  saveLink,
  saveThreadPair,
  threadFor,
  type BridgeChannel,
  type BridgeChannelMeta,
  type BridgeEnv,
  type BridgeThreadCreate,
} from "./bridge.ts";
import {
  env,
  json,
  jsonBody,
  memorySql,
  prepareBridgeTest,
  resetBridgeTest,
  sendCalls,
  stubBridgeFetch,
} from "./bridge-test-helpers.ts";

const DISCORD_PARENT = "123456789012345678";
const FLUXER_PARENT = "223456789012345678";

const threadEnv: BridgeEnv = {
  ...env,
  BRIDGE_CHANNELS: JSON.stringify([
    { discord: DISCORD_PARENT, fluxer: FLUXER_PARENT, threads: true },
  ]),
};

const discordChannel = (id: string) => `https://discord.com/api/v10/channels/${id}`;
const fluxerChannel = (id: string) => `https://fluxer.test/api/channels/${id}`;
const discordMessage = (channelId: string, messageId: string) =>
  `${discordChannel(channelId)}/messages/${messageId}`;
beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

function forumParentMeta(
  platform: "discord" | "fluxer",
  overrides: Partial<BridgeChannelMeta> = {},
): BridgeChannelMeta {
  return {
    platform,
    channelId: platform === "discord" ? DISCORD_PARENT : FLUXER_PARENT,
    type: 15,
    availableTags: [],
    flags: 0,
    fetchedAt: 1,
    ...overrides,
  };
}

describe("bridge schema v3", () => {
  it("creates thread and channel metadata tables on a fresh database", () => {
    const { sql, db } = memorySql();
    ensureBridge(sql);

    const version = db
      .prepare("SELECT value FROM bridge_meta WHERE key = 'schema_version'")
      .get() as { value: string };
    expect(version.value).toBe("3");

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toContain("bridge_threads");
    expect(tables).toContain("bridge_channel_meta");

    const indexes = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexes).toContain("bridge_threads_peer_idx");
    expect(indexes).toContain("bridge_links_source_channel_idx");
    expect(indexes).toContain("bridge_links_target_channel_idx");
  });

  it("upgrades a v2 database without losing existing links", () => {
    const { sql, db } = memorySql();
    db.exec(
      `CREATE TABLE bridge_links (
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_channel_id TEXT,
        target TEXT NOT NULL,
        target_channel_id TEXT NOT NULL,
        target_message_id TEXT NOT NULL,
        target_webhook_id TEXT,
        target_webhook_token TEXT,
        link_group TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (source, source_id)
      ) WITHOUT ROWID`,
    );
    db.exec(
      `CREATE TABLE bridge_meta (
        key TEXT NOT NULL PRIMARY KEY,
        value TEXT NOT NULL
      ) WITHOUT ROWID`,
    );
    db.prepare("INSERT INTO bridge_meta (key, value) VALUES ('schema_version', '2')").run();
    db.prepare(
      `INSERT INTO bridge_links
         (source, source_id, source_channel_id, target, target_channel_id, target_message_id,
          target_webhook_id, target_webhook_token, link_group, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    ).run(
      "discord",
      "3001",
      "777",
      "fluxer",
      FLUXER_PARENT,
      "3002",
      "hook",
      "secret",
      "group-1",
      123,
    );

    ensureBridge(sql);

    const version = db
      .prepare("SELECT value FROM bridge_meta WHERE key = 'schema_version'")
      .get() as { value: string };
    expect(version.value).toBe("3");
    expect(threadFor(sql, "discord", "missing")).toBeNull();
    expect(linkFor(sql, "discord", "3001")).toMatchObject({
      source: "discord",
      sourceId: "3001",
      sourceChannelId: "777",
      targetChannelId: FLUXER_PARENT,
      targetMessageId: "3002",
      linkGroup: "group-1",
      status: "active",
    });
  });
});

describe("bridge channel metadata and tags", () => {
  it("caches channel metadata and returns stale data when a refresh fails", async () => {
    const { sql, db } = memorySql();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let metaCalls = 0;
    let failMeta = false;
    const calls = stubBridgeFetch({
      customFetch: (url) => {
        if (url !== discordChannel(DISCORD_PARENT)) return undefined;
        metaCalls += 1;
        if (failMeta) return new Response("down", { status: 500 });
        return json({
          id: DISCORD_PARENT,
          type: 15,
          flags: 16,
          available_tags: [
            { id: "d1", name: "Bug", moderated: false },
            { id: "d2", name: "Mod", moderated: true },
          ],
        });
      },
    });

    const first = await channelMeta(threadEnv, sql, "discord", DISCORD_PARENT);
    expect(first).toMatchObject({
      platform: "discord",
      channelId: DISCORD_PARENT,
      type: 15,
      flags: 16,
    });
    expect(first?.availableTags).toEqual([
      { id: "d1", name: "Bug", moderated: false },
      { id: "d2", name: "Mod", moderated: true },
    ]);

    const cached = await channelMeta(threadEnv, sql, "discord", DISCORD_PARENT);
    expect(cached).toEqual(first);
    expect(metaCalls).toBe(1);

    db.prepare(
      "UPDATE bridge_channel_meta SET fetched_at = ? WHERE platform = 'discord' AND channel_id = ?",
    ).run(Date.now() - 60 * 60 * 1000, DISCORD_PARENT);
    failMeta = true;

    const stale = await channelMeta(threadEnv, sql, "discord", DISCORD_PARENT);
    expect(stale).toMatchObject({ type: 15, flags: 16 });
    expect(metaCalls).toBeGreaterThan(1);
    const callsAfterFailure = metaCalls;
    expect(errors).toHaveBeenCalled();
    expect(calls.some((call) => call.url === discordChannel(DISCORD_PARENT))).toBe(true);

    failMeta = false;
    const refreshed = await channelMeta(threadEnv, sql, "discord", DISCORD_PARENT, {
      force: true,
    });
    expect(refreshed?.type).toBe(15);
    expect(metaCalls).toBe(callsAfterFailure + 1);
  });

  it("maps applied tags by normalized name and separates moderated tags", () => {
    const source = forumParentMeta("discord", {
      availableTags: [
        { id: "s1", name: "Bug", moderated: false },
        { id: "s2", name: "Feature", moderated: false },
        { id: "s3", name: "Mod", moderated: false },
        { id: "s4", name: "Unknown", moderated: false },
      ],
    });
    const target = forumParentMeta("fluxer", {
      availableTags: [
        { id: "t1", name: " bug ", moderated: false },
        { id: "t2", name: "FEATURE", moderated: false },
        { id: "t3", name: "mod", moderated: true },
      ],
    });

    expect(mapAppliedTags(source, target, ["s1", "s2", "s3", "s4", "missing"])).toEqual({
      creationTags: ["t1", "t2"],
      moderatedTags: ["t3"],
    });
    expect(mapAppliedTags(source, target, ["s4"])).toEqual({
      creationTags: [],
      moderatedTags: [],
    });
    expect(mapAppliedTags(source, target, null)).toEqual({
      creationTags: [],
      moderatedTags: [],
    });
  });

  it("caps mapped tags at five", () => {
    const source = forumParentMeta("discord", {
      availableTags: ["A", "B", "C", "D", "E", "F"].map((name) => ({
        id: `s${name}`,
        name,
        moderated: false,
      })),
    });
    const target = forumParentMeta("fluxer", {
      availableTags: ["A", "B", "C", "D", "E", "F"].map((name) => ({
        id: `t${name}`,
        name: name.toLowerCase(),
        moderated: false,
      })),
    });

    expect(
      mapAppliedTags(
        source,
        target,
        ["A", "B", "C", "D", "E", "F"].map((name) => `s${name}`),
      ),
    ).toEqual({
      creationTags: ["tA", "tB", "tC", "tD", "tE"],
      moderatedTags: [],
    });
  });
});

describe("bridge context resolution", () => {
  it("resolves parent mappings and mirrored threads to target contexts", async () => {
    const { sql } = memorySql();
    const mapping: BridgeChannel = {
      discord: DISCORD_PARENT,
      fluxer: FLUXER_PARENT,
      threads: true,
    };
    saveThreadPair(sql, {
      platform: "discord",
      threadId: "9001",
      parentChannelId: DISCORD_PARENT,
      peerPlatform: "fluxer",
      peerThreadId: "9501",
      peerParentChannelId: FLUXER_PARENT,
      starterMessageId: "9001",
      peerStarterMessageId: "9500",
    });

    await expect(
      resolveBridgeContext(threadEnv, sql, "discord", DISCORD_PARENT),
    ).resolves.toMatchObject({
      mapping,
      sourcePlatform: "discord",
      sourceChannelId: DISCORD_PARENT,
      targetPlatform: "fluxer",
      targetChannelId: FLUXER_PARENT,
      webhookChannelId: FLUXER_PARENT,
    });
    const parentContext = await resolveBridgeContext(threadEnv, sql, "discord", DISCORD_PARENT);
    expect(parentContext?.threadId).toBeUndefined();

    await expect(resolveBridgeContext(threadEnv, sql, "discord", "9001")).resolves.toEqual({
      mapping,
      sourcePlatform: "discord",
      sourceChannelId: "9001",
      targetPlatform: "fluxer",
      targetChannelId: "9501",
      webhookChannelId: FLUXER_PARENT,
      threadId: "9501",
    });
    await expect(resolveBridgeContext(threadEnv, sql, "fluxer", "9501")).resolves.toMatchObject({
      sourcePlatform: "fluxer",
      targetPlatform: "discord",
      targetChannelId: "9001",
      webhookChannelId: DISCORD_PARENT,
      threadId: "9001",
    });

    expect(mappingForChannel(threadEnv, sql, "discord", "9001")).toEqual(mapping);
    expect(mappingForChannel(threadEnv, sql, "fluxer", "9501")).toEqual(mapping);
    expect(mappingForChannel(threadEnv, sql, "discord", "unknown")).toBeNull();
  });

  it("rejects thread contexts for disabled, removed, unknown, or deleting mappings", async () => {
    const { sql } = memorySql();
    saveThreadPair(sql, {
      platform: "discord",
      threadId: "9001",
      parentChannelId: DISCORD_PARENT,
      peerPlatform: "fluxer",
      peerThreadId: "9501",
      peerParentChannelId: FLUXER_PARENT,
    });

    await expect(resolveBridgeContext(env, sql, "discord", "9001")).resolves.toBeNull();
    await expect(
      resolveBridgeContext({ ...threadEnv, BRIDGE_CHANNELS: "[]" }, sql, "discord", "9001"),
    ).resolves.toBeNull();
    await expect(resolveBridgeContext(threadEnv, sql, "discord", "nope")).resolves.toBeNull();

    markThreadDeleting(sql, "discord", "9001");
    await expect(resolveBridgeContext(threadEnv, sql, "discord", "9001")).resolves.toBeNull();
    await expect(resolveBridgeContext(threadEnv, sql, "fluxer", "9501")).resolves.toBeNull();
  });
});

describe("bridge forum thread mirroring", () => {
  it("mirrors a Discord forum post to Fluxer with mapped tags and a starter link", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) {
            return json({
              id: DISCORD_PARENT,
              type: 15,
              flags: 0,
              available_tags: [
                { id: "d-tag-1", name: "Bug", moderated: false },
                { id: "d-tag-2", name: "Moderated", moderated: false },
                { id: "d-tag-3", name: "Unmapped", moderated: false },
              ],
            });
          }
          if (url === fluxerChannel(FLUXER_PARENT)) {
            return json({
              id: FLUXER_PARENT,
              type: 15,
              flags: 0,
              available_tags: [
                { id: "f-tag-1", name: " bug ", moderated: false },
                { id: "f-tag-2", name: "moderated", moderated: true },
              ],
            });
          }
          if (url === discordMessage("9001", "9001")) {
            return json({
              id: "9001",
              channel_id: "9001",
              content: "hello forum",
              author: { id: "10", username: "alice" },
            });
          }
        }
        if (url === fluxerChannel("9501") && init?.method === "PATCH") {
          return json({ id: "9501" });
        }
        return undefined;
      },
      fluxerSend: () => json({ id: "9500", channel_id: "9501" }),
    });

    const sourceThread: BridgeThreadCreate = {
      id: "9001",
      parent_id: DISCORD_PARENT,
      type: 11,
      name: "My Post",
      newly_created: true,
      applied_tags: ["d-tag-1", "d-tag-2", "d-tag-3"],
    };

    await expect(mirrorThreadCreate("discord", sourceThread, threadEnv, sql)).resolves.toBe(
      "relayed",
    );

    const sends = sendCalls(calls);
    expect(sends).toHaveLength(1);
    expect(sends[0].url).toBe(
      "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret?wait=true",
    );
    expect(jsonBody(sends[0].init)).toMatchObject({
      thread_name: "My Post",
      applied_tags: ["f-tag-1"],
      content: "hello forum",
      username: "alice",
      allowed_mentions: {},
      nonce: "9001",
    });

    const patch = calls.find((call) => call.init?.method === "PATCH");
    expect(patch?.url).toBe(fluxerChannel("9501"));
    expect(jsonBody(patch?.init)).toEqual({
      applied_tags: ["f-tag-1", "f-tag-2"],
    });

    const sourceRow = threadFor(sql, "discord", "9001");
    expect(sourceRow).toMatchObject({
      platform: "discord",
      threadId: "9001",
      parentChannelId: DISCORD_PARENT,
      peerPlatform: "fluxer",
      peerThreadId: "9501",
      peerParentChannelId: FLUXER_PARENT,
      starterMessageId: "9001",
      peerStarterMessageId: "9500",
      state: "active",
    });
    expect(sourceRow?.linkGroup).toBeTruthy();
    expect(threadFor(sql, "fluxer", "9501")).toMatchObject({
      platform: "fluxer",
      threadId: "9501",
      parentChannelId: FLUXER_PARENT,
      peerPlatform: "discord",
      peerThreadId: "9001",
      peerParentChannelId: DISCORD_PARENT,
      starterMessageId: "9500",
      peerStarterMessageId: "9001",
    });

    const link = linkFor(sql, "discord", "9001");
    expect(link).toMatchObject({
      source: "discord",
      sourceId: "9001",
      sourceChannelId: "9001",
      target: "fluxer",
      targetChannelId: "9501",
      targetMessageId: "9500",
      webhook: { id: "fluxer-hook", token: "fluxer-secret" },
      status: "active",
      linkGroup: sourceRow?.linkGroup,
    });
    expect(linkFor(sql, "fluxer", "9500")).toEqual(link);

    await expect(resolveBridgeContext(threadEnv, sql, "discord", "9001")).resolves.toMatchObject({
      targetPlatform: "fluxer",
      targetChannelId: "9501",
      webhookChannelId: FLUXER_PARENT,
      threadId: "9501",
    });
  });

  it("mirrors a Fluxer forum post to Discord with tag mapping and avatar", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) {
            return json({
              id: DISCORD_PARENT,
              type: 15,
              flags: 0,
              available_tags: [{ id: "d-tag-1", name: "BUG", moderated: false }],
            });
          }
          if (url === fluxerChannel(FLUXER_PARENT)) {
            return json({
              id: FLUXER_PARENT,
              type: 15,
              flags: 0,
              available_tags: [{ id: "f-tag-1", name: "Bug", moderated: false }],
            });
          }
        }
        return undefined;
      },
      fluxerMessage: (channelId, messageId) => {
        if (channelId !== "6101" || messageId !== "6101") return undefined;
        return json({
          id: "6101",
          channel_id: "6101",
          content: "fluxer forum post",
          author: { id: "3", username: "bob", avatar: "face" },
        });
      },
      discordSend: () => json({ id: "6200", channel_id: "6201" }),
    });

    await expect(
      mirrorThreadCreate(
        "fluxer",
        {
          id: "6101",
          parent_id: FLUXER_PARENT,
          type: 11,
          name: "Fluxer Post",
          newly_created: true,
          applied_tags: ["f-tag-1"],
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    const sends = calls.filter(
      (call) =>
        call.url.startsWith("https://discord.com/api/v10/webhooks/") &&
        !call.url.includes("/messages/"),
    );
    expect(sends).toHaveLength(1);
    expect(sends[0].url).toBe(
      "https://discord.com/api/v10/webhooks/discord-hook/discord-secret?wait=true",
    );
    expect(jsonBody(sends[0].init)).toMatchObject({
      thread_name: "Fluxer Post",
      applied_tags: ["d-tag-1"],
      content: "fluxer forum post",
      username: "bob",
      allowed_mentions: { parse: [] },
      avatar_url: "https://fluxer.test/media/avatars/3/face.webp?size=160",
    });
    expect(threadFor(sql, "fluxer", "6101")).toMatchObject({
      threadId: "6101",
      peerPlatform: "discord",
      peerThreadId: "6201",
      starterMessageId: "6101",
      peerStarterMessageId: "6200",
    });
    expect(linkFor(sql, "fluxer", "6101")).toMatchObject({
      sourceChannelId: "6101",
      targetChannelId: "6201",
      targetMessageId: "6200",
      webhook: { id: "discord-hook", token: "discord-secret" },
    });
  });

  it("waits for a pending source thread mirror before resolving its context", async () => {
    const { sql } = memorySql();
    let started = false;
    let release!: (response: Response) => void;
    const pendingResponse = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let sendUrl = "";
    stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) {
            return json({
              id: DISCORD_PARENT,
              type: 15,
              flags: 0,
              available_tags: [],
            });
          }
          if (url === fluxerChannel(FLUXER_PARENT)) {
            return json({
              id: FLUXER_PARENT,
              type: 15,
              flags: 0,
              available_tags: [],
            });
          }
          if (url === discordMessage("9101", "9101")) {
            return json({
              id: "9101",
              channel_id: "9101",
              content: "wait for me",
              author: { username: "alice" },
            });
          }
        }
        if (url.startsWith("https://fluxer.test/api/webhooks/") && !url.includes("/messages/")) {
          started = true;
          sendUrl = url;
          return pendingResponse;
        }
        return undefined;
      },
    });

    const sourceThread: BridgeThreadCreate = {
      id: "9101",
      parent_id: DISCORD_PARENT,
      type: 11,
      name: "Pending Post",
      newly_created: true,
    };
    const mirror = mirrorThreadCreate("discord", sourceThread, threadEnv, sql);
    while (!started) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sendUrl).toContain("wait=true");

    const contextPromise = resolveBridgeContext(threadEnv, sql, "discord", "9101");
    release(json({ id: "9600", channel_id: "9601" }));
    await expect(mirror).resolves.toBe("relayed");
    await expect(contextPromise).resolves.toMatchObject({
      targetPlatform: "fluxer",
      targetChannelId: "9601",
      webhookChannelId: FLUXER_PARENT,
      threadId: "9601",
    });
  });

  it("suppresses target thread create events for bridge-created threads", async () => {
    const { sql } = memorySql();
    let webhookStarted = false;
    let release!: (response: Response) => void;
    const pendingResponse = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let webhookSends = 0;
    stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) {
            return json({ id: DISCORD_PARENT, type: 15, flags: 0, available_tags: [] });
          }
          if (url === fluxerChannel(FLUXER_PARENT)) {
            return json({ id: FLUXER_PARENT, type: 15, flags: 0, available_tags: [] });
          }
          if (url === discordMessage("9201", "9201")) {
            return json({
              id: "9201",
              channel_id: "9201",
              content: "self echo",
              author: { username: "alice" },
            });
          }
        }
        if (url.startsWith("https://fluxer.test/api/webhooks/") && !url.includes("/messages/")) {
          webhookSends += 1;
          webhookStarted = true;
          return pendingResponse;
        }
        return undefined;
      },
    });

    const sourceMirror = mirrorThreadCreate(
      "discord",
      {
        id: "9201",
        parent_id: DISCORD_PARENT,
        type: 11,
        name: "Echo Guard",
        newly_created: true,
      },
      threadEnv,
      sql,
    );
    while (!webhookStarted) await new Promise((resolve) => setTimeout(resolve, 0));

    const targetMirror = mirrorThreadCreate(
      "fluxer",
      {
        id: "9701",
        parent_id: FLUXER_PARENT,
        type: 11,
        name: "Echo Guard",
        newly_created: true,
      },
      threadEnv,
      sql,
    );

    release(json({ id: "9700", channel_id: "9701" }));
    await expect(sourceMirror).resolves.toBe("relayed");
    await expect(targetMirror).resolves.toBe("ignored");
    expect(webhookSends).toBe(1);
    expect(threadFor(sql, "fluxer", "9701")).toMatchObject({
      peerPlatform: "discord",
      peerThreadId: "9201",
    });

    // A late target THREAD_CREATE is skipped because the mapping already exists.
    await expect(
      mirrorThreadCreate(
        "fluxer",
        {
          id: "9701",
          parent_id: FLUXER_PARENT,
          type: 11,
          name: "Echo Guard",
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("duplicate");
  });

  it("fails cleanly when the target forum requires a tag and none map", async () => {
    const { sql } = memorySql();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let starterFetched = false;
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) {
            return json({
              id: DISCORD_PARENT,
              type: 15,
              flags: 0,
              available_tags: [{ id: "d-tag-1", name: "Bug", moderated: false }],
            });
          }
          if (url === fluxerChannel(FLUXER_PARENT)) {
            return json({
              id: FLUXER_PARENT,
              type: 15,
              flags: 16,
              available_tags: [{ id: "f-tag-1", name: "Other", moderated: false }],
            });
          }
          if (url === discordMessage("9301", "9301")) {
            starterFetched = true;
          }
        }
        return undefined;
      },
    });

    await expect(
      mirrorThreadCreate(
        "discord",
        {
          id: "9301",
          parent_id: DISCORD_PARENT,
          type: 11,
          name: "Needs Tag",
          newly_created: true,
          applied_tags: ["d-tag-1"],
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("tag-required");
    expect(starterFetched).toBe(false);
    expect(sendCalls(calls)).toHaveLength(0);
    expect(threadFor(sql, "discord", "9301")).toBeNull();
    expect(errors).toHaveBeenCalled();
  });

  it("skips private, non-new, unmapped, disabled, and incompatible thread events", async () => {
    const { sql } = memorySql();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      mirrorThreadCreate(
        "discord",
        { id: "9401", parent_id: DISCORD_PARENT, type: 12, newly_created: true },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("ignored");
    await expect(
      mirrorThreadCreate(
        "discord",
        { id: "9402", parent_id: DISCORD_PARENT, type: 11, newly_created: false },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("ignored");
    await expect(
      mirrorThreadCreate("discord", { id: "9403", type: 11, newly_created: true }, threadEnv, sql),
    ).resolves.toBe("no-parent");
    await expect(
      mirrorThreadCreate(
        "discord",
        {
          id: "9404",
          parent_id: "999999999999999999",
          type: 11,
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("unmapped");
    await expect(
      mirrorThreadCreate(
        "discord",
        { id: "9405", parent_id: DISCORD_PARENT, type: 11, newly_created: true },
        env,
        sql,
      ),
    ).resolves.toBe("disabled");

    stubBridgeFetch({
      customFetch: (url, init) => {
        if (init?.method && init.method !== "GET") return undefined;
        if (url === discordChannel(DISCORD_PARENT)) {
          return json({ id: DISCORD_PARENT, type: 15, available_tags: [] });
        }
        if (url === fluxerChannel(FLUXER_PARENT)) {
          return json({ id: FLUXER_PARENT, type: 0, available_tags: [] });
        }
        return undefined;
      },
    });
    await expect(
      mirrorThreadCreate(
        "discord",
        {
          id: "9406",
          parent_id: DISCORD_PARENT,
          type: 11,
          name: "Mixed",
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("unsupported");
    expect(errors).toHaveBeenCalled();
  });
});

describe("bridge text thread mirroring", () => {
  const textMeta = (id: string, type = 0) => json({ id, type, available_tags: [], flags: 0 });

  it("starts a Fluxer thread from the mirrored starter message", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) return textMeta(DISCORD_PARENT);
          if (url === fluxerChannel(FLUXER_PARENT)) return textMeta(FLUXER_PARENT);
        }
        if (url === `${fluxerChannel(FLUXER_PARENT)}/messages/7100/threads`) {
          return json({ id: "7150" });
        }
        return undefined;
      },
    });
    saveLink(
      sql,
      "discord",
      "7001",
      "fluxer",
      FLUXER_PARENT,
      "7100",
      { id: "fluxer-hook", token: "fluxer-secret" },
      DISCORD_PARENT,
    );
    const starterGroup = linkFor(sql, "discord", "7001")?.linkGroup;

    await expect(
      mirrorThreadCreate(
        "discord",
        {
          id: "7001",
          parent_id: DISCORD_PARENT,
          type: 11,
          name: "Text Topic",
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    const start = calls.find((call) =>
      call.url.endsWith(`/channels/${FLUXER_PARENT}/messages/7100/threads`),
    );
    expect(start?.init?.method).toBe("POST");
    expect(jsonBody(start?.init)).toEqual({
      name: "Text Topic",
      type: 11,
      auto_archive_duration: 1440,
    });
    expect(sendCalls(calls)).toHaveLength(0);
    expect(threadFor(sql, "discord", "7001")).toMatchObject({
      parentChannelId: DISCORD_PARENT,
      peerPlatform: "fluxer",
      peerThreadId: "7150",
      peerParentChannelId: FLUXER_PARENT,
      starterMessageId: "7001",
      peerStarterMessageId: "7100",
      linkGroup: starterGroup,
    });
    expect(threadFor(sql, "fluxer", "7150")).toMatchObject({
      peerPlatform: "discord",
      peerThreadId: "7001",
      starterMessageId: "7100",
      peerStarterMessageId: "7001",
      linkGroup: starterGroup,
    });
    expect(linkFor(sql, "discord", "7001")).toMatchObject({
      targetChannelId: FLUXER_PARENT,
      targetMessageId: "7100",
    });
  });

  it("reuses an existing thread when start-from-message reports THREAD_ALREADY_CREATED_FOR_MESSAGE", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) return textMeta(DISCORD_PARENT);
          if (url === fluxerChannel(FLUXER_PARENT)) return textMeta(FLUXER_PARENT);
        }
        if (url === `${fluxerChannel(FLUXER_PARENT)}/messages/7200/threads`) {
          return json(
            {
              code: "THREAD_ALREADY_CREATED_FOR_MESSAGE",
              message: "A thread has already been created for this message",
            },
            400,
          );
        }
        if (url === `${fluxerChannel(FLUXER_PARENT)}/threads`) {
          return json({ id: "unexpected" }, 500);
        }
        return undefined;
      },
    });
    saveLink(
      sql,
      "discord",
      "7011",
      "fluxer",
      FLUXER_PARENT,
      "7200",
      { id: "fluxer-hook", token: "fluxer-secret" },
      DISCORD_PARENT,
    );

    await expect(
      mirrorThreadCreate(
        "discord",
        {
          id: "7011",
          parent_id: DISCORD_PARENT,
          type: 11,
          name: "Already Started",
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    expect(calls.some((call) => call.url === `${fluxerChannel(FLUXER_PARENT)}/threads`)).toBe(
      false,
    );
    expect(threadFor(sql, "discord", "7011")).toMatchObject({
      peerThreadId: "7200",
      peerStarterMessageId: "7200",
    });
  });

  it("falls back to a standalone Fluxer thread when there is no starter link", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) return textMeta(DISCORD_PARENT);
          if (url === fluxerChannel(FLUXER_PARENT)) return textMeta(FLUXER_PARENT);
        }
        if (url === `${fluxerChannel(FLUXER_PARENT)}/threads`) {
          return json({ id: "7300" });
        }
        return undefined;
      },
    });

    await expect(
      mirrorThreadCreate(
        "discord",
        {
          id: "7021",
          parent_id: DISCORD_PARENT,
          type: 10,
          name: "Announcement",
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    const create = calls.find((call) => call.url === `${fluxerChannel(FLUXER_PARENT)}/threads`);
    expect(create?.init?.method).toBe("POST");
    expect(jsonBody(create?.init)).toEqual({
      name: "Announcement",
      type: 10,
      auto_archive_duration: 1440,
    });
    expect(threadFor(sql, "discord", "7021")).toMatchObject({
      peerThreadId: "7300",
      starterMessageId: null,
      peerStarterMessageId: null,
      linkGroup: null,
    });
    expect(linkFor(sql, "discord", "7021")).toBeNull();
  });

  it("falls back to standalone when attaching to the starter fails and starts Discord threads", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (!init?.method || init.method === "GET") {
          if (url === discordChannel(DISCORD_PARENT)) return textMeta(DISCORD_PARENT);
          if (url === fluxerChannel(FLUXER_PARENT)) return textMeta(FLUXER_PARENT);
        }
        if (url === `${fluxerChannel(FLUXER_PARENT)}/messages/7400/threads`) {
          return new Response("boom", { status: 500 });
        }
        if (url === `${fluxerChannel(FLUXER_PARENT)}/threads`) {
          return json({ id: "7410" });
        }
        if (url === `${discordChannel(DISCORD_PARENT)}/messages/7500/threads`) {
          return json({ id: "7510" });
        }
        return undefined;
      },
    });
    saveLink(sql, "discord", "7031", "fluxer", FLUXER_PARENT, "7400", null, DISCORD_PARENT);

    await expect(
      mirrorThreadCreate(
        "discord",
        {
          id: "7031",
          parent_id: DISCORD_PARENT,
          type: 11,
          name: "Fallback",
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");
    expect(threadFor(sql, "discord", "7031")).toMatchObject({
      peerThreadId: "7410",
      starterMessageId: "7031",
      peerStarterMessageId: null,
    });

    saveLink(sql, "fluxer", "7041", "discord", DISCORD_PARENT, "7500", null, FLUXER_PARENT);
    await expect(
      mirrorThreadCreate(
        "fluxer",
        {
          id: "7041",
          parent_id: FLUXER_PARENT,
          type: 11,
          name: "Discord Attach",
          newly_created: true,
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");
    const attach = calls.find(
      (call) => call.url === `${discordChannel(DISCORD_PARENT)}/messages/7500/threads`,
    );
    expect(attach?.init?.method).toBe("POST");
    expect(jsonBody(attach?.init)).toEqual({
      name: "Discord Attach",
      type: 11,
      auto_archive_duration: 1440,
    });
    expect(threadFor(sql, "fluxer", "7041")).toMatchObject({
      peerPlatform: "discord",
      peerThreadId: "7510",
      starterMessageId: "7041",
      peerStarterMessageId: "7500",
    });
  });
});

describe("bridge in-thread message relays", () => {
  function saveThreadPairFixture(sql: SqlStorage) {
    saveThreadPair(sql, {
      platform: "discord",
      threadId: "9001",
      parentChannelId: DISCORD_PARENT,
      peerPlatform: "fluxer",
      peerThreadId: "9501",
      peerParentChannelId: FLUXER_PARENT,
      starterMessageId: "9001",
      peerStarterMessageId: "9500",
    });
  }

  it("relays Discord thread messages through the parent webhook with thread_id", async () => {
    const { sql } = memorySql();
    saveThreadPairFixture(sql);
    const calls = stubBridgeFetch({
      fluxerSend: () => json({ id: "f-in-thread" }),
    });

    await expect(
      relayDiscordCreate(
        {
          id: "9010",
          channel_id: "9001",
          content: "in thread",
          author: { id: "10", username: "alice" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    const sends = sendCalls(calls);
    expect(sends).toHaveLength(1);
    expect(sends[0].url).toBe(
      "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret?wait=true&thread_id=9501",
    );
    expect(jsonBody(sends[0].init)).toMatchObject({
      content: "in thread",
      username: "alice",
      allowed_mentions: {},
      nonce: "9010",
    });
    expect(linkFor(sql, "discord", "9010")).toMatchObject({
      sourceChannelId: "9001",
      targetChannelId: "9501",
      targetMessageId: "f-in-thread",
      webhook: { id: "fluxer-hook", token: "fluxer-secret" },
      status: "active",
    });
    expect(calls.some((call) => call.url === `${fluxerChannel(FLUXER_PARENT)}/webhooks`)).toBe(
      true,
    );

    await expect(
      relayDiscordCreate(
        {
          id: "9010",
          channel_id: "9001",
          content: "duplicate",
          author: { username: "alice" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("duplicate");
    expect(sendCalls(calls)).toHaveLength(1);
  });

  it("relays Fluxer thread messages back to the Discord thread with thread_id", async () => {
    const { sql } = memorySql();
    saveThreadPairFixture(sql);
    const calls = stubBridgeFetch({
      discordSend: () => json({ id: "d-in-thread" }),
    });

    await expect(
      relayFluxerCreate(
        {
          id: "9030",
          channel_id: "9501",
          content: "back in thread",
          author: { id: "3", username: "bob" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    const sends = calls.filter(
      (call) =>
        call.url.startsWith("https://discord.com/api/v10/webhooks/") &&
        !call.url.includes("/messages/"),
    );
    expect(sends).toHaveLength(1);
    expect(sends[0].url).toBe(
      "https://discord.com/api/v10/webhooks/discord-hook/discord-secret?wait=true&thread_id=9001",
    );
    expect(linkFor(sql, "fluxer", "9030")).toMatchObject({
      sourceChannelId: "9501",
      targetChannelId: "9001",
      targetMessageId: "d-in-thread",
    });
  });

  it("resolves replies within the same target thread and rejects cross-channel replies", async () => {
    const { sql } = memorySql();
    saveThreadPairFixture(sql);
    let attempt = 0;
    const calls = stubBridgeFetch({
      fluxerSend: () => {
        attempt += 1;
        return json({ id: `f-msg-${attempt}` });
      },
    });

    await expect(
      relayDiscordCreate(
        {
          id: "9101",
          channel_id: "9001",
          content: "first",
          author: { username: "alice" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    await expect(
      relayDiscordCreate(
        {
          id: "9102",
          channel_id: "9001",
          content: "reply",
          author: { username: "alice" },
          message_reference: { message_id: "9101" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    // A parent-channel message does not resolve as a reply inside the thread.
    saveLink(
      sql,
      "discord",
      "9110",
      "fluxer",
      FLUXER_PARENT,
      "f-parent",
      { id: "fluxer-hook", token: "fluxer-secret" },
      DISCORD_PARENT,
    );
    await expect(
      relayDiscordCreate(
        {
          id: "9103",
          channel_id: "9001",
          content: "cross channel reply",
          author: { username: "alice" },
          message_reference: { message_id: "9110" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("relayed");

    const sends = sendCalls(calls);
    expect(jsonBody(sends[1].init).message_reference).toEqual({ message_id: "f-msg-1" });
    expect(sends[1].url).toContain("thread_id=9501");
    expect(jsonBody(sends[2].init).message_reference).toBeUndefined();
    expect(jsonBody(sends[2].init).content).toContain("-# Unbridged message");
  });

  it("edits thread messages through the parent webhook with thread_id", async () => {
    const { sql } = memorySql();
    saveThreadPairFixture(sql);
    saveLink(
      sql,
      "discord",
      "9201",
      "fluxer",
      "9501",
      "f-msg-1",
      { id: "fluxer-hook", token: "fluxer-secret" },
      "9001",
    );
    saveLink(
      sql,
      "fluxer",
      "9202",
      "discord",
      "9001",
      "d-msg-1",
      { id: "discord-hook", token: "discord-secret" },
      "9501",
    );
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordUpdate(
        {
          id: "9201",
          channel_id: "9001",
          content: "edited on fluxer",
          author: { username: "alice" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("edited");
    await expect(
      relayFluxerUpdate(
        {
          id: "9202",
          channel_id: "9501",
          content: "edited on discord",
          author: { username: "bob" },
        },
        threadEnv,
        sql,
      ),
    ).resolves.toBe("edited");

    const fluxerEdit = calls.find(
      (call) =>
        call.init?.method === "PATCH" && call.url.startsWith("https://fluxer.test/api/webhooks/"),
    );
    expect(fluxerEdit?.url).toBe(
      "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/f-msg-1?thread_id=9501",
    );
    expect(jsonBody(fluxerEdit?.init)).toMatchObject({
      content: "edited on fluxer",
      allowed_mentions: {},
    });

    const discordEdit = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url.startsWith("https://discord.com/api/v10/webhooks/"),
    );
    expect(discordEdit?.url).toBe(
      "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/d-msg-1?thread_id=9001",
    );
    expect(jsonBody(discordEdit?.init)).toMatchObject({
      content: "edited on discord",
      allowed_mentions: { parse: [] },
    });
  });

  it("deletes thread messages with thread_id and uses the source thread for reverse deletes", async () => {
    const { sql } = memorySql();
    saveThreadPairFixture(sql);
    saveLink(
      sql,
      "discord",
      "9301",
      "fluxer",
      "9501",
      "f-msg-2",
      { id: "fluxer-hook", token: "fluxer-secret" },
      "9001",
    );
    const calls = stubBridgeFetch();

    await expect(relayDiscordDelete({ id: "9301" }, threadEnv, sql)).resolves.toBe("deleted");
    const fluxerDelete = calls.find(
      (call) =>
        call.init?.method === "DELETE" && call.url.startsWith("https://fluxer.test/api/webhooks/"),
    );
    expect(fluxerDelete?.url).toBe(
      "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/f-msg-2?thread_id=9501",
    );
    expect(linkFor(sql, "discord", "9301")).toBeNull();

    // A legacy thread link without source_channel_id still resolves the Discord
    // source channel from the bridge_threads row.
    saveLink(
      sql,
      "discord",
      "9302",
      "fluxer",
      "9501",
      "f-msg-3",
      { id: "fluxer-hook", token: "fluxer-secret" },
      null,
    );
    const reverseCalls = stubBridgeFetch();
    await expect(relayFluxerDelete({ id: "f-msg-3" }, threadEnv, sql)).resolves.toBe("deleted");
    const reverseDelete = reverseCalls.find((call) => call.init?.method === "DELETE");
    expect(reverseDelete?.url).toBe("https://discord.com/api/v10/channels/9001/messages/9302");
    expect((reverseDelete?.init?.headers as Record<string, string>)?.authorization).toBe(
      "Bot discord-token",
    );
  });
});
