import {
  deleteMessage as deleteDiscordMessage,
  edit as editDiscordMessage,
  editFiles as editDiscordMessageFiles,
  editWebhookMessage as editDiscordWebhookMessage,
  post as postDiscordMessage,
  postFiles as postDiscordMessageFiles,
} from "../discord.ts";
import {
  deleteMessage as deleteFluxerMessage,
  editWebhookMessage as editFluxerWebhookMessage,
  fluxerMediaBase,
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
import {
  fluxerReplyHeader,
  resolveDiscordReplyTarget,
  resolveFluxerReplyTarget,
  UNBRIDGED_REPLY_LINE,
} from "./replies.ts";
import { ensureBridge } from "./schema.ts";
import { mappingForChannel, resolveBridgeContext, threadFor } from "./threads.ts";
import type {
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

  const context = await resolveBridgeContext(env, sql, "discord", channelId);
  if (!context) return "unmapped";

  if (!isBridgeableDiscord(message) || isOwnBotMessage(sql, "discord", message.author?.id)) {
    recordCursor(sql, "discord", channelId, message.id);
    return "ignored";
  }

  return withBridgeLock(
    channelLockKey(context.targetPlatform, context.targetChannelId),
    async () => {
      const reservation = reserveLink(
        sql,
        "discord",
        message.id,
        context.targetPlatform,
        context.targetChannelId,
        {
          sourceChannelId: channelId,
        },
      );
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

        const webhook = await fluxerWebhook(env, sql, context.mapping);
        if (!webhook) return "no-webhook";

        const payload: Record<string, unknown> = {
          allowed_mentions: {},
          nonce: message.id,
          username: discordName(message),
        };

        const replyId = message.message_reference?.message_id;
        const replyTarget = replyId
          ? resolveFluxerReplyTarget(sql, replyId, context.mapping, {
              sourceChannelId: channelId,
              targetChannelId: context.targetChannelId,
            })
          : null;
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

        let sent = await executeRelay(
          "fluxer",
          env,
          sql,
          context.webhookChannelId,
          webhook,
          payload,
          files,
          context.threadId,
        );
        if (
          !sent.response.ok &&
          payload.message_reference &&
          (await isMissingReferenceResponse(sent.response))
        ) {
          delete payload.message_reference;
          const retryContent = contentFor(true);
          if (retryContent) payload.content = retryContent;
          else delete payload.content;
          sent = await executeRelay(
            "fluxer",
            env,
            sql,
            context.webhookChannelId,
            sent.webhook,
            payload,
            files,
            context.threadId,
          );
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
    },
  );
}

export async function relayFluxerCreate(
  message: FluxerMessage,
  env: BridgeEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!bridgeEnabled(env)) return "disabled";
  if (!message.channel_id) return "no-channel";
  const channelId = message.channel_id;

  const context = await resolveBridgeContext(env, sql, "fluxer", channelId);
  if (!context) return "unmapped";

  if (!isBridgeableFluxer(message) || isOwnBotMessage(sql, "fluxer", message.author?.id)) {
    recordCursor(sql, "fluxer", channelId, message.id);
    return "ignored";
  }

  return withBridgeLock(
    channelLockKey(context.targetPlatform, context.targetChannelId),
    async () => {
      const reservation = reserveLink(
        sql,
        "fluxer",
        message.id,
        context.targetPlatform,
        context.targetChannelId,
        {
          sourceChannelId: channelId,
        },
      );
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

        const replyId = message.message_reference?.message_id;
        const replyTarget = replyId
          ? resolveDiscordReplyTarget(sql, replyId, context.mapping, {
              sourceChannelId: channelId,
              targetChannelId: context.targetChannelId,
            })
          : null;

        if (replyTarget) {
          const repliedId = await sendBotReply(
            env,
            { channelId: context.targetChannelId, messageId: replyTarget.messageId },
            message,
            { content, files, skipped },
          );
          if (repliedId) {
            if (!finalizeLink(sql, linkGroup, repliedId, null)) {
              throw new Error("bridge link reservation expired");
            }
            recordCursor(sql, "fluxer", channelId, message.id);
            return "relayed";
          }
        }

        const webhook = await discordWebhook(env, sql, context.mapping);
        if (!webhook) return "no-webhook";

        const payload: Record<string, unknown> = {
          allowed_mentions: { parse: [] },
          username: fluxerName(message),
        };

        const replyHeader = replyId
          ? await fluxerReplyHeader(message, replyId, env, sql, context.mapping, {
              sourceChannelId: channelId,
              targetChannelId: context.targetChannelId,
            })
          : "";
        const clipped = composeMessageContent({
          limit: DISCORD_MESSAGE_LIMIT,
          content,
          header: replyHeader,
          skipped,
        });
        if (clipped) payload.content = clipped;
        if (files.length > 0) payload.attachments = discordAttachmentRequests(files);

        const avatar = message.author?.id
          ? fluxerAvatar(message, env, await fluxerMediaBase(env))
          : null;
        if (avatar) payload.avatar_url = avatar;

        const sent = await executeRelay(
          "discord",
          env,
          sql,
          context.webhookChannelId,
          webhook,
          payload,
          files,
          context.threadId,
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
    },
  );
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

    const targetThread = threadFor(sql, link.target, link.targetChannelId);
    const threadId = targetThread ? link.targetChannelId : undefined;
    const webhookChannelId = targetThread?.parentChannelId ?? link.targetChannelId;
    const webhook = link.webhook ?? (await fluxerWebhookForChannel(env, sql, webhookChannelId));
    if (!webhook) return "no-webhook";

    const content = formatBridgeMentions(message.content ?? "", message);
    let skipped = 0;
    if (message.attachments !== undefined && message.attachments !== null) {
      // Fluxer's webhook edit schema accepts only content, embeds, flags and
      // allowed_mentions, so existing target attachments stay untouched.
      ({ skipped } = await downloadFiles(message.attachments, "fluxer"));
    }
    const mapping = mappingForChannel(env, sql, "discord", message.channel_id ?? "") ??
      mappingForChannel(env, sql, "fluxer", link.targetChannelId) ?? {
        discord: message.channel_id ?? "",
        fluxer: link.targetChannelId,
      };
    const sourceChannelId = message.channel_id ?? targetThread?.peerThreadId ?? mapping.discord;
    const replyId = message.message_reference?.message_id;
    const replyFallback = Boolean(
      replyId &&
      !resolveFluxerReplyTarget(sql, replyId, mapping, {
        sourceChannelId,
        targetChannelId: link.targetChannelId,
      }),
    );
    const clipped = composeMessageContent({
      limit: FLUXER_MESSAGE_LIMIT,
      content,
      header: replyFallback ? UNBRIDGED_REPLY_LINE : "",
      skipped,
    });

    const response = await editFluxerWebhookMessage(
      env,
      webhook,
      link.targetMessageId,
      {
        content: clipped,
        allowed_mentions: {},
      },
      threadId,
    );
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

    const content = formatBridgeMentions(message.content ?? "", message);
    let files: BridgeFile[] = [];
    let skipped = 0;
    const attachmentsProvided = message.attachments !== undefined && message.attachments !== null;
    if (attachmentsProvided) {
      ({ files, skipped } = await downloadFiles(message.attachments, "discord"));
    }

    if (!link.webhook) {
      const payload: Record<string, unknown> = {
        embeds: [await botReplyEmbed(env, message, content, skipped)],
        allowed_mentions: { parse: [] },
      };
      if (attachmentsProvided) payload.attachments = discordAttachmentRequests(files);

      const response =
        files.length > 0
          ? await editDiscordMessageFiles(
              env,
              link.targetChannelId,
              link.targetMessageId,
              payload,
              files,
            )
          : await editDiscordMessage(env, link.targetChannelId, link.targetMessageId, payload);
      if (response.status === 404) {
        deleteLink(sql, "fluxer", message.id);
        return "missing";
      }
      if (!response.ok) throw new Error(`discord edit ${response.status}`);
      return "edited";
    }

    const targetThread = threadFor(sql, link.target, link.targetChannelId);
    const threadId = targetThread ? link.targetChannelId : undefined;
    const webhook = link.webhook;

    const mapping = mappingForChannel(env, sql, "fluxer", message.channel_id ?? "") ??
      mappingForChannel(env, sql, "discord", link.targetChannelId) ?? {
        discord: link.targetChannelId,
        fluxer: message.channel_id ?? "",
      };
    const sourceChannelId = message.channel_id ?? targetThread?.peerThreadId ?? mapping.fluxer;

    const replyId = message.message_reference?.message_id;
    const replyHeader = replyId
      ? await fluxerReplyHeader(message, replyId, env, sql, mapping, {
          sourceChannelId,
          targetChannelId: link.targetChannelId,
        })
      : "";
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
    if (attachmentsProvided) payload.attachments = discordAttachmentRequests(files);

    const response = await editDiscordWebhookMessage(
      env,
      webhook,
      link.targetMessageId,
      payload,
      files,
      threadId,
    );
    if (response.status === 404) {
      deleteLink(sql, "fluxer", message.id);
      return "missing";
    }
    if (!response.ok) throw new Error(`discord edit ${response.status}`);
    return "edited";
  });
}

