import {
  createThread as discordCreateThread,
  deleteThread as discordDeleteThread,
  getChannel as discordGetChannel,
  getMessage as discordGetMessage,
  modifyThread as discordModifyThread,
  startThreadFromMessage as discordStartThreadFromMessage,
} from "../discord.ts";
import {
  createThread as fluxerCreateThread,
  deleteThread as fluxerDeleteThread,
  fluxerMediaBase,
  getChannel as fluxerGetChannel,
  getMessage as fluxerGetMessage,
  modifyThread as fluxerModifyThread,
  startThreadFromMessage as fluxerStartThreadFromMessage,
  type FluxerMessage,
} from "../fluxer.ts";
import { bridgeChannel, bridgeEnabled } from "./config.ts";
import {
  composeMessageContent,
  DISCORD_MESSAGE_LIMIT,
  discordAvatar,
  discordName,
  downloadFiles,
  FLUXER_MESSAGE_LIMIT,
  fluxerAvatar,
  fluxerName,
  SPOILER_ATTACHMENT_FLAG,
} from "./content.ts";
import { deleteLinkGroup, finalizeLink, linkFor, reserveLink } from "./links.ts";
import { withBridgeLock } from "./locks.ts";
import { formatBridgeMentions } from "./mentions.ts";
import { ensureBridge } from "./schema.ts";
import type {
  BridgeChannel,
  BridgeChannelMeta,
  BridgeChannelTag,
  BridgeContext,
  BridgeEnv,
  BridgeThread,
  BridgeThreadCreate,
  BridgeThreadDelete,
  BridgeThreadPairInput,
  BridgeThreadUpdate,
  DiscordBridgeMessage,
  Platform,
  StoredWebhook,
} from "./types.ts";
import { isRecord, parsePlatform } from "./util.ts";
import { discordWebhook, executeRelay, fluxerWebhook } from "./webhooks.ts";

export const FORUM_CHANNEL_TYPES: ReadonlySet<number> = new Set([15, 16]);
export const TEXT_PARENT_TYPES: ReadonlySet<number> = new Set([0, 5]);
export const PRIVATE_THREAD_TYPE = 12;
export const TAG_REQUIRED_FLAG = 1 << 4;
export const MAX_THREAD_NAME_LENGTH = 100;

const META_TTL_MS = 10 * 60 * 1000;
const STARTER_FETCH_ATTEMPTS = 6;
const STARTER_FETCH_DELAY_MS = 150;
const SELF_CREATE_GRACE_MS = 3_000;
const SELF_CREATE_WAIT_MS = 10_000;
const SELF_WRITE_GRACE_MS = 3_000;
const MAX_APPLIED_TAGS = 5;
const DELETED_PLACEHOLDER = "-# Deleted message";
const EMPTY_PLACEHOLDER = "-# Empty message";
const DELETED_USERNAME = "Deleted message";

type ThreadRow = {
  platform: string;
  thread_id: string;
  parent_channel_id: string;
  peer_platform: string;
  peer_thread_id: string;
  peer_parent_channel_id: string;
  starter_message_id: string | null;
  peer_starter_message_id: string | null;
  link_group: string | null;
  state: string | null;
  created_at: number;
};

type ChannelMetaRow = {
  platform: string;
  channel_id: string;
  type: number | null;
  available_tags: string | null;
  flags: number | null;
  fetched_at: number;
};

function rowToThread(row: ThreadRow): BridgeThread | null {
  const platform = parsePlatform(row.platform);
  const peerPlatform = parsePlatform(row.peer_platform);
  if (!platform || !peerPlatform) return null;

  return {
    platform,
    threadId: row.thread_id,
    parentChannelId: row.parent_channel_id,
    peerPlatform,
    peerThreadId: row.peer_thread_id,
    peerParentChannelId: row.peer_parent_channel_id,
    starterMessageId: row.starter_message_id ?? null,
    peerStarterMessageId: row.peer_starter_message_id ?? null,
    linkGroup: row.link_group && row.link_group.length > 0 ? row.link_group : null,
    state: row.state === "deleting" ? "deleting" : "active",
    createdAt: row.created_at,
  };
}

export function threadFor(
  sql: SqlStorage,
  platform: Platform,
  threadId: string,
): BridgeThread | null {
  ensureBridge(sql);
  const row = sql
    .exec<ThreadRow>(
      "SELECT * FROM bridge_threads WHERE platform = ? AND thread_id = ? LIMIT 1",
      platform,
      threadId,
    )
    .toArray()[0];
  return row ? rowToThread(row) : null;
}

export function threadsForParent(
  sql: SqlStorage,
  platform: Platform,
  parentChannelId: string,
): BridgeThread[] {
  ensureBridge(sql);
  return sql
    .exec<ThreadRow>(
      `SELECT * FROM bridge_threads
       WHERE platform = ? AND parent_channel_id = ?
       ORDER BY created_at ASC, thread_id ASC`,
      platform,
      parentChannelId,
    )
    .toArray()
    .map(rowToThread)
    .filter((thread): thread is BridgeThread => thread !== null);
}

