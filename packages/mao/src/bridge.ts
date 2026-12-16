import {
  createWebhook as createDiscordWebhook,
  deleteWebhookMessage as deleteDiscordWebhookMessage,
  editWebhookMessage as editDiscordWebhookMessage,
  executeWebhook as executeDiscordWebhook,
  listMessages as listDiscordMessages,
  type DiscordWebhook,
} from "./discord.ts";
import {
  createWebhook as createFluxerWebhook,
  deleteWebhookMessage as deleteFluxerWebhookMessage,
  editWebhookMessage as editFluxerWebhookMessage,
  executeWebhook as executeFluxerWebhook,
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
  avatar?: string | null;
  bot?: boolean;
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
};

export type BridgeAttachment = {
  url?: string | null;
  filename?: string | null;
  content_type?: string | null;
  size?: number | null;
};

type BridgeFile = {
  data: Uint8Array;
  filename: string;
  type: string;
};

type Link = {
  source: Platform;
  sourceId: string;
  target: Platform;
  targetChannelId: string;
  targetMessageId: string;
  webhook: StoredWebhook | null;
};

type StoredWebhook = {
  id: string;
  token: string;
};

const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 10;
const DISCORD_LIMIT = 2_000;
const FLUXER_LIMIT = 4_000;
const CHANNEL_ID = /^\d{5,22}$/;

export function ensureBridge(sql: SqlStorage): void {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_links (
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
  const seen = new Set<string>();

  for (const entry of parsed) {
    if (!isRecord(entry)) continue;
    const { discord, fluxer, discordWebhook, fluxerWebhook } = entry;
    if (typeof discord !== "string" || typeof fluxer !== "string") continue;
    if (!CHANNEL_ID.test(discord) || !CHANNEL_ID.test(fluxer)) continue;

    const key = `${discord}:${fluxer}`;
    if (seen.has(key)) continue;
    seen.add(key);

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

  const mapping = bridgeChannel(env, "discord", message.channel_id);
  if (!mapping) return "unmapped";

  if (!isBridgeableDiscord(message)) {
    recordCursor(sql, "discord", message.channel_id, message.id);
    return "ignored";
  }

  if (linkFor(sql, "discord", message.id)) {
    recordCursor(sql, "discord", message.channel_id, message.id);
    return "duplicate";
  }

  const content = message.content ?? "";
  const { files, skipped } = await downloadFiles(message.attachments);
  if (!content.trim() && files.length === 0) {
    if (skipped === 0) {
      recordCursor(sql, "discord", message.channel_id, message.id);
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

  const text = skipped > 0 ? withOmittedNote(content, skipped) : content;
  const clipped = clip(text, FLUXER_LIMIT);
  if (clipped) payload.content = clipped;
  if (files.length > 0) {
    payload.attachments = files.map((file, id) => ({
      id,
      filename: file.filename,
      content_type: file.type,
      size: file.data.byteLength,
    }));
  }

  const avatar = discordAvatar(message);
  if (avatar) payload.avatar_url = avatar;

  const reply = message.message_reference?.message_id;
  const link = reply ? linkFor(sql, "discord", reply) : null;
  if (link && link.targetChannelId === mapping.fluxer) {
    payload.message_reference = { message_id: link.targetMessageId };
  }

  const sent = await executeRelay("fluxer", env, sql, mapping.fluxer, webhook, payload, files);
  if (!sent.response.ok) throw new Error(`fluxer webhook ${sent.response.status}`);

  const created = (await sent.response.json()) as FluxerMessage;
  saveLink(sql, "discord", message.id, "fluxer", mapping.fluxer, created.id, sent.webhook);
  recordCursor(sql, "discord", message.channel_id, message.id);
  return "relayed";
}

export async function relayFluxerCreate(
  message: FluxerMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  if (!message.channel_id) return "no-channel";

  const mapping = bridgeChannel(env, "fluxer", message.channel_id);
  if (!mapping) return "unmapped";

  if (!isBridgeableFluxer(message)) {
    recordCursor(sql, "fluxer", message.channel_id, message.id);
    return "ignored";
  }

  if (linkFor(sql, "fluxer", message.id)) {
    recordCursor(sql, "fluxer", message.channel_id, message.id);
    return "duplicate";
  }

  const content = message.content ?? "";
  const { files, skipped } = await downloadFiles(message.attachments);
  if (!content.trim() && files.length === 0) {
    if (skipped === 0) {
      recordCursor(sql, "fluxer", message.channel_id, message.id);
      return "empty";
    }
  }

  const webhook = await discordWebhook(env, sql, mapping);
  if (!webhook) return "no-webhook";

  const payload: Record<string, unknown> = {
    allowed_mentions: { parse: [] },
    username: fluxerName(message),
  };

  const text = skipped > 0 ? withOmittedNote(content, skipped) : content;
  const clipped = clip(text, DISCORD_LIMIT);
  if (clipped) payload.content = clipped;
  if (files.length > 0) {
    payload.attachments = files.map((file, id) => ({ id, filename: file.filename }));
  }

  const avatar = fluxerAvatar(message, env);
  if (avatar) payload.avatar_url = avatar;

  const sent = await executeRelay("discord", env, sql, mapping.discord, webhook, payload, files);
  if (!sent.response.ok) throw new Error(`discord webhook ${sent.response.status}`);

  const created = (await sent.response.json()) as { id: string };
  saveLink(sql, "fluxer", message.id, "discord", mapping.discord, created.id, sent.webhook);
  recordCursor(sql, "fluxer", message.channel_id, message.id);
  return "relayed";
}

export async function relayDiscordUpdate(
  message: DiscordBridgeMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env) || !isBridgeableDiscord(message)) return "ignored";

  const link = linkFor(sql, "discord", message.id);
  if (!link || link.target !== "fluxer") return "unmapped";

  const webhook = link.webhook ?? (await fluxerWebhookForChannel(env, sql, link.targetChannelId));
  if (!webhook) return "no-webhook";

  const content = clip(message.content ?? "", FLUXER_LIMIT);
  if (!content) return "empty";

  const response = await editFluxerWebhookMessage(env, webhook, link.targetMessageId, {
    content,
    allowed_mentions: {},
  });
  if (response.status === 404) {
    deleteLink(sql, "discord", message.id);
    return "missing";
  }
  if (!response.ok) throw new Error(`fluxer edit ${response.status}`);
  return "edited";
}

export async function relayFluxerUpdate(
  message: FluxerMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env) || !isBridgeableFluxer(message)) return "ignored";

  const link = linkFor(sql, "fluxer", message.id);
  if (!link || link.target !== "discord") return "unmapped";

  const webhook = link.webhook ?? (await discordWebhookForChannel(env, sql, link.targetChannelId));
  if (!webhook) return "no-webhook";

  const content = clip(message.content ?? "", DISCORD_LIMIT);
  if (!content) return "empty";

  const response = await editDiscordWebhookMessage(env, webhook, link.targetMessageId, {
    content,
    allowed_mentions: { parse: [] },
  });
  if (response.status === 404) {
    deleteLink(sql, "fluxer", message.id);
    return "missing";
  }
  if (!response.ok) throw new Error(`discord edit ${response.status}`);
  return "edited";
}

