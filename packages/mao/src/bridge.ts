import {
  createWebhook as createDiscordWebhook,
  deleteMessage as deleteDiscordMessage,
  deleteWebhookMessage as deleteDiscordWebhookMessage,
  editWebhookMessage as editDiscordWebhookMessage,
  executeWebhook as executeDiscordWebhook,
  listMessages as listDiscordMessages,
  type DiscordWebhook,
} from "./discord.ts";
import {
  createWebhook as createFluxerWebhook,
  DEFAULT_FLUXER_MEDIA_URL,
  deleteMessage as deleteFluxerMessage,
  deleteWebhookMessage as deleteFluxerWebhookMessage,
  editWebhookMessage as editFluxerWebhookMessage,
  executeWebhook as executeFluxerWebhook,
  fluxerMediaBase,
  getMessage as getFluxerMessage,
  listMessages as listFluxerMessages,
  type FluxerMessage,
  type FluxerWebhook,
} from "./fluxer.ts";

declare global {
  interface Env {
    FLUXER_BOT_TOKEN?: string;
    FLUXER_API_URL?: string;
    FLUXER_GATEWAY_URL?: string;
    FLUXER_MEDIA_URL?: string;
  }
}

export type Platform = "discord" | "fluxer";

export type BridgeChannel = {
  discord: string;
  fluxer: string;
  discordWebhook?: string;
  fluxerWebhook?: string;
};

export type BridgeEnv = {
  DISCORD_BOT_TOKEN: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
  BRIDGE_CHANNELS?: string;
};

export type DiscordAuthor = {
  id?: string;
  username?: string | null;
  global_name?: string | null;
  discriminator?: string | null;
  avatar?: string | null;
  bot?: boolean;
};

export type BridgeMentionUser = {
  id?: string | null;
  username?: string | null;
  global_name?: string | null;
};

export type BridgeMentionRole =
  | string
  | {
      id?: string | null;
      name?: string | null;
    };

export type BridgeMentionChannel = {
  id?: string | null;
  name?: string | null;
  type?: number | null;
};

export type BridgeMentionMetadata = {
  mentions?: readonly BridgeMentionUser[] | null;
  mention_roles?: readonly BridgeMentionRole[] | null;
  mention_channels?: readonly BridgeMentionChannel[] | null;
};

export type DiscordBridgeMessage = {
  id: string;
  channel_id?: string | null;
  guild_id?: string | null;
  type?: number | null;
  webhook_id?: string | null;
  content?: string | null;
  author?: DiscordAuthor | null;
  member?: { nick?: string | null; avatar?: string | null } | null;
  attachments?: BridgeAttachment[] | null;
  message_reference?: { message_id?: string | null } | null;
  mentions?: BridgeMentionUser[] | null;
  mention_roles?: BridgeMentionRole[] | null;
  mention_channels?: BridgeMentionChannel[] | null;
  mention_everyone?: boolean | null;
};

export type BridgeAttachment = {
  url?: string | null;
  filename?: string | null;
  content_type?: string | null;
  size?: number | null;
  description?: string | null;
  title?: string | null;
  flags?: number | null;
  spoiler?: boolean;
};

type BridgeFile = {
  data: Uint8Array;
  filename: string;
  type: string;
  description?: string;
  spoiler?: boolean;
};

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

export type LinkStatus = "pending" | "active";

export type Link = {
  linkGroup: string;
  source: Platform;
  sourceId: string;
  sourceChannelId: string | null;
  target: Platform;
  targetChannelId: string;
  targetMessageId: string;
  webhook: StoredWebhook | null;
  status: LinkStatus;
  createdAt: number;
};

export type BridgeCatchUpOptions = {
  now?: number;
  maxPages?: number;
  force?: boolean;
};

export type BridgeCatchUpResult = {
  relayed: number;
  pending: boolean;
  nextAttemptAt: number | null;
  retryAfterMs: number | null;
};

export type PendingBridgeCatchUp = {
  platform: Platform;
  channelId: string;
  nextAttemptAt: number;
  attempts: number;
};

type CatchUpStateRow = {
  next_attempt_at: number;
  attempts: number;
};

type StoredWebhook = {
  id: string;
  token: string;
};

// Maximum attachments relayed per source message.
export const MAX_FILES = 10;

// Per-target upload limits. These match what each platform accepts for a
// single attachment: Fluxer allows 20 MiB, Discord allows 25 MiB.
export const FLUXER_MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const DISCORD_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

// Defensive total budget for bytes buffered in memory for one relay. Without a
// total budget ten 25 MiB attachments would allocate 250 MiB in a Worker
// isolate, so anything past this cap is skipped and reported in the omission
// note.
export const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024;

// Discord attachment metadata requires SPOILER_ filename prefixes (and incoming
// attachments can mark spoilers via `spoiler`, flags bit 8, or the filename
// prefix). Fluxer carries the same bit in attachment flags.
const SPOILER_ATTACHMENT_FLAG = 8;
const SPOILER_FILENAME_PREFIX = "SPOILER_";

// Longest description relayed in attachment metadata. Discord requires at most
// 1024 characters; clipping to that keeps metadata valid on either side.
const MAX_ATTACHMENT_DESCRIPTION = 1024;

const MAX_PAGES = 10;
const PAGE_LIMIT = 100;
const CATCHUP_SUCCESS = new Set(["relayed", "duplicate", "ignored", "empty"]);
export const CATCHUP_CONTINUATION_DELAY_MS = 1_000;
export const CATCHUP_RETRY_BASE_MS = 1_000;
const CATCHUP_RETRY_MAX_MS = 60_000;
const DISCORD_LIMIT = 2_000;
const FLUXER_LIMIT = 4_000;
const CHANNEL_ID = /^\d{5,22}$/;
const BRIDGE_SCHEMA_VERSION = 2;
export const PENDING_LINK_TTL_MS = 5 * 60 * 1000;
const UNBRIDGED_REPLY_LINE = "-# Unbridged message";

const bridgeLocks = new Map<string, Promise<void>>();

async function withBridgeLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = bridgeLocks.get(key);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous ? previous.then(() => current) : current;
  bridgeLocks.set(key, tail);

  if (previous) await previous;
  try {
    return await work();
  } finally {
    release();
    if (bridgeLocks.get(key) === tail) {
      bridgeLocks.delete(key);
    }
  }
}

function channelLockKey(platform: Platform, channelId: string): string {
  return `channel:${platform}:${channelId}`;
}

function webhookLockKey(platform: Platform, channelId: string): string {
  return `webhook:${platform}:${channelId}`;
}

function linkGroupLockKey(linkGroup: string): string {
  return `group:${linkGroup}`;
}