function upsertThreadRow(
  sql: SqlStorage,
  row: {
    platform: Platform;
    threadId: string;
    parentChannelId: string;
    peerPlatform: Platform;
    peerThreadId: string;
    peerParentChannelId: string;
    starterMessageId: string | null;
    peerStarterMessageId: string | null;
    linkGroup: string | null;
    now: number;
  },
): void {
  sql.exec(
    `INSERT INTO bridge_threads
       (platform, thread_id, parent_channel_id, peer_platform, peer_thread_id,
        peer_parent_channel_id, starter_message_id, peer_starter_message_id, link_group,
        state, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
     ON CONFLICT(platform, thread_id) DO UPDATE SET
       parent_channel_id = excluded.parent_channel_id,
       peer_platform = excluded.peer_platform,
       peer_thread_id = excluded.peer_thread_id,
       peer_parent_channel_id = excluded.peer_parent_channel_id,
       starter_message_id = excluded.starter_message_id,
       peer_starter_message_id = excluded.peer_starter_message_id,
       link_group = excluded.link_group,
       state = 'active',
       created_at = excluded.created_at`,
    row.platform,
    row.threadId,
    row.parentChannelId,
    row.peerPlatform,
    row.peerThreadId,
    row.peerParentChannelId,
    row.starterMessageId,
    row.peerStarterMessageId,
    row.linkGroup,
    row.now,
  );
}

export function saveThreadPair(sql: SqlStorage, input: BridgeThreadPairInput): void {
  ensureBridge(sql);
  const now = Date.now();
  const starterMessageId = input.starterMessageId ?? null;
  const peerStarterMessageId = input.peerStarterMessageId ?? null;
  const linkGroup = input.linkGroup ?? null;

  upsertThreadRow(sql, {
    platform: input.platform,
    threadId: input.threadId,
    parentChannelId: input.parentChannelId,
    peerPlatform: input.peerPlatform,
    peerThreadId: input.peerThreadId,
    peerParentChannelId: input.peerParentChannelId,
    starterMessageId,
    peerStarterMessageId,
    linkGroup,
    now,
  });
  upsertThreadRow(sql, {
    platform: input.peerPlatform,
    threadId: input.peerThreadId,
    parentChannelId: input.peerParentChannelId,
    peerPlatform: input.platform,
    peerThreadId: input.threadId,
    peerParentChannelId: input.parentChannelId,
    starterMessageId: peerStarterMessageId,
    peerStarterMessageId: starterMessageId,
    linkGroup,
    now,
  });
}

export function deleteThreadPair(sql: SqlStorage, platform: Platform, threadId: string): void {
  ensureBridge(sql);
  sql.exec(
    `DELETE FROM bridge_threads
     WHERE (platform = ? AND thread_id = ?)
        OR (peer_platform = ? AND peer_thread_id = ?)`,
    platform,
    threadId,
    platform,
    threadId,
  );
}

export function markThreadDeleting(sql: SqlStorage, platform: Platform, threadId: string): void {
  ensureBridge(sql);
  sql.exec(
    `UPDATE bridge_threads
     SET state = 'deleting'
     WHERE (platform = ? AND thread_id = ?)
        OR (peer_platform = ? AND peer_thread_id = ?)`,
    platform,
    threadId,
    platform,
    threadId,
  );
}

export function deleteThreadLinks(
  sql: SqlStorage,
  platform: Platform,
  threadId: string,
  peerPlatform: Platform,
  peerThreadId: string,
): void {
  ensureBridge(sql);
  const groups = sql
    .exec<{ link_group: string | null }>(
      `SELECT DISTINCT link_group FROM bridge_links
       WHERE link_group IS NOT NULL AND link_group <> ''
         AND (
           (source = ? AND source_channel_id = ?)
           OR (target = ? AND target_channel_id = ?)
           OR (source = ? AND source_channel_id = ?)
           OR (target = ? AND target_channel_id = ?)
         )`,
      platform,
      threadId,
      platform,
      threadId,
      peerPlatform,
      peerThreadId,
      peerPlatform,
      peerThreadId,
    )
    .toArray();

  for (const row of groups) {
    if (row.link_group) deleteLinkGroup(sql, row.link_group);
  }

  sql.exec(
    `DELETE FROM bridge_cursors
     WHERE (platform = ? AND channel_id = ?)
        OR (platform = ? AND channel_id = ?)`,
    platform,
    threadId,
    peerPlatform,
    peerThreadId,
  );
}