export async function relayDiscordDelete(
  message: { id: string },
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";

  const link = linkFor(sql, "discord", message.id);
  if (!link || link.target !== "fluxer") return "unmapped";

  const webhook = link.webhook ?? (await fluxerWebhookForChannel(env, sql, link.targetChannelId));
  if (webhook) {
    await deleteFluxerWebhookMessage(env, webhook, link.targetMessageId);
  }

  deleteLink(sql, "discord", message.id);
  return "deleted";
}

export async function relayFluxerDelete(
  message: { id: string },
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";

  const link = linkFor(sql, "fluxer", message.id);
  if (!link || link.target !== "discord") return "unmapped";

  const webhook = link.webhook ?? (await discordWebhookForChannel(env, sql, link.targetChannelId));
  if (webhook) {
    await deleteDiscordWebhookMessage(env, webhook, link.targetMessageId);
  }

  deleteLink(sql, "fluxer", message.id);
  return "deleted";
}

export async function catchUpBridge(
  platform: Platform,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<number> {
  if (!bridgeEnabled(env)) return 0;

  let relayed = 0;

  for (const mapping of bridgeChannels(env)) {
    const channelId = platform === "discord" ? mapping.discord : mapping.fluxer;
    const cursor = cursorFor(sql, platform, channelId);

    // First sight of a channel: start from the newest message instead of
    // replaying history into the other platform.
    if (!cursor) {
      const newest = await pageOf(platform, env, channelId, { limit: 1 });
      const first = newest?.[0];
      if (first) recordCursor(sql, platform, channelId, first.id);
      continue;
    }

    let after = cursor;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const batch = await pageOf(platform, env, channelId, { after, limit: 100 });
      if (!batch || batch.length === 0) break;

      for (const item of [...batch].reverse()) {
        const outcome =
          platform === "discord"
            ? await relayDiscordCreate(item as DiscordBridgeMessage, env, sql)
            : await relayFluxerCreate(item as FluxerMessage, env, sql);
        if (outcome === "relayed") relayed += 1;
      }

      const newest = batch[0];
      after = newest.id;
      recordCursor(sql, platform, channelId, newest.id);
      if (batch.length < 100) break;
    }
  }

  return relayed;
}

type ListedMessage = { id: string } & Record<string, unknown>;

async function pageOf(
  platform: Platform,
  env: BridgeEnv,
  channelId: string,
  query: { after?: string; before?: string; limit?: number },
): Promise<ListedMessage[] | null> {
  const response =
    platform === "discord"
      ? await listDiscordMessages(env, channelId, query)
      : await listFluxerMessages(env, channelId, query);

  if (!response.ok) return null;

  const messages = (await response.json().catch(() => null)) as unknown;
  if (!Array.isArray(messages)) return null;

  return messages.filter(hasId);
}

