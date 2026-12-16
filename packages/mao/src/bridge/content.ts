import { DEFAULT_FLUXER_MEDIA_URL, type FluxerMessage } from "../fluxer.ts";
import type {
  BridgeAttachment,
  BridgeEnv,
  BridgeFile,
  DiscordBridgeMessage,
  Platform,
} from "./types.ts";

export const MAX_FILES = 10;
export const FLUXER_MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const DISCORD_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export const FLUXER_MESSAGE_LIMIT = 4_000;
export const DISCORD_MESSAGE_LIMIT = 2_000;

export const SPOILER_ATTACHMENT_FLAG = 8;
const SPOILER_FILENAME_PREFIX = "SPOILER_";
const MAX_ATTACHMENT_DESCRIPTION = 1024;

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

// Bridge copies are posted through webhooks. Filtering on webhook_id drops
// bridge echoes and foreign webhooks while allowing ordinary bots.
export function isBridgeableDiscord(message: DiscordBridgeMessage): boolean {
  if (message.webhook_id) return false;
  return message.type == null || message.type === 0 || message.type === 19 || message.type === 21;
}

export function isBridgeableFluxer(message: FluxerMessage): boolean {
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

// Buffers at most MAX_FILES files and MAX_TOTAL_ATTACHMENT_BYTES per relay.
export async function downloadFiles(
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

function omittedNote(skipped: number): string {
  if (skipped <= 0) return "";
  return `*${skipped} attachment${skipped === 1 ? "" : "s"} omitted*`;
}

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

  const available = limit - note.length - 2;

  if (!content) {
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
