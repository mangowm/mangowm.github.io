import { ensureBridge } from "./schema.ts";
import type { Link, LinkReservation, Platform, StoredWebhook } from "./types.ts";
import { isNewer, parsePlatform } from "./util.ts";

export const PENDING_LINK_TTL_MS = 5 * 60 * 1000;

type LinkRow = {
  source: string;
  source_id: string;
  source_channel_id: string | null;
  target: string;
  target_channel_id: string;
  target_message_id: string;
  target_webhook_id: string | null;
  target_webhook_token: string | null;
  link_group: string | null;
  status: string | null;
  created_at: number;
};

function rowToLink(row: LinkRow): Link | null {
  const source = parsePlatform(row.source);
  const target = parsePlatform(row.target);
  if (!source || !target) return null;

  return {
    linkGroup:
      row.link_group && row.link_group.length > 0 ? row.link_group : `${source}:${row.source_id}`,
    source,
    sourceId: row.source_id,
    sourceChannelId: row.source_channel_id || null,
    target,
    targetChannelId: row.target_channel_id,
    targetMessageId: row.target_message_id,
    webhook:
      row.target_webhook_id && row.target_webhook_token
        ? { id: row.target_webhook_id, token: row.target_webhook_token }
        : null,
    status: row.status === "pending" ? "pending" : "active",
    createdAt: row.created_at,
  };
}

function newLinkGroup(): string {
  return crypto.randomUUID();
}

function mapLinkMessage(
  sql: SqlStorage,
  platform: Platform,
  messageId: string,
  linkGroup: string,
): void {
  sql.exec(
    `INSERT INTO bridge_link_messages (platform, message_id, link_group)
     VALUES (?, ?, ?)
     ON CONFLICT(platform, message_id) DO UPDATE SET link_group = excluded.link_group`,
    platform,
    messageId,
    linkGroup,
  );
}

export function linkFor(sql: SqlStorage, platform: Platform, messageId: string): Link | null {
  ensureBridge(sql);
  const joined = sql
    .exec<LinkRow>(
      `SELECT l.*
       FROM bridge_link_messages m
       JOIN bridge_links l ON l.link_group = m.link_group
       WHERE m.platform = ? AND m.message_id = ?
       LIMIT 1`,
      platform,
      messageId,
    )
    .toArray()[0];
  if (joined) {
    const link = rowToLink(joined);
    if (link) return link;
  }

  const direct = sql
    .exec<LinkRow>(
      `SELECT * FROM bridge_links
       WHERE (source = ? AND source_id = ?)
          OR (target = ? AND target_message_id = ? AND status = 'active')
       LIMIT 1`,
      platform,
      messageId,
      platform,
      messageId,
    )
    .toArray()[0];
  return direct ? rowToLink(direct) : null;
}

export function linkGroupFor(
  sql: SqlStorage,
  platform: Platform,
  messageId: string,
): string | null {
  ensureBridge(sql);
  const row = sql
    .exec<{ link_group: string }>(
      "SELECT link_group FROM bridge_link_messages WHERE platform = ? AND message_id = ?",
      platform,
      messageId,
    )
    .toArray()[0];
  if (row?.link_group) return row.link_group;
  return linkFor(sql, platform, messageId)?.linkGroup ?? null;
}

export function linksForGroup(sql: SqlStorage, linkGroup: string): Link[] {
  ensureBridge(sql);
  return sql
    .exec<LinkRow>(
      `SELECT * FROM bridge_links
       WHERE link_group = ?
       ORDER BY created_at, source, source_id`,
      linkGroup,
    )
    .toArray()
    .map(rowToLink)
    .filter((link): link is Link => link !== null);
}

export function linkForGroup(sql: SqlStorage, linkGroup: string): Link | null {
  return linksForGroup(sql, linkGroup)[0] ?? null;
}

export function reserveLink(
  sql: SqlStorage,
  source: Platform,
  sourceId: string,
  target: Platform,
  targetChannelId: string,
  options: { now?: number; staleMs?: number; sourceChannelId?: string | null } = {},
): LinkReservation {
  ensureBridge(sql);
  const now = options.now ?? Date.now();
  const staleMs = options.staleMs ?? PENDING_LINK_TTL_MS;
  const existing = linkFor(sql, source, sourceId);

  if (existing) {
    const stale = existing.status === "pending" && now - existing.createdAt >= staleMs;
    if (!stale) return { reserved: false, link: existing };
    deleteLinkGroup(sql, existing.linkGroup);
  }

  const sourceChannelId = options.sourceChannelId ?? null;
  const linkGroup = newLinkGroup();
  sql.exec(
    `INSERT INTO bridge_links
       (source, source_id, source_channel_id, target, target_channel_id, target_message_id,
        target_webhook_id, target_webhook_token, link_group, status, created_at)
     VALUES (?, ?, ?, ?, ?, '', NULL, NULL, ?, 'pending', ?)`,
    source,
    sourceId,
    sourceChannelId,
    target,
    targetChannelId,
    linkGroup,
    now,
  );
  mapLinkMessage(sql, source, sourceId, linkGroup);

  return {
    reserved: true,
    link: {
      linkGroup,
      source,
      sourceId,
      sourceChannelId,
      target,
      targetChannelId,
      targetMessageId: "",
      webhook: null,
      status: "pending",
      createdAt: now,
    },
  };
}

