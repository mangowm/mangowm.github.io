import { getMessage as getFluxerMessage, type FluxerMessage } from "../fluxer.ts";
import { clip, fluxerName } from "./content.ts";
import { linkGroupFor, linksForGroup } from "./links.ts";
import { formatBridgeMentions, sanitizeReplyText } from "./mentions.ts";
import type { BridgeChannel, BridgeEnv } from "./types.ts";
import { isRecord } from "./util.ts";

export const UNBRIDGED_REPLY_LINE = "-# Unbridged message";

type ResolvedReplyTarget = { channelId: string; messageId: string };

export function resolveFluxerReplyTarget(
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

export function resolveDiscordReplyTarget(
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

export async function fluxerReplyHeader(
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

function escapeLinkLabel(value: string): string {
  return value.replace(/[\\[\]]/g, (char) => `\\${char}`);
}

function fluxerMessageUrl(message: FluxerMessage, fallbackChannelId?: string): string | null {
  const channelId = message.channel_id ?? fallbackChannelId;
  if (!message.guild_id || !channelId || !message.id) return null;
  return `https://fluxer.com/channels/${encodeURIComponent(message.guild_id)}/${encodeURIComponent(channelId)}/${encodeURIComponent(message.id)}`;
}
