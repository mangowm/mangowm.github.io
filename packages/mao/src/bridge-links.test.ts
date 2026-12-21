import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  deleteLink,
  ensureBridge,
  finalizeLink,
  linkFor,
  linkForGroup,
  linkGroupFor,
  linksForGroup,
  relayFluxerDelete,
  releaseLink,
  reserveLink,
  saveLink,
} from "./bridge.ts";
import {
  env,
  memorySql,
  stubBridgeFetch,
  prepareBridgeTest,
  resetBridgeTest,
} from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

describe("bridge link groups", () => {
  it("indexes target message lookups", () => {
    const { sql } = memorySql();
    ensureBridge(sql);
    const indexes = sql
      .exec<{ name: string }>("PRAGMA index_list('bridge_links')")
      .toArray()
      .map((row) => row.name);
    expect(indexes).toContain("bridge_links_target_message_idx");
    const messageIndexes = sql
      .exec<{ name: string }>("PRAGMA index_list('bridge_link_messages')")
      .toArray()
      .map((row) => row.name);
    expect(messageIndexes).toContain("bridge_link_messages_group_idx");
    const threadIndexes = sql
      .exec<{ name: string }>("PRAGMA index_list('bridge_threads')")
      .toArray()
      .map((row) => row.name);
    expect(threadIndexes).toContain("bridge_threads_parent_idx");
  });

  it("stores a link group and resolves links from either platform id", () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "100", "fluxer", "200", "300", {
      id: "hook",
      token: "secret",
    });

    const source = linkFor(sql, "discord", "100");
    const target = linkFor(sql, "fluxer", "300");
    expect(source).toMatchObject({
      source: "discord",
      sourceId: "100",
      target: "fluxer",
      targetChannelId: "200",
      targetMessageId: "300",
      status: "active",
      webhook: { id: "hook", token: "secret" },
    });
    expect(source?.linkGroup).toBeTruthy();
    expect(target).toEqual(source);
    expect(linkGroupFor(sql, "discord", "100")).toBe(source?.linkGroup);
    expect(linkGroupFor(sql, "fluxer", "300")).toBe(source?.linkGroup);
    expect(linkForGroup(sql, source!.linkGroup)).toEqual(source);
    expect(linksForGroup(sql, source!.linkGroup)).toEqual([source]);
    expect(linkFor(sql, "discord", "300")).toBeNull();
  });

  it("updates reverse lookup when a saved link target changes", () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "100", "fluxer", "200", "300");
    const group = linkFor(sql, "discord", "100")!.linkGroup;

    saveLink(sql, "discord", "100", "fluxer", "200", "301");
    expect(linkFor(sql, "fluxer", "300")).toBeNull();
    expect(linkFor(sql, "fluxer", "301")).toMatchObject({
      linkGroup: group,
      sourceId: "100",
      targetMessageId: "301",
    });
  });

  it("deletes links by either platform id", () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "100", "fluxer", "200", "300");
    const group = linkFor(sql, "discord", "100")!.linkGroup;
    deleteLink(sql, "fluxer", "300");
    expect(linkFor(sql, "discord", "100")).toBeNull();
    expect(linkFor(sql, "fluxer", "300")).toBeNull();
    expect(linksForGroup(sql, group)).toEqual([]);
  });
});

describe("bridge link reservations", () => {
  it("reserves a source before send and blocks duplicate claims", () => {
    const { sql } = memorySql();
    const first = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(first.reserved).toBe(true);
    expect(first.link).toMatchObject({
      source: "discord",
      sourceId: "100",
      target: "fluxer",
      targetChannelId: "200",
      targetMessageId: "",
      status: "pending",
    });
    expect(linkFor(sql, "discord", "100")).toMatchObject({
      linkGroup: first.link.linkGroup,
      status: "pending",
    });

    const duplicate = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(duplicate.reserved).toBe(false);
    expect(duplicate.link.linkGroup).toBe(first.link.linkGroup);
  });

  it("finalizes a reservation and adds the target reverse lookup", () => {
    const { sql } = memorySql();
    const reservation = reserveLink(sql, "discord", "100", "fluxer", "200");
    const finalized = finalizeLink(sql, reservation.link.linkGroup, "999", {
      id: "hook",
      token: "secret",
    });

    expect(finalized).toMatchObject({
      linkGroup: reservation.link.linkGroup,
      targetMessageId: "999",
      status: "active",
      webhook: { id: "hook", token: "secret" },
    });
    expect(linkFor(sql, "fluxer", "999")).toEqual(finalized);
    expect(releaseLink(sql, reservation.link.linkGroup)).toBe(false);
    expect(linkFor(sql, "discord", "100")?.status).toBe("active");
  });

  it("releases pending reservations so a failed send can retry", () => {
    const { sql } = memorySql();
    const reservation = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(releaseLink(sql, reservation.link.linkGroup)).toBe(true);
    expect(releaseLink(sql, reservation.link.linkGroup)).toBe(false);
    expect(linkFor(sql, "discord", "100")).toBeNull();

    const retry = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(retry.reserved).toBe(true);
    expect(retry.link.linkGroup).not.toBe(reservation.link.linkGroup);
  });

  it("recovers stale pending reservations but not fresh ones", () => {
    const { sql } = memorySql();
    const stale = reserveLink(sql, "discord", "100", "fluxer", "200", {
      now: 1_000,
      staleMs: 500,
    });
    expect(
      reserveLink(sql, "discord", "100", "fluxer", "200", { now: 1_400, staleMs: 500 }).reserved,
    ).toBe(false);

    const recovered = reserveLink(sql, "discord", "100", "fluxer", "200", {
      now: 1_500,
      staleMs: 500,
    });
    expect(recovered.reserved).toBe(true);
    expect(linksForGroup(sql, stale.link.linkGroup)).toEqual([]);
    expect(linkFor(sql, "discord", "100")?.linkGroup).toBe(recovered.link.linkGroup);
  });
});