export const claimLink = reserveLink;

export function finalizeLink(
  sql: SqlStorage,
  linkGroup: string,
  targetMessageId: string,
  webhook: StoredWebhook | null = null,
): Link | null {
  ensureBridge(sql);
  const link = linkForGroup(sql, linkGroup);
  if (!link) return null;

  sql.exec(
    `UPDATE bridge_links
     SET target_message_id = ?, target_webhook_id = ?, target_webhook_token = ?,
         status = 'active'
     WHERE link_group = ?`,
    targetMessageId,
    webhook?.id ?? null,
    webhook?.token ?? null,
    linkGroup,
  );
  sql.exec(
    `DELETE FROM bridge_link_messages
     WHERE link_group = ? AND NOT (platform = ? AND message_id = ?)`,
    linkGroup,
    link.source,
    link.sourceId,
  );
  if (targetMessageId) mapLinkMessage(sql, link.target, targetMessageId, linkGroup);

  return { ...link, targetMessageId, webhook, status: "active" };
}

export function releaseLink(sql: SqlStorage, linkGroup: string): boolean {
  ensureBridge(sql);
  const row = sql
    .exec<{ status: string }>(
      "SELECT status FROM bridge_links WHERE link_group = ? LIMIT 1",
      linkGroup,
    )
    .toArray()[0];
  if (!row || row.status !== "pending") return false;
  deleteLinkGroup(sql, linkGroup);
  return true;
}

export function saveLink(
  sql: SqlStorage,
  source: Platform,
  sourceId: string,
  target: Platform,
  targetChannelId: string,
  targetMessageId: string,
  webhook: StoredWebhook | null = null,
  sourceChannelId: string | null = null,
): void {
  ensureBridge(sql);
  const existing = sql
    .exec<{ link_group: string | null }>(
      "SELECT link_group FROM bridge_links WHERE source = ? AND source_id = ?",
      source,
      sourceId,
    )
    .toArray()[0];
  const linkGroup =
    existing?.link_group && existing.link_group.length > 0 ? existing.link_group : newLinkGroup();

  sql.exec(
    `INSERT INTO bridge_links
       (source, source_id, source_channel_id, target, target_channel_id, target_message_id,
        target_webhook_id, target_webhook_token, link_group, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
     ON CONFLICT(source, source_id) DO UPDATE SET
       source_channel_id = COALESCE(excluded.source_channel_id, bridge_links.source_channel_id),
       target = excluded.target,
       target_channel_id = excluded.target_channel_id,
       target_message_id = excluded.target_message_id,
       target_webhook_id = excluded.target_webhook_id,
       target_webhook_token = excluded.target_webhook_token,
       link_group = excluded.link_group,
       status = 'active',
       created_at = excluded.created_at`,
    source,
    sourceId,
    sourceChannelId,
    target,
    targetChannelId,
    targetMessageId,
    webhook?.id ?? null,
    webhook?.token ?? null,
    linkGroup,
    Date.now(),
  );
  sql.exec("DELETE FROM bridge_link_messages WHERE link_group = ?", linkGroup);
  mapLinkMessage(sql, source, sourceId, linkGroup);
  if (targetMessageId) mapLinkMessage(sql, target, targetMessageId, linkGroup);
}

export function deleteLinkGroup(sql: SqlStorage, linkGroup: string): void {
  ensureBridge(sql);
  sql.exec("DELETE FROM bridge_link_messages WHERE link_group = ?", linkGroup);
  sql.exec("DELETE FROM bridge_links WHERE link_group = ?", linkGroup);
}

export function deleteLink(sql: SqlStorage, source: Platform, sourceId: string): void {
  ensureBridge(sql);
  const link = linkFor(sql, source, sourceId);
  if (link) {
    deleteLinkGroup(sql, link.linkGroup);
    return;
  }

  const row = sql
    .exec<{ link_group: string | null }>(
      "SELECT link_group FROM bridge_links WHERE source = ? AND source_id = ?",
      source,
      sourceId,
    )
    .toArray()[0];
  if (row?.link_group) {
    deleteLinkGroup(sql, row.link_group);
  } else if (row) {
    sql.exec("DELETE FROM bridge_links WHERE source = ? AND source_id = ?", source, sourceId);
  }
}

export function cursorFor(sql: SqlStorage, platform: Platform, channelId: string): string | null {
  ensureBridge(sql);
  const row = sql
    .exec<{ message_id: string }>(
      "SELECT message_id FROM bridge_cursors WHERE platform = ? AND channel_id = ?",
      platform,
      channelId,
    )
    .toArray()[0];

  return row?.message_id ?? null;
}

export function recordCursor(
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
  messageId: string,
): void {
  ensureBridge(sql);

  const current = cursorFor(sql, platform, channelId);
  if (current && !isNewer(messageId, current)) return;

  sql.exec(
    `INSERT INTO bridge_cursors (platform, channel_id, message_id) VALUES (?, ?, ?)
     ON CONFLICT(platform, channel_id) DO UPDATE SET message_id = excluded.message_id`,
    platform,
    channelId,
    messageId,
  );
}
