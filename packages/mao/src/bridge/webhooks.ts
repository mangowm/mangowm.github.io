import {
  createWebhook as createDiscordWebhook,
  deleteWebhookMessage as deleteDiscordWebhookMessage,
  executeWebhook as executeDiscordWebhook,
  type DiscordWebhook,
} from "../discord.ts";
import {
  createWebhook as createFluxerWebhook,
  deleteWebhookMessage as deleteFluxerWebhookMessage,
  executeWebhook as executeFluxerWebhook,
  type FluxerWebhook,
} from "../fluxer.ts";
import type { BridgeChannel, BridgeEnv, BridgeFile, Platform, StoredWebhook } from "./types.ts";
import { withBridgeLock, webhookLockKey } from "./locks.ts";
import { ensureBridge } from "./schema.ts";
import { isRecord } from "./util.ts";

export function webhookFromUrl(value: string): StoredWebhook | null {
  const match = /\/webhooks\/(\d{5,22})\/([\w.-]+)/.exec(value);
  if (!match) return null;
  return { id: match[1], token: match[2] };
}

export function fluxerWebhook(
  env: BridgeEnv,
  sql: SqlStorage,
  mapping: BridgeChannel,
): Promise<FluxerWebhook | null> {
  return fluxerWebhookForChannel(env, sql, mapping.fluxer, mapping.fluxerWebhook);
}

export async function fluxerWebhookForChannel(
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

export function discordWebhook(
  env: BridgeEnv,
  sql: SqlStorage,
  mapping: BridgeChannel,
): Promise<DiscordWebhook | null> {
  return discordWebhookForChannel(env, sql, mapping.discord, mapping.discordWebhook);
}

export async function discordWebhookForChannel(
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

export async function executeRelay(
  platform: Platform,
  env: BridgeEnv,
  sql: SqlStorage,
  channelId: string,
  webhook: StoredWebhook,
  body: unknown,
  files: BridgeFile[],
  threadId?: string,
): Promise<{ response: Response; webhook: StoredWebhook }> {
  const first = await sendWebhook(platform, env, webhook, body, files, threadId);

  if (first.status !== 404) return { response: first, webhook };
  if (await isMissingReferenceResponse(first)) return { response: first, webhook };

  forgetWebhook(sql, platform, channelId);
  const replacement = await webhookFor(platform, env, sql, channelId);
  if (!replacement) return { response: first, webhook };

  return {
    response: await sendWebhook(platform, env, replacement, body, files, threadId),
    webhook: replacement,
  };
}

function sendWebhook(
  platform: Platform,
  env: BridgeEnv,
  webhook: StoredWebhook,
  body: unknown,
  files: BridgeFile[],
  threadId?: string,
): Promise<Response> {
  return platform === "discord"
    ? executeDiscordWebhook(env, webhook, body, files, true, threadId)
    : executeFluxerWebhook(env, webhook, body, files, true, threadId);
}

export function webhookFor(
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

export function deleteWebhookMessage(
  platform: Platform,
  env: BridgeEnv,
  webhook: StoredWebhook,
  messageId: string,
  threadId?: string,
): Promise<Response> {
  return platform === "discord"
    ? deleteDiscordWebhookMessage(env, webhook, messageId, threadId)
    : deleteFluxerWebhookMessage(env, webhook, messageId, threadId);
}

export async function isMissingReferenceResponse(response: Response): Promise<boolean> {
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