export function ensureBridge(sql: SqlStorage): void {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_links (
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
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_webhooks (
      platform TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      webhook_id TEXT NOT NULL,
      token TEXT NOT NULL,
      PRIMARY KEY (platform, channel_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_cursors (
      platform TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      PRIMARY KEY (platform, channel_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_link_messages (
      platform TEXT NOT NULL,
      message_id TEXT NOT NULL,
      link_group TEXT NOT NULL,
      PRIMARY KEY (platform, message_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_catchup_state (
      platform TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      next_attempt_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL,
      PRIMARY KEY (platform, channel_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_meta (
      key TEXT NOT NULL PRIMARY KEY,
      value TEXT NOT NULL
    ) WITHOUT ROWID`,
  );

  const version = sql
    .exec<{ value: string }>("SELECT value FROM bridge_meta WHERE key = 'schema_version'")
    .toArray()[0];
  if (Number(version?.value ?? 0) >= BRIDGE_SCHEMA_VERSION) return;

  const columns = new Set(
    sql
      .exec<{ name: string }>("PRAGMA table_info(bridge_links)")
      .toArray()
      .map((row) => row.name),
  );
  if (!columns.has("link_group")) {
    sql.exec("ALTER TABLE bridge_links ADD COLUMN link_group TEXT");
  }
  if (!columns.has("status")) {
    sql.exec("ALTER TABLE bridge_links ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }
  if (!columns.has("source_channel_id")) {
    sql.exec("ALTER TABLE bridge_links ADD COLUMN source_channel_id TEXT");
  }

  sql.exec(
    `UPDATE bridge_links
     SET link_group = source || ':' || source_id
     WHERE link_group IS NULL OR link_group = ''`,
  );
  sql.exec(
    `UPDATE bridge_links
     SET status = 'active'
     WHERE status IS NULL OR status NOT IN ('active', 'pending')`,
  );
  sql.exec("CREATE INDEX IF NOT EXISTS bridge_links_group_idx ON bridge_links(link_group)");
  sql.exec(
    `INSERT OR IGNORE INTO bridge_link_messages (platform, message_id, link_group)
     SELECT source, source_id, link_group FROM bridge_links
     WHERE link_group IS NOT NULL AND link_group <> ''`,
  );
  sql.exec(
    `INSERT OR IGNORE INTO bridge_link_messages (platform, message_id, link_group)
     SELECT target, target_message_id, link_group FROM bridge_links
     WHERE link_group IS NOT NULL AND link_group <> ''
       AND status = 'active' AND target_message_id <> ''`,
  );
  sql.exec(
    `INSERT INTO bridge_meta (key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    String(BRIDGE_SCHEMA_VERSION),
  );
}

export function bridgeChannels(env: BridgeEnv): BridgeChannel[] {
  if (!env.BRIDGE_CHANNELS) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(env.BRIDGE_CHANNELS) as unknown;
  } catch {
    console.error("bridge: BRIDGE_CHANNELS is not valid JSON");
    return [];
  }

  if (!Array.isArray(parsed)) {
    console.error("bridge: BRIDGE_CHANNELS must be an array");
    return [];
  }

  const channels: BridgeChannel[] = [];
  const discordToFluxer = new Map<string, string>();
  const fluxerToDiscord = new Map<string, string>();

  for (const entry of parsed) {
    if (!isRecord(entry)) continue;
    const { discord, fluxer, discordWebhook, fluxerWebhook } = entry;
    if (typeof discord !== "string" || typeof fluxer !== "string") continue;
    if (!CHANNEL_ID.test(discord) || !CHANNEL_ID.test(fluxer)) continue;

    const mappedFluxer = discordToFluxer.get(discord);
    const mappedDiscord = fluxerToDiscord.get(fluxer);
    if (mappedFluxer === fluxer && mappedDiscord === discord) continue;

    if (mappedFluxer !== undefined && mappedFluxer !== fluxer) {
      console.error(
        `bridge: BRIDGE_CHANNELS conflict: discord channel ${discord} is already mapped to fluxer channel ${mappedFluxer}; skipping conflicting mapping to fluxer channel ${fluxer}`,
      );
      continue;
    }

    if (mappedDiscord !== undefined && mappedDiscord !== discord) {
      console.error(
        `bridge: BRIDGE_CHANNELS conflict: fluxer channel ${fluxer} is already mapped to discord channel ${mappedDiscord}; skipping conflicting mapping from discord channel ${discord}`,
      );
      continue;
    }

    discordToFluxer.set(discord, fluxer);
    fluxerToDiscord.set(fluxer, discord);

    channels.push({
      discord,
      fluxer,
      ...(typeof discordWebhook === "string" ? { discordWebhook } : {}),
      ...(typeof fluxerWebhook === "string" ? { fluxerWebhook } : {}),
    });
  }

  return channels;
}

export function bridgeEnabled(env: BridgeEnv): boolean {
  return Boolean(env.FLUXER_BOT_TOKEN) && bridgeChannels(env).length > 0;
}

export function bridgeChannel(
  env: BridgeEnv,
  platform: Platform,
  channelId: string,
): BridgeChannel | null {
  return (
    bridgeChannels(env).find((channel) =>
      platform === "discord" ? channel.discord === channelId : channel.fluxer === channelId,
    ) ?? null
  );
}

export async function relayDiscordCreate(
  message: DiscordBridgeMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  if (!message.channel_id) return "no-channel";
  const channelId = message.channel_id;

  const mapping = bridgeChannel(env, "discord", channelId);
  if (!mapping) return "unmapped";

  if (!isBridgeableDiscord(message)) {
    recordCursor(sql, "discord", channelId, message.id);
    return "ignored";
  }

  return withBridgeLock(channelLockKey("fluxer", mapping.fluxer), async () => {
    const reservation = reserveLink(sql, "discord", message.id, "fluxer", mapping.fluxer, {
      sourceChannelId: channelId,
    });
    if (!reservation.reserved) {
      recordCursor(sql, "discord", channelId, message.id);
      return "duplicate";
    }

    const linkGroup = reservation.link.linkGroup;
    try {
      const content = formatBridgeMentions(message.content ?? "", message);
      const { files, skipped } = await downloadFiles(message.attachments, "fluxer");
      if (!content.trim() && files.length === 0) {
        if (skipped === 0) {
          recordCursor(sql, "discord", channelId, message.id);
          return "empty";
        }
      }

      const webhook = await fluxerWebhook(env, sql, mapping);
      if (!webhook) return "no-webhook";

      const payload: Record<string, unknown> = {
        allowed_mentions: {},
        nonce: message.id,
        username: discordName(message),
      };

      const replyId = message.message_reference?.message_id;
      const replyTarget = replyId ? resolveFluxerReplyTarget(sql, replyId, mapping) : null;
      const contentFor = (fallback: boolean): string =>
        composeMessageContent({
          limit: FLUXER_LIMIT,
          content,
          header: fallback ? UNBRIDGED_REPLY_LINE : "",
          skipped,
        });

      const clipped = contentFor(Boolean(replyId && !replyTarget));
      if (clipped) payload.content = clipped;
      if (files.length > 0) {
        payload.attachments = files.map((file, id) => ({
          id,
          filename: file.filename,
          content_type: file.type,
          size: file.data.byteLength,
          ...(file.description ? { description: file.description } : {}),
          ...(file.spoiler ? { flags: SPOILER_ATTACHMENT_FLAG } : {}),
        }));
      }

      const avatar = discordAvatar(message);
      if (avatar) payload.avatar_url = avatar;

      if (replyTarget) payload.message_reference = { message_id: replyTarget.messageId };

      let sent = await executeRelay("fluxer", env, sql, mapping.fluxer, webhook, payload, files);
      if (
        !sent.response.ok &&
        payload.message_reference &&
        (await isMissingReferenceResponse(sent.response))
      ) {
        delete payload.message_reference;
        const retryContent = contentFor(true);
        if (retryContent) payload.content = retryContent;
        else delete payload.content;
        sent = await executeRelay("fluxer", env, sql, mapping.fluxer, sent.webhook, payload, files);
      }
      if (!sent.response.ok) throw new Error(`fluxer webhook ${sent.response.status}`);

      const created = (await sent.response.json()) as FluxerMessage;
      if (!finalizeLink(sql, linkGroup, created.id, sent.webhook)) {
        throw new Error("bridge link reservation expired");
      }
    } finally {
      releaseLink(sql, linkGroup);
    }

    recordCursor(sql, "discord", channelId, message.id);
    return "relayed";
  });
}

export async function relayFluxerCreate(
  message: FluxerMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  if (!message.channel_id) return "no-channel";
  const channelId = message.channel_id;

  const mapping = bridgeChannel(env, "fluxer", channelId);
  if (!mapping) return "unmapped";

  if (!isBridgeableFluxer(message)) {
    recordCursor(sql, "fluxer", channelId, message.id);
    return "ignored";
  }

  return withBridgeLock(channelLockKey("discord", mapping.discord), async () => {
    const reservation = reserveLink(sql, "fluxer", message.id, "discord", mapping.discord, {
      sourceChannelId: channelId,
    });
    if (!reservation.reserved) {
      recordCursor(sql, "fluxer", channelId, message.id);
      return "duplicate";
    }

    const linkGroup = reservation.link.linkGroup;
    try {
      const content = formatBridgeMentions(message.content ?? "", message);
      const { files, skipped } = await downloadFiles(message.attachments, "discord");
      if (!content.trim() && files.length === 0) {
        if (skipped === 0) {
          recordCursor(sql, "fluxer", channelId, message.id);
          return "empty";
        }
      }

      const webhook = await discordWebhook(env, sql, mapping);
      if (!webhook) return "no-webhook";

      const payload: Record<string, unknown> = {
        allowed_mentions: { parse: [] },
        username: fluxerName(message),
      };

      const replyId = message.message_reference?.message_id;
      const replyHeader = replyId
        ? await fluxerReplyHeader(message, replyId, env, sql, mapping)
        : "";
      const clipped = composeMessageContent({
        limit: DISCORD_LIMIT,
        content,
        header: replyHeader,
        skipped,
      });
      if (clipped) payload.content = clipped;
      if (files.length > 0) {
        payload.attachments = files.map((file, id) => ({
          id,
          filename: file.filename,
          ...(file.description ? { description: file.description } : {}),
        }));
      }

      const avatar = message.author?.id
        ? fluxerAvatar(message, env, await fluxerMediaBase(env))
        : null;
      if (avatar) payload.avatar_url = avatar;

      const sent = await executeRelay(
        "discord",
        env,
        sql,
        mapping.discord,
        webhook,
        payload,
        files,
      );
      if (!sent.response.ok) throw new Error(`discord webhook ${sent.response.status}`);

      const created = (await sent.response.json()) as { id: string };
      if (!finalizeLink(sql, linkGroup, created.id, sent.webhook)) {
        throw new Error("bridge link reservation expired");
      }
    } finally {
      releaseLink(sql, linkGroup);
    }

    recordCursor(sql, "fluxer", channelId, message.id);
    return "relayed";
  });
}

export async function relayDiscordUpdate(
  message: DiscordBridgeMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env) || !isBridgeableDiscord(message)) return "ignored";

  const initial = linkFor(sql, "discord", message.id);
  if (!initial || initial.status !== "active" || initial.target !== "fluxer") return "unmapped";

  return withBridgeLock(channelLockKey("fluxer", initial.targetChannelId), async () => {
    const link = linkFor(sql, "discord", message.id);
    if (!link || link.status !== "active" || link.target !== "fluxer") return "unmapped";

    const webhook = link.webhook ?? (await fluxerWebhookForChannel(env, sql, link.targetChannelId));
    if (!webhook) return "no-webhook";

    const content = formatBridgeMentions(message.content ?? "", message);
    let skipped = 0;
    if (message.attachments !== undefined && message.attachments !== null) {
      // Fluxer's documented webhook edit schema accepts only content, embeds,
      // flags and allowed_mentions; it cannot update attachments. Preserve the
      // target's existing attachments and only reflect download omissions.
      ({ skipped } = await downloadFiles(message.attachments, "fluxer"));
    }
    const clipped = composeMessageContent({ limit: FLUXER_LIMIT, content, skipped });

    const response = await editFluxerWebhookMessage(env, webhook, link.targetMessageId, {
      content: clipped,
      allowed_mentions: {},
    });
    if (response.status === 404) {
      deleteLink(sql, "discord", message.id);
      return "missing";
    }
    if (!response.ok) throw new Error(`fluxer edit ${response.status}`);
    return "edited";
  });
}

export async function relayFluxerUpdate(
  message: FluxerMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env) || !isBridgeableFluxer(message)) return "ignored";

  const initial = linkFor(sql, "fluxer", message.id);
  if (!initial || initial.status !== "active" || initial.target !== "discord") return "unmapped";

  return withBridgeLock(channelLockKey("discord", initial.targetChannelId), async () => {
    const link = linkFor(sql, "fluxer", message.id);
    if (!link || link.status !== "active" || link.target !== "discord") return "unmapped";

    const webhook =
      link.webhook ?? (await discordWebhookForChannel(env, sql, link.targetChannelId));
    if (!webhook) return "no-webhook";

    const mapping = bridgeChannel(env, "fluxer", message.channel_id ?? "") ??
      bridgeChannels(env).find((channel) => channel.discord === link.targetChannelId) ?? {
        discord: link.targetChannelId,
        fluxer: message.channel_id ?? "",
      };

    const content = formatBridgeMentions(message.content ?? "", message);
    let files: BridgeFile[] = [];
    let skipped = 0;
    if (message.attachments !== undefined && message.attachments !== null) {
      ({ files, skipped } = await downloadFiles(message.attachments, "discord"));
    }

    const replyId = message.message_reference?.message_id;
    const replyHeader = replyId ? await fluxerReplyHeader(message, replyId, env, sql, mapping) : "";
    const clipped = composeMessageContent({
      limit: DISCORD_LIMIT,
      content,
      header: replyHeader,
      skipped,
    });

    const payload: Record<string, unknown> = {
      content: clipped,
      allowed_mentions: { parse: [] },
    };
    if (message.attachments !== undefined && message.attachments !== null) {
      payload.attachments = files.map((file, id) => ({
        id,
        filename: file.filename,
        ...(file.description ? { description: file.description } : {}),
      }));
    }

    const response = await editDiscordWebhookMessage(
      env,
      webhook,
      link.targetMessageId,
      payload,
      files,
    );
    if (response.status === 404) {
      deleteLink(sql, "fluxer", message.id);
      return "missing";
    }
    if (!response.ok) throw new Error(`discord edit ${response.status}`);
    return "edited";
  });
}

export async function relayDiscordDelete(
  message: { id: string },
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  return relayDelete("discord", message.id, env, sql);
}

export async function relayFluxerDelete(
  message: { id: string },
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  return relayDelete("fluxer", message.id, env, sql);
}

type DeleteTarget =
  | {
      kind: "webhook";
      platform: Platform;
      channelId: string;
      webhook: StoredWebhook;
      messageId: string;
    }
  | { kind: "channel"; platform: Platform; channelId: string; messageId: string };

async function relayDelete(
  platform: Platform,
  messageId: string,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  const initial = linkFor(sql, platform, messageId);
  if (!initial || initial.status !== "active") return "unmapped";

  return withBridgeLock(linkGroupLockKey(initial.linkGroup), async () => {
    const link = linkFor(sql, platform, messageId);
    if (!link || link.status !== "active") return "unmapped";

    const deletions: DeleteTarget[] = [];
    for (const item of linksForGroup(sql, link.linkGroup)) {
      if (item.status !== "active") continue;

      if (item.source === platform && item.sourceId === messageId) {
        if (!item.targetMessageId) continue;
        if (item.webhook) {
          deletions.push({
            kind: "webhook",
            platform: item.target,
            channelId: item.targetChannelId,
            webhook: item.webhook,
            messageId: item.targetMessageId,
          });
        } else {
          deletions.push({
            kind: "channel",
            platform: item.target,
            channelId: item.targetChannelId,
            messageId: item.targetMessageId,
          });
        }
      } else if (item.target === platform && item.targetMessageId === messageId) {
        const channelId = sourceChannelIdFor(env, item);
        if (!channelId) {
          throw new Error(`bridge source channel missing for ${item.source}:${item.sourceId}`);
        }
        deletions.push({
          kind: "channel",
          platform: item.source,
          channelId,
          messageId: item.sourceId,
        });
      }
    }

    if (deletions.length === 0) return "unmapped";

    for (const deletion of deletions) {
      await withBridgeLock(channelLockKey(deletion.platform, deletion.channelId), async () => {
        const response =
          deletion.kind === "webhook"
            ? await deleteWebhookMessage(
                deletion.platform,
                env,
                deletion.webhook,
                deletion.messageId,
              )
            : await deleteChannelMessage(
                deletion.platform,
                env,
                deletion.channelId,
                deletion.messageId,
              );
        if (!response.ok && response.status !== 404) {
          throw new Error(`${deletion.platform} delete ${response.status}`);
        }
      });
    }

    deleteLinkGroup(sql, link.linkGroup);
    return "deleted";
  });
}

function sourceChannelIdFor(env: BridgeEnv, link: Link): string | null {
  if (link.sourceChannelId) return link.sourceChannelId;
  const mapping = bridgeChannel(env, link.target, link.targetChannelId);
  if (!mapping) return null;
  return link.source === "discord" ? mapping.discord : mapping.fluxer;
}

function deleteWebhookMessage(
  platform: Platform,
  env: BridgeEnv,
  webhook: StoredWebhook,
  messageId: string,
): Promise<Response> {
  return platform === "discord"
    ? deleteDiscordWebhookMessage(env, webhook, messageId)
    : deleteFluxerWebhookMessage(env, webhook, messageId);
}

function deleteChannelMessage(
  platform: Platform,
  env: BridgeEnv,
  channelId: string,
  messageId: string,
): Promise<Response> {
  return platform === "discord"
    ? deleteDiscordMessage(env, channelId, messageId)
    : deleteFluxerMessage(env, channelId, messageId);
}

export async function catchUpBridge(
  platform: Platform,
  env: BridgeEnv,
  sql: SqlStorage,
  options: BridgeCatchUpOptions = {},
): Promise<number> {
  return (await catchUpBridgeDetailed(platform, env, sql, options)).relayed;
}

export function pendingBridgeCatchUp(platform: Platform, sql: SqlStorage): PendingBridgeCatchUp[] {
  ensureBridge(sql);
  return sql
    .exec<{
      platform: string;
      channel_id: string;
      next_attempt_at: number;
      attempts: number;
    }>(
      `SELECT platform, channel_id, next_attempt_at, attempts
       FROM bridge_catchup_state
       WHERE platform = ?
       ORDER BY next_attempt_at ASC, channel_id ASC`,
      platform,
    )
    .toArray()
    .map((row) => ({
      platform,
      channelId: row.channel_id,
      nextAttemptAt: row.next_attempt_at,
      attempts: row.attempts,
    }));
}

function catchUpStateFor(
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
): CatchUpStateRow | null {
  const row = sql
    .exec<CatchUpStateRow>(
      `SELECT next_attempt_at, attempts
       FROM bridge_catchup_state
       WHERE platform = ? AND channel_id = ?`,
      platform,
      channelId,
    )
    .toArray()[0];
  return row ?? null;
}

function saveCatchUpFailure(
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
  now: number,
  attemptsBefore: number,
  retryAfterMs: number | null,
): number {
  const attempts = attemptsBefore + 1;
  const delay =
    retryAfterMs !== null && retryAfterMs >= 0
      ? Math.round(retryAfterMs)
      : Math.min(CATCHUP_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1), CATCHUP_RETRY_MAX_MS);
  const nextAttemptAt = now + Math.max(0, delay);

  sql.exec(
    `INSERT INTO bridge_catchup_state (platform, channel_id, next_attempt_at, attempts)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(platform, channel_id) DO UPDATE SET
       next_attempt_at = excluded.next_attempt_at,
       attempts = excluded.attempts`,
    platform,
    channelId,
    nextAttemptAt,
    attempts,
  );

  return nextAttemptAt;
}

function saveCatchUpContinuation(
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
  nextAttemptAt: number,
): number {
  sql.exec(
    `INSERT INTO bridge_catchup_state (platform, channel_id, next_attempt_at, attempts)
     VALUES (?, ?, ?, 0)
     ON CONFLICT(platform, channel_id) DO UPDATE SET
       next_attempt_at = excluded.next_attempt_at,
       attempts = 0`,
    platform,
    channelId,
    nextAttemptAt,
  );

  return nextAttemptAt;
}

function clearCatchUpState(sql: SqlStorage, platform: Platform, channelId: string): void {
  sql.exec(
    "DELETE FROM bridge_catchup_state WHERE platform = ? AND channel_id = ?",
    platform,
    channelId,
  );
}

function pageRetryAfter(error: unknown): number | null {
  return error instanceof BridgePageError ? error.retryAfterMs : null;
}

export async function catchUpBridgeDetailed(
  platform: Platform,
  env: BridgeEnv,
  sql: SqlStorage,
  options: BridgeCatchUpOptions = {},
): Promise<BridgeCatchUpResult> {
  if (!bridgeEnabled(env)) {
    return { relayed: 0, pending: false, nextAttemptAt: null, retryAfterMs: null };
  }

  ensureBridge(sql);

  const now = options.now ?? Date.now();
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? MAX_PAGES));
  const force = options.force ?? false;
  let relayed = 0;
  let pending = false;
  let nextAttemptAt: number | null = null;

  const notePending = (at: number): void => {
    pending = true;
    if (nextAttemptAt === null || at < nextAttemptAt) nextAttemptAt = at;
  };

  const failChannel = (
    channelId: string,
    attemptsBefore: number,
    error: unknown,
    retryAfterMs: number | null = null,
  ): void => {
    const at = saveCatchUpFailure(sql, platform, channelId, now, attemptsBefore, retryAfterMs);
    notePending(at);
    console.error("bridge catch-up failed", platform, channelId, error);
  };

  for (const mapping of bridgeChannels(env)) {
    const channelId = platform === "discord" ? mapping.discord : mapping.fluxer;
    const existing = catchUpStateFor(sql, platform, channelId);
    if (existing && !force && existing.next_attempt_at > now) {
      notePending(existing.next_attempt_at);
      continue;
    }

    const attemptsBefore = existing?.attempts ?? 0;
    const cursor = cursorFor(sql, platform, channelId);

    // First sight of a channel: start from the newest message instead of
    // replaying history into the other platform.
    if (!cursor) {
      try {
        const newest = await pageOf(platform, env, channelId, { limit: 1 }, now);
        const first = newest[0];
        if (first) recordCursor(sql, platform, channelId, first.id);
        clearCatchUpState(sql, platform, channelId);
      } catch (error) {
        failChannel(channelId, attemptsBefore, error, pageRetryAfter(error));
      }
      continue;
    }

    let after = cursor;
    for (let page = 0; page < maxPages; page += 1) {
      let batch: ListedMessage[];
      try {
        batch = await pageOf(platform, env, channelId, { after, limit: PAGE_LIMIT }, now);
      } catch (error) {
        failChannel(channelId, attemptsBefore, error, pageRetryAfter(error));
        break;
      }

      if (batch.length === 0) {
        clearCatchUpState(sql, platform, channelId);
        break;
      }

      const ordered = [...batch].sort((left, right) => compareMessageIds(left.id, right.id));
      let itemFailed = false;
      for (const item of ordered) {
        let outcome: string;
        try {
          outcome =
            platform === "discord"
              ? await relayDiscordCreate(item as DiscordBridgeMessage, env, sql)
              : await relayFluxerCreate(item as FluxerMessage, env, sql);
        } catch (error) {
          failChannel(channelId, attemptsBefore, error);
          itemFailed = true;
          break;
        }

        if (!CATCHUP_SUCCESS.has(outcome)) {
          failChannel(channelId, attemptsBefore, new Error(`bridge relay outcome: ${outcome}`));
          itemFailed = true;
          break;
        }
        if (outcome === "relayed") relayed += 1;
      }
      if (itemFailed) break;

      const newest = ordered[ordered.length - 1].id;
      recordCursor(sql, platform, channelId, newest);
      after = newest;

      if (batch.length < PAGE_LIMIT) {
        clearCatchUpState(sql, platform, channelId);
        break;
      }
      if (page + 1 >= maxPages) {
        const at = saveCatchUpContinuation(
          sql,
          platform,
          channelId,
          now + CATCHUP_CONTINUATION_DELAY_MS,
        );
        notePending(at);
        break;
      }
    }
  }

  return {
    relayed,
    pending,
    nextAttemptAt: pending ? nextAttemptAt : null,
    retryAfterMs: pending && nextAttemptAt !== null ? Math.max(0, nextAttemptAt - now) : null,
  };
}

type ListedMessage = { id: string } & Record<string, unknown>;

class BridgePageError extends Error {
  readonly status: number | null;
  readonly retryAfterMs: number | null;

  constructor(message: string, status: number | null = null, retryAfterMs: number | null = null) {
    super(message);
    this.name = "BridgePageError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

async function retryAfterMsOf(response: Response, now: number): Promise<number | null> {
  const header = response.headers.get("retry-after");
  if (header) {
    const trimmed = header.trim();
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
    const date = Date.parse(trimmed);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }

  if (response.status === 429) {
    try {
      const body = (await response.clone().json()) as { retry_after?: unknown } | null;
      if (
        typeof body?.retry_after === "number" &&
        Number.isFinite(body.retry_after) &&
        body.retry_after >= 0
      ) {
        return Math.round(body.retry_after * 1000);
      }
    } catch {
      // Ignore malformed rate-limit responses; fall back to normal backoff.
    }
  }

  return null;
}

async function pageOf(
  platform: Platform,
  env: BridgeEnv,
  channelId: string,
  query: { after?: string; before?: string; limit?: number },
  now: number,
): Promise<ListedMessage[]> {
  let response: Response;
  try {
    response =
      platform === "discord"
        ? await listDiscordMessages(env, channelId, query)
        : await listFluxerMessages(env, channelId, query);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new BridgePageError(`${platform} list messages failed: ${detail}`);
  }

  if (!response.ok) {
    const retryAfterMs = await retryAfterMsOf(response, now);
    throw new BridgePageError(
      `${platform} list messages ${response.status}`,
      response.status,
      retryAfterMs,
    );
  }

  let messages: unknown;
  try {
    messages = await response.json();
  } catch {
    throw new BridgePageError(`${platform} list messages returned malformed JSON`);
  }
  if (!Array.isArray(messages)) {
    throw new BridgePageError(`${platform} list messages returned a non-array response`);
  }
  if (!messages.every(hasId)) {
    throw new BridgePageError(`${platform} list messages returned malformed messages`);
  }

  return messages;
}

function hasId(value: unknown): value is ListedMessage {
  return isRecord(value) && typeof value.id === "string" && value.id.length > 0;
}

function parsePlatform(value: string): Platform | null {
  return value === "discord" || value === "fluxer" ? value : null;
}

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

export type LinkReservation = { reserved: boolean; link: Link };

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
  sql.exec("DELETE FROM bridge_link_messages WHERE link_group = ?", linkGroup);
  mapLinkMessage(sql, link.source, link.sourceId, linkGroup);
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

export function webhookFromUrl(value: string): StoredWebhook | null {
  const match = /\/webhooks\/(\d{5,22})\/([\w.-]+)/.exec(value);
  if (!match) return null;
  return { id: match[1], token: match[2] };
}

export function clip(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, limit - 1)}…`;
}

export function discordName(message: DiscordBridgeMessage): string {
  const name =
    message.member?.nick ||
    message.author?.global_name ||
    message.author?.username ||
    "Discord user";
  return clip(name, 80);
}

export function fluxerName(message: FluxerMessage): string {
  const name =
    message.member?.nick ||
    message.author?.global_name ||
    message.author?.username ||
    "Fluxer user";
  return clip(name, 80);
}

export function discordAvatar(message: DiscordBridgeMessage): string | null {
  const user = message.author;
  if (!user) return null;

  if (user.id && message.member?.avatar && message.guild_id) {
    return `https://cdn.discordapp.com/guilds/${message.guild_id}/users/${user.id}/avatars/${message.member.avatar}.png?size=128`;
  }

  if (user.id && user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  }

  return `https://cdn.discordapp.com/embed/avatars/${defaultAvatarIndex(user.id, user.discriminator)}.png`;
}

