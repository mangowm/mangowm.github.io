import {
  deleteMessage as deleteDiscordMessage,
  editWebhookMessage as editDiscordWebhookMessage,
} from "../discord.ts";
import {
  deleteMessage as deleteFluxerMessage,
  editWebhookMessage as editFluxerWebhookMessage,
  fluxerMediaBase,
  type FluxerMessage,
} from "../fluxer.ts";
import { bridgeChannel, bridgeChannels, bridgeEnabled } from "./config.ts";
import {
  composeMessageContent,
  DISCORD_MESSAGE_LIMIT,
  discordAvatar,
  discordName,
  downloadFiles,
  FLUXER_MESSAGE_LIMIT,
  fluxerAvatar,
  fluxerName,
  isBridgeableDiscord,
  isBridgeableFluxer,
  SPOILER_ATTACHMENT_FLAG,
} from "./content.ts";
import {
  deleteLink,
  deleteLinkGroup,
  finalizeLink,
  linkFor,
  linksForGroup,
  recordCursor,
  releaseLink,
  reserveLink,
} from "./links.ts";
import { channelLockKey, linkGroupLockKey, withBridgeLock } from "./locks.ts";
import { formatBridgeMentions } from "./mentions.ts";
import { fluxerReplyHeader, resolveFluxerReplyTarget, UNBRIDGED_REPLY_LINE } from "./replies.ts";
import type {
  BridgeChannel,
  BridgeEnv,
  BridgeFile,
  DiscordBridgeMessage,
  Link,
  Platform,
  StoredWebhook,
} from "./types.ts";
import {
  deleteWebhookMessage,
  discordWebhook,
  discordWebhookForChannel,
  executeRelay,
  fluxerWebhook,
  fluxerWebhookForChannel,
  isMissingReferenceResponse,
} from "./webhooks.ts";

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
          limit: FLUXER_MESSAGE_LIMIT,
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
        limit: DISCORD_MESSAGE_LIMIT,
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
      // Fluxer's webhook edit schema accepts only content, embeds, flags and
      // allowed_mentions, so existing target attachments stay untouched.
      ({ skipped } = await downloadFiles(message.attachments, "fluxer"));
    }
    const mapping = mappingForFluxerTarget(env, message.channel_id, link);
    const replyId = message.message_reference?.message_id;
    const replyFallback = Boolean(replyId && !resolveFluxerReplyTarget(sql, replyId, mapping));
    const clipped = composeMessageContent({
      limit: FLUXER_MESSAGE_LIMIT,
      content,
      header: replyFallback ? UNBRIDGED_REPLY_LINE : "",
      skipped,
    });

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

    const mapping = mappingForDiscordTarget(env, message.channel_id, link);

    const content = formatBridgeMentions(message.content ?? "", message);
    let files: BridgeFile[] = [];
    let skipped = 0;
    if (message.attachments !== undefined && message.attachments !== null) {
      ({ files, skipped } = await downloadFiles(message.attachments, "discord"));
    }

    const replyId = message.message_reference?.message_id;
    const replyHeader = replyId ? await fluxerReplyHeader(message, replyId, env, sql, mapping) : "";
    const clipped = composeMessageContent({
      limit: DISCORD_MESSAGE_LIMIT,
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

function mappingForDiscordTarget(
  env: BridgeEnv,
  sourceChannelId: string | null | undefined,
  link: Link,
): BridgeChannel {
  return (
    bridgeChannel(env, "fluxer", sourceChannelId ?? "") ??
    bridgeChannels(env).find((channel) => channel.discord === link.targetChannelId) ?? {
      discord: link.targetChannelId,
      fluxer: sourceChannelId ?? "",
    }
  );
}

function mappingForFluxerTarget(
  env: BridgeEnv,
  sourceChannelId: string | null | undefined,
  link: Link,
): BridgeChannel {
  return (
    bridgeChannel(env, "discord", sourceChannelId ?? "") ??
    bridgeChannels(env).find((channel) => channel.fluxer === link.targetChannelId) ?? {
      discord: sourceChannelId ?? "",
      fluxer: link.targetChannelId,
    }
  );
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
