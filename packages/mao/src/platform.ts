import { DEFAULT_FLUXER_MEDIA_URL } from "./fluxer.ts";

export type Platform = "discord" | "fluxer";

export type Destination = {
  platform: Platform;
  channelId: string;
};

export type MessagingEnv = {
  DISCORD_BOT_TOKEN: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
};

const DISCORD_ID = /^\d{17,20}$/;
const FLUXER_ID = /^\d{5,22}$/;

export function isPlatform(value: unknown): value is Platform {
  return value === "discord" || value === "fluxer";
}

export function validPlatformId(platform: Platform, value: unknown): value is string {
  if (typeof value !== "string") return false;
  return (platform === "fluxer" ? FLUXER_ID : DISCORD_ID).test(value);
}

export function parseDestination(
  platformInput: unknown,
  channelId: unknown,
): { destination: Destination; error?: undefined } | { destination?: undefined; error: string } {
  if (!isPlatform(platformInput)) return { error: "invalid platform" };
  const platform = platformInput;
  if (!validPlatformId(platform, channelId)) return { error: "invalid channelId" };
  return { destination: { platform, channelId } };
}

export function platformUnavailable(platform: Platform): string {
  return platform === "discord" ? "discord unavailable" : "fluxer unavailable";
}

// Fluxer accepts an empty allowed_mentions object to suppress every mention,
// while Discord expects an explicit empty parse list.
export function normalizeMessageBody(platform: Platform, body: unknown): unknown {
  if (platform === "discord" || !isRecord(body)) return body;

  const normalized: Record<string, unknown> = { ...body };
  const mentions = normalized.allowed_mentions;
  if (isRecord(mentions) && Array.isArray(mentions.parse) && mentions.parse.length === 0) {
    normalized.allowed_mentions = {};
  }

  if (isRecord(normalized.message)) {
    normalized.message = normalizeMessageBody(platform, normalized.message);
  }

  return normalized;
}

export type AvatarUserLike = {
  id?: string;
  avatar?: string | null;
  discriminator?: string | null;
};

export type AvatarMemberLike = {
  avatar?: string | null;
  guild_id?: string | null;
  user?: AvatarUserLike | null;
};

export function defaultAvatarIndex(id?: string, discriminator?: string | null): number {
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

export function avatarUrlFor(
  platform: Platform,
  user: AvatarUserLike | null | undefined,
  mediaBase = DEFAULT_FLUXER_MEDIA_URL,
  size = 128,
): string | null {
  if (!user?.id) return null;

  if (platform === "fluxer") {
    const base = stripSlash(mediaBase);
    if (user.avatar) {
      const extension = user.avatar.startsWith("a_") ? "gif" : "webp";
      return `${base}/avatars/${user.id}/${user.avatar}.${extension}?size=${size}`;
    }
    return `${base}/embed/avatars/${defaultAvatarIndex(user.id)}.png`;
  }

  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=${size}`;
  }

  return `https://cdn.discordapp.com/embed/avatars/${defaultAvatarIndex(user.id, user.discriminator)}.png`;
}

export function memberAvatarUrlFor(
  platform: Platform,
  member: AvatarMemberLike | null | undefined,
  mediaBase = DEFAULT_FLUXER_MEDIA_URL,
  size = 128,
): string | null {
  if (!member) return null;
  const user = member.user;
  if (!user?.id) return null;

  if (member.avatar && member.guild_id) {
    if (platform === "fluxer") {
      const base = stripSlash(mediaBase);
      const extension = member.avatar.startsWith("a_") ? "gif" : "webp";
      return `${base}/guilds/${member.guild_id}/users/${user.id}/avatars/${member.avatar}.${extension}?size=${size}`;
    }

    return `https://cdn.discordapp.com/guilds/${member.guild_id}/users/${user.id}/avatars/${member.avatar}.png?size=${size}`;
  }

  return avatarUrlFor(platform, user, mediaBase, size);
}

export function hostnameOf(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

function stripSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