export function fluxerAvatar(
  message: FluxerMessage,
  env?: BridgeEnv,
  mediaBase?: string,
): string | null {
  const user = message.author;
  if (!user?.id) return null;

  const base = (mediaBase ?? env?.FLUXER_MEDIA_URL ?? DEFAULT_FLUXER_MEDIA_URL).replace(/\/+$/, "");
  const memberHash = message.member?.avatar;
  if (memberHash && message.guild_id) {
    const extension = memberHash.startsWith("a_") ? "gif" : "webp";
    return `${base}/guilds/${message.guild_id}/users/${user.id}/avatars/${memberHash}.${extension}?size=160`;
  }
  if (user.avatar) {
    const extension = user.avatar.startsWith("a_") ? "gif" : "webp";
    return `${base}/avatars/${user.id}/${user.avatar}.${extension}?size=160`;
  }

  // Fluxer follows Discord's snowflake-derived default avatar indices; serve
  // it from the media CDN, falling back to index 0 for malformed ids.
  return `${base}/embed/avatars/${defaultAvatarIndex(user.id)}.png`;
}

function defaultAvatarIndex(id?: string, discriminator?: string | null): number {
  const legacy = discriminator?.trim();
  if (legacy && legacy !== "0" && /^\d+$/.test(legacy)) return Number(legacy) % 5;
  const snowflake = id?.trim();
  if (!snowflake || !/^\d+$/.test(snowflake)) return 0;
  try {
    return Number((BigInt(snowflake) >> 22n) % 6n);
  } catch {
    return 0;
  }
}