function cachedChannelMeta(
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
): BridgeChannelMeta | null {
  const row = sql
    .exec<ChannelMetaRow>(
      "SELECT * FROM bridge_channel_meta WHERE platform = ? AND channel_id = ? LIMIT 1",
      platform,
      channelId,
    )
    .toArray()[0];
  if (!row) return null;
  const rowPlatform = parsePlatform(row.platform);
  if (!rowPlatform) return null;

  return {
    platform: rowPlatform,
    channelId: row.channel_id,
    type: typeof row.type === "number" ? row.type : null,
    availableTags: parseStoredTags(row.available_tags),
    flags: typeof row.flags === "number" ? row.flags : null,
    fetchedAt: row.fetched_at,
  };
}

function parseStoredTags(value: string | null): BridgeChannelTag[] {
  if (!value) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const tags: BridgeChannelTag[] = [];
  for (const item of parsed) {
    const tag = parseTag(item);
    if (tag) tags.push(tag);
  }
  return tags;
}

function parseTag(value: unknown): BridgeChannelTag | null {
  if (!isRecord(value)) return null;
  const tag: BridgeChannelTag = {};
  if (typeof value.id === "string") tag.id = value.id;
  if (typeof value.name === "string") tag.name = value.name;
  if (typeof value.moderated === "boolean") tag.moderated = value.moderated;

  const emoji = isRecord(value.emoji) ? value.emoji : null;
  const rawEmojiId =
    typeof value.emoji_id === "string"
      ? value.emoji_id
      : emoji && typeof emoji.id === "string"
        ? emoji.id
        : typeof value.emojiId === "string"
          ? value.emojiId
          : null;
  const rawEmojiName =
    typeof value.emoji_name === "string"
      ? value.emoji_name
      : emoji && typeof emoji.name === "string"
        ? emoji.name
        : typeof value.emojiName === "string"
          ? value.emojiName
          : null;
  if (rawEmojiId !== null) tag.emojiId = rawEmojiId;
  if (rawEmojiName !== null) tag.emojiName = rawEmojiName;

  return tag;
}

function parseChannelTags(value: unknown): BridgeChannelTag[] {
  if (!Array.isArray(value)) return [];
  const tags: BridgeChannelTag[] = [];
  for (const item of value) {
    const tag = parseTag(item);
    if (tag) tags.push(tag);
  }
  return tags;
}