async function sendBotReply(
  env: BridgeEnv,
  target: { channelId: string; messageId: string },
  message: FluxerMessage,
  relay: { content: string; files: BridgeFile[]; skipped: number },
): Promise<string | null> {
  const payload: Record<string, unknown> = {
    allowed_mentions: { parse: [], replied_user: true },
    message_reference: { message_id: target.messageId },
    embeds: [await botReplyEmbed(env, message, relay.content, relay.skipped)],
  };
  if (relay.files.length > 0) payload.attachments = discordAttachmentRequests(relay.files);

  const response =
    relay.files.length > 0
      ? await postDiscordMessageFiles(env, target.channelId, payload, relay.files)
      : await postDiscordMessage(env, target.channelId, payload);

  if (!response.ok) {
    if (canQuoteInstead(response.status)) return null;
    throw new Error(`discord reply ${response.status}`);
  }

  const created = (await response.json()) as { id?: unknown };
  if (typeof created.id !== "string") throw new Error("discord reply returned no message id");
  return created.id;
}

const BRIDGE_EMBED_COLOR = 0x5865f2;
const DISCORD_EMBED_DESCRIPTION_LIMIT = 4_096;

async function botReplyEmbed(
  env: BridgeEnv,
  message: FluxerMessage,
  content: string,
  skipped: number,
): Promise<Record<string, unknown>> {
  const author: Record<string, unknown> = { name: fluxerName(message) };
  if (message.author?.id) {
    const avatar = fluxerAvatar(message, env, await fluxerMediaBase(env));
    if (avatar) author.icon_url = avatar;
  }

  const description = composeMessageContent({
    limit: DISCORD_EMBED_DESCRIPTION_LIMIT,
    content,
    skipped,
  });

  return {
    author,
    color: BRIDGE_EMBED_COLOR,
    ...(description ? { description } : {}),
  };
}