describe("bridge link migration", () => {
  it("initializes the schema once per SQL storage", () => {
    const { sql } = memorySql();
    const originalExec = sql.exec.bind(sql);
    let statements = 0;
    sql.exec = ((query: string, ...bindings: unknown[]) => {
      statements += 1;
      return originalExec(query, ...bindings);
    }) as SqlStorage["exec"];

    ensureBridge(sql);
    const afterFirst = statements;
    expect(afterFirst).toBeGreaterThan(0);

    ensureBridge(sql);
    expect(statements).toBe(afterFirst);
  });

  it("backfills link groups and reverse lookup for old schema rows", () => {
    const { sql, db } = memorySql();
    db.exec(
      `CREATE TABLE bridge_links (
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target TEXT NOT NULL,
        target_channel_id TEXT NOT NULL,
        target_message_id TEXT NOT NULL,
        target_webhook_id TEXT,
        target_webhook_token TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (source, source_id)
      ) WITHOUT ROWID`,
    );
    db.prepare(
      `INSERT INTO bridge_links
         (source, source_id, target, target_channel_id, target_message_id,
          target_webhook_id, target_webhook_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "discord",
      "9001",
      "fluxer",
      "223456789012345678",
      "9002",
      "legacy-hook",
      "legacy-secret",
      123,
    );

    ensureBridge(sql);
    ensureBridge(sql);

    const link = linkFor(sql, "discord", "9001");
    expect(link).toMatchObject({
      linkGroup: "discord:9001",
      source: "discord",
      sourceId: "9001",
      target: "fluxer",
      targetChannelId: "223456789012345678",
      targetMessageId: "9002",
      status: "active",
      webhook: { id: "legacy-hook", token: "legacy-secret" },
    });
    expect(linkFor(sql, "fluxer", "9002")).toEqual(link);
    expect(linksForGroup(sql, "discord:9001")).toEqual([link]);

    saveLink(sql, "discord", "9001", "fluxer", "223456789012345678", "9003");
    expect(linkFor(sql, "fluxer", "9002")).toBeNull();
    expect(linkFor(sql, "fluxer", "9003")?.linkGroup).toBe("discord:9001");
  });

  it("migrates schema version 1 to add source channels while preserving links", async () => {
    const { sql, db } = memorySql();
    db.exec(
      `CREATE TABLE bridge_links (
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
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
    db.prepare("INSERT INTO bridge_meta (key, value) VALUES ('schema_version', '1')").run();
    db.prepare(
      `INSERT INTO bridge_links
         (source, source_id, target, target_channel_id, target_message_id,
          target_webhook_id, target_webhook_token, link_group, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "discord",
      "9101",
      "fluxer",
      "223456789012345678",
      "9102",
      "legacy-hook",
      "legacy-secret",
      "legacy-group",
      "active",
      456,
    );

    ensureBridge(sql);
    ensureBridge(sql);

    const version = db
      .prepare("SELECT value FROM bridge_meta WHERE key = 'schema_version'")
      .get() as { value: string };
    expect(version.value).toBe("3");
    expect(
      db
        .prepare("PRAGMA table_info(bridge_links)")
        .all()
        .some((column) => (column as { name: string }).name === "source_channel_id"),
    ).toBe(true);

    const raw = db.prepare("SELECT * FROM bridge_links WHERE source_id = ?").get("9101") as Record<
      string,
      unknown
    >;
    expect(raw).toMatchObject({
      source: "discord",
      source_id: "9101",
      source_channel_id: null,
      target: "fluxer",
      target_channel_id: "223456789012345678",
      target_message_id: "9102",
      target_webhook_id: "legacy-hook",
      target_webhook_token: "legacy-secret",
      link_group: "legacy-group",
      status: "active",
      created_at: 456,
    });

    const link = linkFor(sql, "discord", "9101");
    expect(link).toMatchObject({
      linkGroup: "legacy-group",
      source: "discord",
      sourceId: "9101",
      sourceChannelId: null,
      target: "fluxer",
      targetChannelId: "223456789012345678",
      targetMessageId: "9102",
      webhook: { id: "legacy-hook", token: "legacy-secret" },
      status: "active",
      createdAt: 456,
    });
    expect(linkFor(sql, "fluxer", "9102")).toEqual(link);
    expect(linksForGroup(sql, "legacy-group")).toEqual([link]);

    const calls = stubBridgeFetch();
    await expect(relayFluxerDelete({ id: "9102" }, env, sql)).resolves.toBe("deleted");
    const deletion = calls.find((call) => call.init?.method === "DELETE");
    expect(deletion?.url).toBe(
      "https://discord.com/api/v10/channels/123456789012345678/messages/9101",
    );
    expect((deletion?.init?.headers as Record<string, string>)?.authorization).toBe(
      "Bot discord-token",
    );
    expect(linkFor(sql, "discord", "9101")).toBeNull();
  });
});