function parseType(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function saveChannelMeta(sql: SqlStorage, meta: BridgeChannelMeta): void {
  sql.exec(
    `INSERT INTO bridge_channel_meta (platform, channel_id, type, available_tags, flags, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(platform, channel_id) DO UPDATE SET
       type = excluded.type,
       available_tags = excluded.available_tags,
       flags = excluded.flags,
       fetched_at = excluded.fetched_at`,
    meta.platform,
    meta.channelId,
    meta.type,
    JSON.stringify(meta.availableTags),
    meta.flags,
    meta.fetchedAt,
  );
}

export async function channelMeta(
  env: BridgeEnv,
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
  options: { maxAgeMs?: number; force?: boolean } = {},
): Promise<BridgeChannelMeta | null> {
  ensureBridge(sql);
  const now = Date.now();
  const maxAgeMs = options.maxAgeMs ?? META_TTL_MS;
  const cached = cachedChannelMeta(sql, platform, channelId);
  if (cached && !options.force && now - cached.fetchedAt < maxAgeMs) return cached;

  let response: Response;
  try {
    response =
      platform === "discord"
        ? await discordGetChannel(env, channelId)
        : await fluxerGetChannel(env, channelId);
  } catch (error) {
    console.error(`bridge: ${platform} channel metadata fetch failed`, channelId, error);
    return cached;
  }

  if (!response.ok) {
    console.error(`bridge: ${platform} channel metadata ${response.status}`, channelId);
    return cached;
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    console.error(`bridge: ${platform} channel metadata malformed`, channelId, error);
    return cached;
  }
  if (!isRecord(body)) return cached;

  const meta: BridgeChannelMeta = {
    platform,
    channelId,
    type: parseType(body.type),
    availableTags: parseChannelTags(body.available_tags),
    flags: parseType(body.flags),
    fetchedAt: now,
  };
  saveChannelMeta(sql, meta);
  return meta;
}

export function isForumChannel(meta: BridgeChannelMeta | null): boolean {
  return meta !== null && meta.type !== null && FORUM_CHANNEL_TYPES.has(meta.type);
}

export function isTextChannel(meta: BridgeChannelMeta | null): boolean {
  return meta !== null && meta.type !== null && TEXT_PARENT_TYPES.has(meta.type);
}

function normalizeTagName(name: string): string {
  return name.trim().toLocaleLowerCase();
}

export function mapAppliedTags(
  sourceMeta: BridgeChannelMeta,
  targetMeta: BridgeChannelMeta,
  appliedTagIds: readonly string[] | null | undefined,
): { creationTags: string[]; moderatedTags: string[] } {
  const sourceById = new Map<string, BridgeChannelTag>();
  for (const tag of sourceMeta.availableTags) {
    if (tag.id) sourceById.set(tag.id, tag);
  }

  const targetByName = new Map<string, BridgeChannelTag>();
  for (const tag of targetMeta.availableTags) {
    if (tag.id && tag.name) targetByName.set(normalizeTagName(tag.name), tag);
  }

  const creationTags: string[] = [];
  const moderatedTags: string[] = [];
  const seen = new Set<string>();

  for (const id of appliedTagIds ?? []) {
    const source = sourceById.get(id);
    if (!source?.name) continue;
    const target = targetByName.get(normalizeTagName(source.name));
    if (!target?.id || seen.has(target.id)) continue;
    seen.add(target.id);
    if (target.moderated) moderatedTags.push(target.id);
    else creationTags.push(target.id);
  }

  while (creationTags.length + moderatedTags.length > MAX_APPLIED_TAGS) {
    if (moderatedTags.length > 0) moderatedTags.pop();
    else creationTags.pop();
  }

  return { creationTags, moderatedTags };
}

function peerChannelId(mapping: BridgeChannel, platform: Platform): string {
  return platform === "discord" ? mapping.fluxer : mapping.discord;
}

function peerPlatformFor(platform: Platform): Platform {
  return platform === "discord" ? "fluxer" : "discord";
}

export function mappingForChannel(
  env: BridgeEnv,
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
): BridgeChannel | null {
  const direct = bridgeChannel(env, platform, channelId);
  if (direct) return direct;

  const thread = threadFor(sql, platform, channelId);
  if (!thread) return null;
  if (thread.peerPlatform === platform) return null;

  const mapping = bridgeChannel(env, platform, thread.parentChannelId);
  if (!mapping) return null;
  if (peerChannelId(mapping, platform) !== thread.peerParentChannelId) return null;
  return mapping;
}

function contextForThread(
  env: BridgeEnv,
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
): BridgeContext | null {
  const thread = threadFor(sql, platform, channelId);
  if (!thread) return null;
  if (thread.state === "deleting") return null;
  if (thread.peerPlatform === platform) return null;

  const mapping = bridgeChannel(env, platform, thread.parentChannelId);
  if (!mapping) return null;
  if (mapping.threads !== true) return null;
  if (peerChannelId(mapping, platform) !== thread.peerParentChannelId) return null;

  return {
    mapping,
    sourcePlatform: platform,
    sourceChannelId: channelId,
    targetPlatform: thread.peerPlatform,
    targetChannelId: thread.peerThreadId,
    webhookChannelId: thread.peerParentChannelId,
    threadId: thread.peerThreadId,
  };
}

export async function resolveBridgeContext(
  env: BridgeEnv,
  sql: SqlStorage,
  platform: Platform,
  channelId: string,
): Promise<BridgeContext | null> {
  const direct = bridgeChannel(env, platform, channelId);
  if (direct) {
    const targetPlatform = peerPlatformFor(platform);
    const targetChannelId = peerChannelId(direct, platform);
    return {
      mapping: direct,
      sourcePlatform: platform,
      sourceChannelId: channelId,
      targetPlatform,
      targetChannelId,
      webhookChannelId: targetChannelId,
    };
  }

  const existing = contextForThread(env, sql, platform, channelId);
  if (existing) return existing;

  const pending = pendingMirrors.get(`${platform}:${channelId}`);
  if (!pending) return null;

  try {
    await pending.promise;
  } catch {
    return null;
  }
  return contextForThread(env, sql, platform, channelId);
}

// --- pending mirror claims -------------------------------------------------

type PendingMirror = {
  key: string;
  promise: Promise<void>;
  resolve: () => void;
};

const pendingMirrors = new Map<string, PendingMirror>();

function claimPendingMirror(platform: Platform, threadId: string): PendingMirror | null {
  const key = `${platform}:${threadId}`;
  if (pendingMirrors.has(key)) return null;
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  const claim: PendingMirror = { key, promise, resolve };
  pendingMirrors.set(key, claim);
  return claim;
}

function releasePendingMirror(claim: PendingMirror): void {
  claim.resolve();
  if (pendingMirrors.get(claim.key) === claim) pendingMirrors.delete(claim.key);
}

// --- self-create suppression ----------------------------------------------

type SelfCreateEntry = {
  platform: Platform;
  parentChannelId: string;
  promise: Promise<string | null>;
  settle: (threadId: string | null) => void;
};

const selfCreateGrace = new Map<string, number>();
const inFlightSelfCreates: SelfCreateEntry[] = [];

function graceActive(platform: Platform, threadId: string): boolean {
  const key = `${platform}:${threadId}`;
  const expiry = selfCreateGrace.get(key);
  if (expiry === undefined) return false;
  if (expiry <= Date.now()) {
    selfCreateGrace.delete(key);
    return false;
  }
  return true;
}

function beginSelfCreate(
  platform: Platform,
  parentChannelId: string,
): { resolve: (threadId: string | null) => void } {
  let settle!: (threadId: string | null) => void;
  const promise = new Promise<string | null>((resolve) => {
    settle = resolve;
  });
  const entry: SelfCreateEntry = { platform, parentChannelId, promise, settle };
  inFlightSelfCreates.push(entry);
  let resolved = false;

  return {
    resolve(threadId: string | null): void {
      if (resolved) return;
      resolved = true;
      if (threadId) {
        selfCreateGrace.set(`${platform}:${threadId}`, Date.now() + SELF_CREATE_GRACE_MS);
      }
      const index = inFlightSelfCreates.indexOf(entry);
      if (index >= 0) inFlightSelfCreates.splice(index, 1);
      settle(threadId);
    },
  };
}

function waitWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(null);
    }, ms);
    promise.then(
      (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export async function isSelfCreatedThread(
  platform: Platform,
  parentChannelId: string,
  threadId: string,
): Promise<boolean> {
  if (graceActive(platform, threadId)) return true;

  const pending = inFlightSelfCreates.filter(
    (entry) => entry.platform === platform && entry.parentChannelId === parentChannelId,
  );
  if (pending.length === 0) return false;

  const results = await Promise.all(
    pending.map((entry) => waitWithTimeout(entry.promise, SELF_CREATE_WAIT_MS)),
  );
  if (results.includes(threadId)) return true;
  return graceActive(platform, threadId);
}

// --- self-write suppression ------------------------------------------------

const selfWrites = new Map<string, number>();

function markSelfWrite(platform: Platform, threadId: string): void {
  const now = Date.now();
  for (const [key, expiry] of selfWrites) {
    if (expiry <= now) selfWrites.delete(key);
  }
  selfWrites.set(`${platform}:${threadId}`, now + SELF_WRITE_GRACE_MS);
}

function isSelfWrite(platform: Platform, threadId: string): boolean {
  const key = `${platform}:${threadId}`;
  const expiry = selfWrites.get(key);
  if (expiry === undefined) return false;
  if (expiry <= Date.now()) {
    selfWrites.delete(key);
    return false;
  }
  return true;
}

export function resetThreadMirrorState(): void {
  for (const claim of pendingMirrors.values()) claim.resolve();
  pendingMirrors.clear();
  for (const entry of inFlightSelfCreates) entry.settle(null);
  inFlightSelfCreates.length = 0;
  selfCreateGrace.clear();
  selfWrites.clear();
}

// --- thread creation mirroring --------------------------------------------

function threadName(name: string | null | undefined): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  return (trimmed || "Untitled").slice(0, MAX_THREAD_NAME_LENGTH);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchStarter(
  platform: Platform,
  env: BridgeEnv,
  threadId: string,
): Promise<DiscordBridgeMessage | FluxerMessage | null> {
  for (let attempt = 0; attempt < STARTER_FETCH_ATTEMPTS; attempt += 1) {
    try {
      const response =
        platform === "discord"
          ? await discordGetMessage(env, threadId, threadId)
          : await fluxerGetMessage(env, threadId, threadId);
      if (response.ok) {
        const body = (await response.json()) as unknown;
        if (isRecord(body) && typeof body.id === "string") {
          return body as unknown as DiscordBridgeMessage | FluxerMessage;
        }
        return null;
      }
    } catch {
      // retry below
    }
    if (attempt < STARTER_FETCH_ATTEMPTS - 1) await sleep(STARTER_FETCH_DELAY_MS);
  }
  return null;
}

async function mirrorForumThread(
  platform: Platform,
  thread: BridgeThreadCreate,
  mapping: BridgeChannel,
  env: BridgeEnv,
  sql: SqlStorage,
  sourceParentId: string,
  targetPlatform: Platform,
  targetParentId: string,
  sourceMeta: BridgeChannelMeta,
  targetMeta: BridgeChannelMeta,
): Promise<string> {
  const tags = mapAppliedTags(sourceMeta, targetMeta, thread.applied_tags);

  if (
    targetMeta.flags !== null &&
    (targetMeta.flags & TAG_REQUIRED_FLAG) !== 0 &&
    tags.creationTags.length === 0
  ) {
    console.error(
      `bridge: ${targetPlatform} forum ${targetParentId} requires a tag; no mapped tags for thread ${thread.id}`,
    );
    return "tag-required";
  }

  const starter = await fetchStarter(platform, env, thread.id);
  const content = starter ? formatBridgeMentions(starter.content ?? "", starter) : "";
  const { files, skipped } = await downloadFiles(
    starter ? starter.attachments : null,
    targetPlatform,
  );
  const limit = targetPlatform === "fluxer" ? FLUXER_MESSAGE_LIMIT : DISCORD_MESSAGE_LIMIT;
  let composed = starter ? composeMessageContent({ limit, content, skipped }) : DELETED_PLACEHOLDER;
  if (!starter) {
    composed = DELETED_PLACEHOLDER;
  } else if (!composed.trim() && files.length === 0) {
    composed = EMPTY_PLACEHOLDER;
  }

  const payload: Record<string, unknown> = {
    thread_name: threadName(thread.name),
  };
  if (composed) payload.content = composed;
  if (tags.creationTags.length > 0) payload.applied_tags = tags.creationTags;

  if (targetPlatform === "fluxer") {
    payload.allowed_mentions = {};
    payload.username = starter ? discordName(starter as DiscordBridgeMessage) : DELETED_USERNAME;
    if (starter) {
      payload.nonce = starter.id;
      const avatar = discordAvatar(starter as DiscordBridgeMessage);
      if (avatar) payload.avatar_url = avatar;
    }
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
  } else {
    payload.allowed_mentions = { parse: [] };
    payload.username = starter ? fluxerName(starter as FluxerMessage) : DELETED_USERNAME;
    if (starter) {
      const fluxerStarter = starter as FluxerMessage;
      if (fluxerStarter.author?.id) {
        const avatar = fluxerAvatar(fluxerStarter, env, await fluxerMediaBase(env));
        if (avatar) payload.avatar_url = avatar;
      }
    }
  }

  const webhook =
    targetPlatform === "fluxer"
      ? await fluxerWebhook(env, sql, mapping)
      : await discordWebhook(env, sql, mapping);
  if (!webhook) return "no-webhook";

  const tracker = beginSelfCreate(targetPlatform, targetParentId);
  let targetThreadId = "";
  let targetStarterId = "";
  let sentWebhook: StoredWebhook | null = null;
  try {
    const sent = await executeRelay(
      targetPlatform,
      env,
      sql,
      targetParentId,
      webhook,
      payload,
      files,
    );
    if (!sent.response.ok) {
      throw new Error(`${targetPlatform} thread webhook ${sent.response.status}`);
    }
    const created = (await sent.response.json()) as unknown;
    if (!isRecord(created) || typeof created.id !== "string" || !created.id) {
      throw new Error(`${targetPlatform} thread webhook returned no message id`);
    }
    targetStarterId = created.id;
    targetThreadId =
      typeof created.channel_id === "string" && created.channel_id
        ? created.channel_id
        : created.id;
    sentWebhook = sent.webhook;
  } finally {
    tracker.resolve(targetThreadId || null);
  }

  if (tags.moderatedTags.length > 0) {
    try {
      const response =
        targetPlatform === "discord"
          ? await discordModifyThread(env, targetThreadId, {
              applied_tags: [...tags.creationTags, ...tags.moderatedTags],
            })
          : await fluxerModifyThread(env, targetThreadId, {
              applied_tags: [...tags.creationTags, ...tags.moderatedTags],
            });
      if (!response.ok) {
        console.error(
          `bridge: ${targetPlatform} moderated tags ${response.status} for thread ${targetThreadId}`,
        );
      }
    } catch (error) {
      console.error(`bridge: ${targetPlatform} moderated tags failed`, targetThreadId, error);
    }
  }

  const sourceStarterId = starter?.id ?? thread.id;
  const reservation = reserveLink(sql, platform, sourceStarterId, targetPlatform, targetThreadId, {
    sourceChannelId: thread.id,
  });
  const linkGroup = reservation.link.linkGroup;
  if (reservation.reserved) {
    finalizeLink(sql, linkGroup, targetStarterId, sentWebhook);
  }

  saveThreadPair(sql, {
    platform,
    threadId: thread.id,
    parentChannelId: sourceParentId,
    peerPlatform: targetPlatform,
    peerThreadId: targetThreadId,
    peerParentChannelId: targetParentId,
    starterMessageId: sourceStarterId,
    peerStarterMessageId: targetStarterId,
    linkGroup,
  });

  return "relayed";
}

function isThreadAlreadyCreated(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("thread_already_created_for_message") ||
    lower.includes("already been created") ||
    lower.includes("already created")
  );
}

async function mirrorTextThread(
  platform: Platform,
  thread: BridgeThreadCreate,
  env: BridgeEnv,
  sql: SqlStorage,
  sourceParentId: string,
  targetPlatform: Platform,
  targetParentId: string,
): Promise<string> {
  const link = linkFor(sql, platform, thread.id);
  let peerStarterId: string | null = null;
  const linkGroup = link?.linkGroup ?? null;

  if (link) {
    if (
      link.source === platform &&
      link.sourceId === thread.id &&
      link.target === targetPlatform &&
      link.status === "active" &&
      link.targetMessageId
    ) {
      peerStarterId = link.targetMessageId;
    } else if (
      link.target === platform &&
      link.targetMessageId === thread.id &&
      link.source === targetPlatform &&
      link.status === "active" &&
      link.sourceId
    ) {
      peerStarterId = link.sourceId;
    }
  }

  const name = threadName(thread.name);
  const body = {
    name,
    type: thread.type === 10 ? 10 : 11,
    auto_archive_duration: 1440,
  };

  let targetThreadId: string | null = null;
  let attached = false;

  if (peerStarterId) {
    const tracker = beginSelfCreate(targetPlatform, targetParentId);
    try {
      const response =
        targetPlatform === "discord"
          ? await discordStartThreadFromMessage(env, targetParentId, peerStarterId, body)
          : await fluxerStartThreadFromMessage(env, targetParentId, peerStarterId, body);
      if (response.ok) {
        const created = (await response.json()) as unknown;
        if (isRecord(created) && typeof created.id === "string" && created.id) {
          targetThreadId = created.id;
          attached = true;
        }
      } else {
        const text = await response
          .clone()
          .text()
          .catch(() => "");
        if (isThreadAlreadyCreated(text)) {
          targetThreadId = peerStarterId;
          attached = true;
        }
      }
    } catch {
      // fall back to a standalone thread below
    } finally {
      tracker.resolve(targetThreadId);
    }
  }

  if (!targetThreadId) {
    const tracker = beginSelfCreate(targetPlatform, targetParentId);
    try {
      const response =
        targetPlatform === "discord"
          ? await discordCreateThread(env, targetParentId, body)
          : await fluxerCreateThread(env, targetParentId, body);
      if (!response.ok) {
        throw new Error(`${targetPlatform} create thread ${response.status}`);
      }
      const created = (await response.json()) as unknown;
      if (!isRecord(created) || typeof created.id !== "string" || !created.id) {
        throw new Error(`${targetPlatform} create thread returned no id`);
      }
      targetThreadId = created.id;
    } finally {
      tracker.resolve(targetThreadId);
    }
  }

  saveThreadPair(sql, {
    platform,
    threadId: thread.id,
    parentChannelId: sourceParentId,
    peerPlatform: targetPlatform,
    peerThreadId: targetThreadId,
    peerParentChannelId: targetParentId,
    starterMessageId: link ? thread.id : null,
    peerStarterMessageId: attached ? peerStarterId : null,
    linkGroup,
  });

  return "relayed";
}

export async function mirrorThreadCreate(
  platform: Platform,
  thread: BridgeThreadCreate,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  if (!thread.id || !thread.parent_id) return "no-parent";
  if (thread.type === PRIVATE_THREAD_TYPE) return "ignored";
  if (thread.newly_created !== true) return "ignored";

  const parentId = thread.parent_id;
  const mapping = bridgeChannel(env, platform, parentId);
  if (!mapping) return "unmapped";
  if (mapping.threads !== true) return "disabled";

  if (threadFor(sql, platform, thread.id)) return "duplicate";

  const claim = claimPendingMirror(platform, thread.id);
  if (!claim) return "duplicate";

  try {
    if (await isSelfCreatedThread(platform, parentId, thread.id)) return "ignored";
    if (threadFor(sql, platform, thread.id)) return "duplicate";

    const targetPlatform = peerPlatformFor(platform);
    const targetParentId = peerChannelId(mapping, platform);

    const [sourceMeta, targetMeta] = await Promise.all([
      channelMeta(env, sql, platform, parentId),
      channelMeta(env, sql, targetPlatform, targetParentId),
    ]);
    if (!sourceMeta || !targetMeta) {
      console.error(
        "bridge: thread parent metadata unavailable",
        platform,
        parentId,
        targetPlatform,
        targetParentId,
      );
      return "unmapped";
    }

    if (isForumChannel(sourceMeta) && isForumChannel(targetMeta)) {
      return await mirrorForumThread(
        platform,
        thread,
        mapping,
        env,
        sql,
        parentId,
        targetPlatform,
        targetParentId,
        sourceMeta,
        targetMeta,
      );
    }

    if (isTextChannel(sourceMeta) && isTextChannel(targetMeta)) {
      return await mirrorTextThread(
        platform,
        thread,
        env,
        sql,
        parentId,
        targetPlatform,
        targetParentId,
      );
    }

    console.error(
      "bridge: thread parents have incompatible kinds",
      platform,
      parentId,
      sourceMeta.type,
      targetPlatform,
      targetParentId,
      targetMeta.type,
    );
    return "unsupported";
  } finally {
    releasePendingMirror(claim);
  }
}

// --- thread update / delete mirroring -------------------------------------

type TargetThreadState = {
  name: string | null;
  appliedTags: string[];
  archived: boolean | null;
  locked: boolean | null;
};

function parseTargetThread(body: Record<string, unknown>): TargetThreadState {
  const metadata = isRecord(body.thread_metadata) ? body.thread_metadata : null;
  const appliedTags = Array.isArray(body.applied_tags)
    ? body.applied_tags.filter((tag): tag is string => typeof tag === "string")
    : [];

  return {
    name: typeof body.name === "string" ? body.name : null,
    appliedTags,
    archived: metadata && typeof metadata.archived === "boolean" ? metadata.archived : null,
    locked: metadata && typeof metadata.locked === "boolean" ? metadata.locked : null,
  };
}

function sameTagSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((value, index) => value === b[index]);
}

