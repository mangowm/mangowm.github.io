import { listMessages as listDiscordMessages } from "../discord.ts";
import { listMessages as listFluxerMessages, type FluxerMessage } from "../fluxer.ts";
import { bridgeChannels, bridgeEnabled } from "./config.ts";
import { cursorFor, recordCursor } from "./links.ts";
import { relayDiscordCreate, relayFluxerCreate } from "./relay.ts";
import { ensureBridge } from "./schema.ts";
import type {
  BridgeCatchUpOptions,
  BridgeCatchUpResult,
  BridgeEnv,
  DiscordBridgeMessage,
  PendingBridgeCatchUp,
  Platform,
} from "./types.ts";
import { compareMessageIds, isRecord } from "./util.ts";

const MAX_PAGES = 10;
const PAGE_LIMIT = 100;
const CATCHUP_SUCCESS = new Set(["relayed", "duplicate", "ignored", "empty"]);
export const CATCHUP_CONTINUATION_DELAY_MS = 1_000;
export const CATCHUP_RETRY_BASE_MS = 1_000;
const CATCHUP_RETRY_MAX_MS = 60_000;

type CatchUpStateRow = {
  next_attempt_at: number;
  attempts: number;
};

type ListedMessage = { id: string } & Record<string, unknown>;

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

    // Start from the newest message on first sight instead of replaying history.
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
      // Malformed rate-limit bodies fall back to normal backoff.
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