// Bridge copies are posted through webhooks, so webhook_id (not author.bot)
// is what drops bridge echoes and foreign webhooks while allowing ordinary bots.
function isBridgeableDiscord(message: DiscordBridgeMessage): boolean {
  if (message.webhook_id) return false;
  return message.type == null || message.type === 0 || message.type === 19 || message.type === 21;
}

function isBridgeableFluxer(message: FluxerMessage): boolean {
  if (message.webhook_id) return false;
  return message.type == null || message.type === 0 || message.type === 19;
}

function maxAttachmentBytes(target: Platform): number {
  return target === "fluxer" ? FLUXER_MAX_ATTACHMENT_BYTES : DISCORD_MAX_ATTACHMENT_BYTES;
}

function isSpoilerAttachment(attachment: BridgeAttachment): boolean {
  if (attachment.spoiler) return true;
  if (typeof attachment.flags === "number" && (attachment.flags & SPOILER_ATTACHMENT_FLAG) !== 0) {
    return true;
  }
  return (attachment.filename ?? "").startsWith(SPOILER_FILENAME_PREFIX);
}

// Discord only marks spoilers through the filename prefix, so a spoiler file
// relayed to Discord must carry it. Fluxer uses attachment flags instead and
// keeps the source filename untouched.
function targetFilename(filename: string, spoiler: boolean, target: Platform): string {
  if (target !== "discord" || !spoiler) return filename;
  if (filename.startsWith(SPOILER_FILENAME_PREFIX)) return filename;
  return `${SPOILER_FILENAME_PREFIX}${filename}`;
}