function threadPairLockKey(
  platform: Platform,
  threadId: string,
  peerPlatform: Platform,
  peerThreadId: string,
): string {
  const sides = [`${platform}:${threadId}`, `${peerPlatform}:${peerThreadId}`].sort();
  return `thread:${sides.join("|")}`;
}

export async function mirrorThreadUpdate(
  platform: Platform,
  thread: BridgeThreadUpdate,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  if (typeof thread.id !== "string" || !thread.id) return "ignored";

  const threadId = thread.id;
  const row = threadFor(sql, platform, threadId);
  if (!row) return "unmapped";
  if (row.state === "deleting") return "ignored";

  const mapping = mappingForChannel(env, sql, platform, threadId);
  if (!mapping) return "unmapped";
  if (mapping.threads !== true) return "disabled";

  if (isSelfWrite(platform, threadId)) return "ignored";

  const peerPlatform = row.peerPlatform;
  const peerThreadId = row.peerThreadId;

  let response: Response;
  try {
    response =
      peerPlatform === "discord"
        ? await discordGetChannel(env, peerThreadId)
        : await fluxerGetChannel(env, peerThreadId);
  } catch (error) {
    console.error(`bridge: ${peerPlatform} thread fetch failed`, peerThreadId, error);
    return "missing";
  }
  if (!response.ok) return "missing";

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return "missing";
  }
  if (!isRecord(body)) return "missing";

  const target = parseTargetThread(body);
  const patch: Record<string, unknown> = {};

  if (typeof thread.name === "string") {
    const name = threadName(thread.name);
    if (name !== target.name) patch.name = name;
  }

  if (Array.isArray(thread.applied_tags)) {
    const sourceTags = thread.applied_tags.filter((tag): tag is string => typeof tag === "string");
    if (sourceTags.length === 0) {
      if (!sameTagSet([], target.appliedTags)) patch.applied_tags = [];
    } else {
      const [sourceMeta, targetMeta] = await Promise.all([
        channelMeta(env, sql, platform, row.parentChannelId),
        channelMeta(env, sql, peerPlatform, row.peerParentChannelId),
      ]);

      if (!sourceMeta || !targetMeta) {
        console.error(
          "bridge: thread tag metadata unavailable",
          platform,
          row.parentChannelId,
          peerPlatform,
          row.peerParentChannelId,
        );
      } else {
        const mapped = mapAppliedTags(sourceMeta, targetMeta, sourceTags);
        const desired = [...mapped.creationTags, ...mapped.moderatedTags];
        if (desired.length === 0) {
          console.error(
            `bridge: ${platform} thread ${threadId} tags have no ${peerPlatform} match; skipping`,
          );
        } else if (!sameTagSet(desired, target.appliedTags)) {
          patch.applied_tags = desired;
        }
      }
    }
  }

  const metadata = isRecord(thread.thread_metadata) ? thread.thread_metadata : null;
  if (metadata && typeof metadata.archived === "boolean" && metadata.archived !== target.archived) {
    patch.archived = metadata.archived;
  }
  if (metadata && typeof metadata.locked === "boolean" && metadata.locked !== target.locked) {
    patch.locked = metadata.locked;
  }

  if (Object.keys(patch).length === 0) return "unchanged";

  markSelfWrite(peerPlatform, peerThreadId);
  const updated =
    peerPlatform === "discord"
      ? await discordModifyThread(env, peerThreadId, patch)
      : await fluxerModifyThread(env, peerThreadId, patch);
  if (updated.status === 404) return "missing";
  if (!updated.ok) throw new Error(`${peerPlatform} thread update ${updated.status}`);
  return "updated";
}