function hasId(value: unknown): value is ListedMessage {
  return isRecord(value) && typeof value.id === "string" && value.id.length > 0;
}

export function linkFor(sql: SqlStorage, source: Platform, sourceId: string): Link | null {
  ensureBridge(sql);
  const row = sql
    .exec<{
      source: string;
      source_id: string;
      target: string;
      target_channel_id: string;
      target_message_id: string;
      target_webhook_id: string | null;
      target_webhook_token: string | null;
    }>(
      `SELECT source, source_id, target, target_channel_id, target_message_id,
              target_webhook_id, target_webhook_token
       FROM bridge_links WHERE source = ? AND source_id = ?`,
      source,
      sourceId,
    )
    .toArray()[0];

  if (!row || (row.target !== "discord" && row.target !== "fluxer")) return null;

  return {
    source: row.source as Platform,
    sourceId: row.source_id,
    target: row.target,
    targetChannelId: row.target_channel_id,
    targetMessageId: row.target_message_id,
    webhook:
      row.target_webhook_id && row.target_webhook_token
        ? { id: row.target_webhook_id, token: row.target_webhook_token }
        : null,
  };
}

export function saveLink(
  sql: SqlStorage,
  source: Platform,
  sourceId: string,
  target: Platform,
  targetChannelId: string,
  targetMessageId: string,
  webhook: StoredWebhook | null = null,
): void {
  ensureBridge(sql);
  sql.exec(
    `INSERT INTO bridge_links
       (source, source_id, target, target_channel_id, target_message_id,
        target_webhook_id, target_webhook_token, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, source_id) DO UPDATE SET
       target = excluded.target,
       target_channel_id = excluded.target_channel_id,
       target_message_id = excluded.target_message_id,
       target_webhook_id = excluded.target_webhook_id,
       target_webhook_token = excluded.target_webhook_token,
       created_at = excluded.created_at`,
    source,
    sourceId,
    target,
    targetChannelId,
    targetMessageId,
    webhook?.id ?? null,
    webhook?.token ?? null,
    Date.now(),
  );
}

export function deleteLink(sql: SqlStorage, source: Platform, sourceId: string): void {
  ensureBridge(sql);
  sql.exec("DELETE FROM bridge_links WHERE source = ? AND source_id = ?", source, sourceId);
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
  if (!user?.id) return null;

  if (message.member?.avatar && message.guild_id) {
    return `https://cdn.discordapp.com/guilds/${message.guild_id}/users/${user.id}/avatars/${message.member.avatar}.png?size=128`;
  }

  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  }

  return null;
}

export function fluxerAvatar(message: FluxerMessage, env?: BridgeEnv): string | null {
  const user = message.author;
  if (!user?.id) return null;

  const base = env?.FLUXER_MEDIA_URL?.replace(/\/+$/, "") ?? "https://fluxerusercontent.com";
  const hash = message.member?.avatar ?? user.avatar;
  if (!hash) return null;

  const extension = hash.startsWith("a_") ? "gif" : "png";
  if (message.member?.avatar && message.guild_id) {
    return `${base}/guilds/${message.guild_id}/users/${user.id}/avatars/${hash}.${extension}`;
  }

  return `${base}/avatars/${user.id}/${hash}.${extension}`;
}

function isBridgeableDiscord(message: DiscordBridgeMessage): boolean {
  if (message.author?.bot || message.webhook_id) return false;
  return message.type == null || message.type === 0 || message.type === 19 || message.type === 21;
}

function isBridgeableFluxer(message: FluxerMessage): boolean {
  if (message.author?.bot || message.webhook_id) return false;
  return message.type == null || message.type === 0 || message.type === 19;
}

async function downloadFiles(
  attachments: BridgeAttachment[] | null | undefined,
): Promise<{ files: BridgeFile[]; skipped: number }> {
  const list = attachments ?? [];
  const files: BridgeFile[] = [];
  let skipped = Math.max(0, list.length - MAX_FILES);

  for (const attachment of list.slice(0, MAX_FILES)) {
    if (!attachment.url) {
      skipped += 1;
      continue;
    }

    if (typeof attachment.size === "number" && attachment.size > MAX_FILE_BYTES) {
      skipped += 1;
      continue;
    }

    try {
      const response = await fetch(attachment.url, { redirect: "follow" });
      if (!response.ok) {
        skipped += 1;
        continue;
      }

      const declared = Number(response.headers.get("content-length") ?? "");
      if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) {
        skipped += 1;
        continue;
      }

      const data = new Uint8Array(await response.arrayBuffer());
      if (data.byteLength > MAX_FILE_BYTES) {
        skipped += 1;
        continue;
      }

      files.push({
        data,
        filename: attachment.filename || "file",
        type: attachment.content_type || "application/octet-stream",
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

function withOmittedNote(content: string, skipped: number): string {
  const note = `*${skipped} attachment${skipped === 1 ? "" : "s"} omitted*`;
  return content ? `${content}\n\n${note}` : note;
}

function isNewer(id: string, cursor: string): boolean {
  try {
    return BigInt(id) > BigInt(cursor);
  } catch {
    return true;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