function attachmentDescription(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return clip(trimmed, MAX_ATTACHMENT_DESCRIPTION);
}

function declaredLength(response: Response): number | null {
  const header = response.headers.get("content-length");
  if (header === null) return null;
  const value = Number(header.trim());
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Downloads source attachments into memory for a relay to `target`.
 *
 * A single relay buffers at most MAX_FILES files, each within the target's
 * per-attachment upload limit, and never more than MAX_TOTAL_ATTACHMENT_BYTES
 * in total. Anything that cannot be relayed (too many files, missing URL,
 * over the per-file or total budget, failed download) is counted in `skipped`
 * so the caller can add the omission note. Files are considered in source
 * order; a skipped file never prevents earlier files from being sent.
 */
async function downloadFiles(
  attachments: BridgeAttachment[] | null | undefined,
  target: Platform,
): Promise<{ files: BridgeFile[]; skipped: number }> {
  const list = attachments ?? [];
  const perFileLimit = maxAttachmentBytes(target);
  const files: BridgeFile[] = [];
  let skipped = Math.max(0, list.length - MAX_FILES);
  let buffered = 0;

  for (const attachment of list.slice(0, MAX_FILES)) {
    if (!attachment.url) {
      skipped += 1;
      continue;
    }

    if (typeof attachment.size === "number" && attachment.size > perFileLimit) {
      skipped += 1;
      continue;
    }

    try {
      const response = await fetch(attachment.url, { redirect: "follow" });
      if (!response.ok) {
        skipped += 1;
        continue;
      }

      // Reject before buffering the body when the declared size cannot fit.
      const declared = declaredLength(response);
      if (
        declared !== null &&
        (declared > perFileLimit || buffered + declared > MAX_TOTAL_ATTACHMENT_BYTES)
      ) {
        skipped += 1;
        continue;
      }

      const data = new Uint8Array(await response.arrayBuffer());
      if (
        data.byteLength > perFileLimit ||
        buffered + data.byteLength > MAX_TOTAL_ATTACHMENT_BYTES
      ) {
        skipped += 1;
        continue;
      }

      buffered += data.byteLength;
      const spoiler = isSpoilerAttachment(attachment);
      const description = attachmentDescription(attachment.description);
      files.push({
        data,
        filename: targetFilename(attachment.filename || "file", spoiler, target),
        type: attachment.content_type || "application/octet-stream",
        ...(description ? { description } : {}),
        ...(spoiler ? { spoiler } : {}),
      });
    } catch (error) {
      skipped += 1;
      console.error("bridge attachment failed", error);
    }
  }

  return { files, skipped };
}

async function fluxerWebhook(
  env: BridgeEnv,
  sql: SqlStorage,
  mapping: BridgeChannel,
): Promise<FluxerWebhook | null> {
  return fluxerWebhookForChannel(env, sql, mapping.fluxer, mapping.fluxerWebhook);
}

async function fluxerWebhookForChannel(
  env: BridgeEnv,
  sql: SqlStorage,
  channelId: string,
  configured?: string,
): Promise<FluxerWebhook | null> {
  const cached = cachedWebhook(sql, "fluxer", channelId);
  if (cached) return { ...cached, channel_id: channelId };

  return withBridgeLock(webhookLockKey("fluxer", channelId), async () => {
    const existing = cachedWebhook(sql, "fluxer", channelId);
    if (existing) return { ...existing, channel_id: channelId };

    if (configured) {
      const parsed = webhookFromUrl(configured);
      if (parsed) {
        saveWebhook(sql, "fluxer", channelId, parsed);
        return { ...parsed, channel_id: channelId };
      }
    }

    if (!env.FLUXER_BOT_TOKEN) return null;

    const response = await createFluxerWebhook(env, channelId, { name: "mao bridge" });
    if (!response.ok) {
      console.error("bridge: could not create a Fluxer webhook", response.status);
      return null;
    }

    const created = (await response.json()) as { id?: string; token?: string };
    if (typeof created.id !== "string" || typeof created.token !== "string") return null;

    saveWebhook(sql, "fluxer", channelId, { id: created.id, token: created.token });
    return { id: created.id, token: created.token, channel_id: channelId };
  });
}

async function discordWebhook(
  env: BridgeEnv,
  sql: SqlStorage,
  mapping: BridgeChannel,
): Promise<DiscordWebhook | null> {
  return discordWebhookForChannel(env, sql, mapping.discord, mapping.discordWebhook);
}

async function discordWebhookForChannel(
  env: BridgeEnv,
  sql: SqlStorage,
  channelId: string,
  configured?: string,
): Promise<DiscordWebhook | null> {
  const cached = cachedWebhook(sql, "discord", channelId);
  if (cached) return cached;

  return withBridgeLock(webhookLockKey("discord", channelId), async () => {
    const existing = cachedWebhook(sql, "discord", channelId);
    if (existing) return existing;

    if (configured) {
      const parsed = webhookFromUrl(configured);
      if (parsed) {
        saveWebhook(sql, "discord", channelId, parsed);
        return parsed;
      }
    }

    const response = await createDiscordWebhook(env, channelId, { name: "mao bridge" });
    if (!response.ok) {
      console.error("bridge: could not create a Discord webhook", response.status);
      return null;
    }

    const created = (await response.json()) as { id?: string; token?: string };
    if (typeof created.id !== "string" || typeof created.token !== "string") return null;

    saveWebhook(sql, "discord", channelId, { id: created.id, token: created.token });
    return { id: created.id, token: created.token };
  });
}

async function executeRelay(
  platform: Platform,
  env: BridgeEnv,
  sql: SqlStorage,
  channelId: string,
  webhook: StoredWebhook,
  body: unknown,
  files: BridgeFile[],
): Promise<{ response: Response; webhook: StoredWebhook }> {
  const first = await sendWebhook(platform, env, webhook, body, files);

  // A moderator may delete the bridge webhook. Recreate it once and retry.
  if (first.status !== 404) return { response: first, webhook };
  // Fluxer also reports a missing message_reference as 404. Keep the webhook
  // in that case so the caller can retry the message without the reference.
  if (await isMissingReferenceResponse(first)) return { response: first, webhook };

  forgetWebhook(sql, platform, channelId);
  const replacement = await webhookFor(platform, env, sql, channelId);
  if (!replacement) return { response: first, webhook };

  return {
    response: await sendWebhook(platform, env, replacement, body, files),
    webhook: replacement,
  };
}

function sendWebhook(
  platform: Platform,
  env: BridgeEnv,
  webhook: StoredWebhook,
  body: unknown,
  files: BridgeFile[],
): Promise<Response> {
  return platform === "discord"
    ? executeDiscordWebhook(env, webhook, body, files, true)
    : executeFluxerWebhook(env, webhook, body, files, true);
}

function webhookFor(
  platform: Platform,
  env: BridgeEnv,
  sql: SqlStorage,
  channelId: string,
): Promise<StoredWebhook | null> {
  return platform === "discord"
    ? discordWebhookForChannel(env, sql, channelId)
    : fluxerWebhookForChannel(env, sql, channelId);
}

function cachedWebhook(
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
): StoredWebhook | null {
  ensureBridge(sql);
  const row = sql
    .exec<{ webhook_id: string; token: string }>(
      "SELECT webhook_id, token FROM bridge_webhooks WHERE platform = ? AND channel_id = ?",
      platform,
      channelId,
    )
    .toArray()[0];

  return row ? { id: row.webhook_id, token: row.token } : null;
}

function forgetWebhook(sql: SqlStorage, platform: Platform, channelId: string): void {
  ensureBridge(sql);
  sql.exec(
    "DELETE FROM bridge_webhooks WHERE platform = ? AND channel_id = ?",
    platform,
    channelId,
  );
}

function saveWebhook(
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
  webhook: StoredWebhook,
): void {
  ensureBridge(sql);
  sql.exec(
    `INSERT INTO bridge_webhooks (platform, channel_id, webhook_id, token) VALUES (?, ?, ?, ?)
     ON CONFLICT(platform, channel_id) DO UPDATE SET
       webhook_id = excluded.webhook_id,
       token = excluded.token`,
    platform,
    channelId,
    webhook.id,
    webhook.token,
  );
}

type ResolvedReplyTarget = { channelId: string; messageId: string };

function resolveFluxerReplyTarget(
  sql: SqlStorage,
  refId: string,
  mapping: BridgeChannel,
): ResolvedReplyTarget | null {
  const linkGroup = linkGroupFor(sql, "discord", refId);
  if (!linkGroup) return null;

  for (const link of linksForGroup(sql, linkGroup)) {
    if (link.status !== "active") continue;

    if (
      link.source === "discord" &&
      link.sourceId === refId &&
      link.target === "fluxer" &&
      link.targetChannelId === mapping.fluxer &&
      link.targetMessageId
    ) {
      return { channelId: link.targetChannelId, messageId: link.targetMessageId };
    }

    if (
      link.source === "fluxer" &&
      link.target === "discord" &&
      link.targetMessageId === refId &&
      link.targetChannelId === mapping.discord &&
      link.sourceId
    ) {
      return { channelId: mapping.fluxer, messageId: link.sourceId };
    }
  }

  return null;
}

function resolveDiscordReplyTarget(
  sql: SqlStorage,
  refId: string,
  mapping: BridgeChannel,
): ResolvedReplyTarget | null {
  const linkGroup = linkGroupFor(sql, "fluxer", refId);
  if (!linkGroup) return null;

  for (const link of linksForGroup(sql, linkGroup)) {
    if (link.status !== "active") continue;

    if (
      link.source === "discord" &&
      link.target === "fluxer" &&
      link.targetMessageId === refId &&
      link.targetChannelId === mapping.fluxer &&
      link.sourceId
    ) {
      return { channelId: mapping.discord, messageId: link.sourceId };
    }

    if (
      link.source === "fluxer" &&
      link.sourceId === refId &&
      link.target === "discord" &&
      link.targetChannelId === mapping.discord &&
      link.targetMessageId
    ) {
      return { channelId: link.targetChannelId, messageId: link.targetMessageId };
    }
  }

  return null;
}

async function fluxerReplyHeader(
  message: FluxerMessage,
  refId: string,
  env: BridgeEnv,
  sql: SqlStorage,
  mapping: BridgeChannel,
): Promise<string> {
  const discordTarget = resolveDiscordReplyTarget(sql, refId, mapping);
  const referenced = await fetchFluxerMessage(env, message.channel_id, refId);

  if (referenced) {
    const author = sanitizeReplyText(fluxerName(referenced));
    const excerpt = replyExcerpt(referenced);
    const url = fluxerMessageUrl(referenced, message.channel_id);
    const body = url ? `[${escapeLinkLabel(excerpt)}](<${url}>)` : excerpt;
    return `-# Replying to ${author}: ${body}`;
  }

  if (discordTarget) return "-# Replying to *original message*";
  return UNBRIDGED_REPLY_LINE;
}

async function fetchFluxerMessage(
  env: BridgeEnv,
  channelId: string | undefined,
  messageId: string,
): Promise<FluxerMessage | null> {
  if (!channelId) return null;
  try {
    const response = await getFluxerMessage(env, channelId, messageId);
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as unknown;
    if (!isRecord(body) || typeof body.id !== "string") return null;
    return body as FluxerMessage;
  } catch (error) {
    console.error("bridge: could not fetch replied Fluxer message", error);
    return null;
  }
}

function replyExcerpt(message: FluxerMessage): string {
  const formatted = formatBridgeMentions(message.content ?? "", message)
    .replace(/\s+/g, " ")
    .trim();
  const raw = sanitizeReplyText(formatted);
  if (!raw) {
    if ((message.attachments?.length ?? 0) > 0) return "*Attachment*";
    return "*Empty message*";
  }
  return clip(raw, 80);
}

const BRIDGE_MENTION_NAME_LIMIT = 32;
const BRIDGE_MENTION_FALLBACKS = {
  user: "@user",
  role: "@role",
  channel: "#channel",
} as const;

// The first alternative protects fenced and inline code spans; subsequent
// groups match user/role/channel mention tokens and active ping text.
const BRIDGE_MENTION_TOKEN_PATTERN =
  /(```[\s\S]*?```|`[^`\n]*`)|<@!?(\d+)>|<@&(\d+)>|<#(\d+)>|@(everyone|here)/gi;

function sanitizePingText(value: string): string {
  return value.replace(/@(everyone|here)/gi, "@\u200b$1");
}

function mentionId(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function firstNonBlank(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

function clipMentionLabel(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  const withoutTokens = collapsed
    .replace(/<@!?\d+>/g, BRIDGE_MENTION_FALLBACKS.user)
    .replace(/<@&\d+>/g, BRIDGE_MENTION_FALLBACKS.role)
    .replace(/<#\d+>/g, BRIDGE_MENTION_FALLBACKS.channel);
  return clip(withoutTokens, BRIDGE_MENTION_NAME_LIMIT);
}

function mentionLabel(
  prefix: string,
  rawName: string | null | undefined,
  fallback: string,
): string {
  if (typeof rawName !== "string") return fallback;
  const label = clipMentionLabel(rawName);
  if (!label) return fallback;
  return sanitizePingText(`${prefix}${label}`);
}

/**
 * Rewrites cross-platform mention tokens into readable plain text before
 * relaying:
 * - `<@id>` and legacy `<@!id>` become `@displayName` from `mentions`
 *   metadata (`global_name`, then `username`), falling back to `@user`.
 * - `<@&id>` becomes `@roleName` when role metadata includes a name (object
 *   entries with `{ id, name }`), otherwise `@role`.
 * - `<#id>` becomes `#channelName` from `mention_channels`, otherwise
 *   `#channel`.
 * - `@everyone` and `@here` become zero-width-separated text so they remain
 *   readable without pinging.
 *
 * Fenced and inline code spans are left untouched, as are custom emoji and
 * timestamps. Display names are whitespace-collapsed, clipped to 32
 * characters, stripped of raw mention tokens, and ping-sanitized.
 */
export function formatBridgeMentions(
  content: string,
  metadata: BridgeMentionMetadata = {},
): string {
  if (!content) return content;

  const users = new Map<string, BridgeMentionUser>();
  for (const mention of metadata.mentions ?? []) {
    if (!mention || typeof mention !== "object") continue;
    const id = mentionId(mention.id);
    if (id && !users.has(id)) users.set(id, mention);
  }

  const roles = new Map<string, string>();
  for (const role of metadata.mention_roles ?? []) {
    if (!role || typeof role !== "object") continue;
    const id = mentionId(role.id);
    if (id && typeof role.name === "string" && role.name.trim() && !roles.has(id)) {
      roles.set(id, role.name);
    }
  }

  const channels = new Map<string, string>();
  for (const channel of metadata.mention_channels ?? []) {
    if (!channel || typeof channel !== "object") continue;
    const id = mentionId(channel.id);
    if (id && typeof channel.name === "string" && channel.name.trim() && !channels.has(id)) {
      channels.set(id, channel.name);
    }
  }

  return content.replace(
    BRIDGE_MENTION_TOKEN_PATTERN,
    (
      match: string,
      code: string | undefined,
      userId: string | undefined,
      roleId: string | undefined,
      channelId: string | undefined,
      ping: string | undefined,
    ) => {
      if (code) return code;
      if (userId) {
        const user = users.get(userId);
        return mentionLabel(
          "@",
          firstNonBlank(user?.global_name, user?.username),
          BRIDGE_MENTION_FALLBACKS.user,
        );
      }
      if (roleId) {
        return mentionLabel("@", roles.get(roleId), BRIDGE_MENTION_FALLBACKS.role);
      }
      if (channelId) {
        return mentionLabel("#", channels.get(channelId), BRIDGE_MENTION_FALLBACKS.channel);
      }
      if (ping) return `@\u200b${ping}`;
      return match;
    },
  );
}

function sanitizeReplyText(value: string): string {
  return sanitizePingText(value)
    .replace(/<@!?\d+>/g, BRIDGE_MENTION_FALLBACKS.user)
    .replace(/<@&\d+>/g, BRIDGE_MENTION_FALLBACKS.role)
    .replace(/<#\d+>/g, BRIDGE_MENTION_FALLBACKS.channel);
}

function escapeLinkLabel(value: string): string {
  return value.replace(/[\\[\]]/g, (char) => `\\${char}`);
}

function fluxerMessageUrl(message: FluxerMessage, fallbackChannelId?: string): string | null {
  const channelId = message.channel_id ?? fallbackChannelId;
  if (!message.guild_id || !channelId || !message.id) return null;
  return `https://fluxer.com/channels/${encodeURIComponent(message.guild_id)}/${encodeURIComponent(channelId)}/${encodeURIComponent(message.id)}`;
}

function omittedNote(skipped: number): string {
  if (skipped <= 0) return "";
  return `*${skipped} attachment${skipped === 1 ? "" : "s"} omitted*`;
}

/**
 * Builds relay content while guaranteeing the attachment-omission note survives
 * the length limit.
 *
 * The note is the only signal that files were dropped, so it is never clipped:
 * space for it (and the blank line before it) is reserved up front. The reply
 * header is clipped next, and the body is clipped into whatever remains. If a
 * caller passes a limit smaller than the note itself the note still wins and is
 * clipped only as a last resort.
 */
export function composeMessageContent(options: {
  limit: number;
  content: string;
  header?: string | null;
  skipped?: number;
}): string {
  const limit = Math.max(1, Math.floor(options.limit));
  const content = options.content;
  const note = omittedNote(options.skipped ?? 0);
  let header = options.header ?? "";

  if (!note) {
    if (!header) return clip(content, limit);
    const head = clip(header, limit);
    if (!content) return head;
    const bodyRoom = limit - head.length - 1;
    if (bodyRoom <= 0) return head;
    return `${head}\n${clip(content, bodyRoom)}`;
  }

  if (note.length >= limit) return clip(note, limit);

  // Reserve the note and the blank line separating it from the body.
  const available = limit - note.length - 2;

  if (!content) {
    // Note only, optionally preceded by the reply header on a single line.
    const room = limit - note.length - 1;
    const head = header && room > 0 ? clip(header, room) : "";
    return head ? `${head}\n${note}` : note;
  }

  if (available <= 0) return note;

  if (header.length > available) header = clip(header, available);
  const bodyRoom = available - (header ? header.length + 1 : 0);
  const body = bodyRoom > 0 ? clip(content, bodyRoom) : "";
  if (!body) {
    const room = limit - note.length - 1;
    const head = header && room > 0 ? clip(header, room) : "";
    return head ? `${head}\n${note}` : note;
  }

  return `${header ? `${header}\n` : ""}${body}\n\n${note}`;
}

async function isMissingReferenceResponse(response: Response): Promise<boolean> {
  if (response.ok) return false;
  if (response.status !== 400 && response.status !== 404 && response.status !== 422) return false;

  const text = await response
    .clone()
    .text()
    .catch(() => "");
  if (!text) return false;

  try {
    const body = JSON.parse(text) as unknown;
    if (!isRecord(body)) return false;

    const rawCode = body.code;
    const code =
      typeof rawCode === "string"
        ? rawCode.toUpperCase()
        : typeof rawCode === "number"
          ? String(rawCode)
          : "";
    if (code === "UNKNOWN_MESSAGE" || code === "MESSAGE_NOT_FOUND" || code === "10008") {
      return true;
    }

    const error = typeof body.error === "string" ? body.error.toUpperCase() : "";
    if (error === "UNKNOWN_MESSAGE" || error === "MESSAGE_NOT_FOUND") return true;

    const message =
      typeof body.message === "string"
        ? body.message.toLowerCase()
        : typeof body.error === "string"
          ? body.error.toLowerCase()
          : "";
    return (
      /\b(unknown|missing|not found)\b/.test(message) &&
      /\b(message|reference|reply)\b/.test(message)
    );
  } catch {
    return false;
  }
}

function isNewer(id: string, cursor: string): boolean {
  try {
    return BigInt(id) > BigInt(cursor);
  } catch {
    return true;
  }
}

function compareMessageIds(left: string, right: string): number {
  try {
    const a = BigInt(left);
    const b = BigInt(right);
    return a < b ? -1 : a > b ? 1 : 0;
  } catch {
    return left < right ? -1 : left > right ? 1 : 0;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