function canQuoteInstead(status: number): boolean {
  return status === 400 || status === 403 || status === 404 || status === 422;
}

type DiscordAttachmentRequest = {
  id: number;
  filename: string;
  description?: string;
};

function discordAttachmentRequests(files: BridgeFile[]): DiscordAttachmentRequest[] {
  return files.map((file, id) => ({
    id,
    filename: file.filename,
    ...(file.description ? { description: file.description } : {}),
  }));
}

function isOwnBotMessage(
  sql: SqlStorage,
  platform: Platform,
  authorId: string | null | undefined,
): boolean {
  if (!authorId) return false;
  ensureBridge(sql);
  const row = sql
    .exec<{ value: string }>(
      "SELECT value FROM bridge_meta WHERE key = ?",
      `bot_user_id:${platform}`,
    )
    .toArray()[0];
  return Boolean(row?.value && row.value === authorId);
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
      threadId?: string;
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
          const targetThread = threadFor(sql, item.target, item.targetChannelId);
          const threadId = targetThread ? item.targetChannelId : undefined;
          deletions.push({
            kind: "webhook",
            platform: item.target,
            channelId: item.targetChannelId,
            webhook: item.webhook,
            messageId: item.targetMessageId,
            ...(threadId ? { threadId } : {}),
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
        const channelId = sourceChannelIdFor(env, sql, item);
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
                deletion.threadId,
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

function sourceChannelIdFor(env: BridgeEnv, sql: SqlStorage, link: Link): string | null {
  if (link.sourceChannelId) return link.sourceChannelId;
  const thread = threadFor(sql, link.target, link.targetChannelId);
  if (thread && thread.peerPlatform === link.source) return thread.peerThreadId;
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