export async function mirrorThreadDelete(
  platform: Platform,
  thread: BridgeThreadDelete,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  if (typeof thread.id !== "string" || !thread.id) return "ignored";

  const threadId = thread.id;
  const existing = threadFor(sql, platform, threadId);
  if (!existing) return "unmapped";

  const lockKey = threadPairLockKey(
    platform,
    threadId,
    existing.peerPlatform,
    existing.peerThreadId,
  );

  return withBridgeLock(lockKey, async () => {
    const row = threadFor(sql, platform, threadId);
    if (!row) return "unmapped";

    if (row.state === "deleting") {
      deleteThreadLinks(sql, platform, threadId, row.peerPlatform, row.peerThreadId);
      deleteThreadPair(sql, platform, threadId);
      return "cleaned";
    }

    markThreadDeleting(sql, platform, threadId);

    const response =
      row.peerPlatform === "discord"
        ? await discordDeleteThread(env, row.peerThreadId)
        : await fluxerDeleteThread(env, row.peerThreadId);
    if (!response.ok && response.status !== 404) {
      throw new Error(`${row.peerPlatform} thread delete ${response.status}`);
    }

    deleteThreadLinks(sql, platform, threadId, row.peerPlatform, row.peerThreadId);
    deleteThreadPair(sql, platform, threadId);
    return "deleted";
  });
}
