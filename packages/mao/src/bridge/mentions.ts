import type { BridgeMentionMetadata, BridgeMentionUser } from "./types.ts";
import { clip } from "./content.ts";

const MENTION_NAME_LIMIT = 32;
const MENTION_FALLBACKS = {
  user: "@user",
  role: "@role",
  channel: "#channel",
} as const;

// The first alternative captures code spans so mention and ping rewriting skips them.
const MENTION_TOKEN_PATTERN =
  /(```[\s\S]*?```|`[^`\n]*`)|<@!?(\d+)>|<@&(\d+)>|<#(\d+)>|@(everyone|here)/gi;

export function sanitizePingText(value: string): string {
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
    .replace(/<@!?\d+>/g, MENTION_FALLBACKS.user)
    .replace(/<@&\d+>/g, MENTION_FALLBACKS.role)
    .replace(/<#\d+>/g, MENTION_FALLBACKS.channel);
  return clip(withoutTokens, MENTION_NAME_LIMIT);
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
    MENTION_TOKEN_PATTERN,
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
          MENTION_FALLBACKS.user,
        );
      }
      if (roleId) {
        return mentionLabel("@", roles.get(roleId), MENTION_FALLBACKS.role);
      }
      if (channelId) {
        return mentionLabel("#", channels.get(channelId), MENTION_FALLBACKS.channel);
      }
      if (ping) return `@\u200b${ping}`;
      return match;
    },
  );
}

export function sanitizeReplyText(value: string): string {
  return sanitizePingText(value)
    .replace(/<@!?\d+>/g, MENTION_FALLBACKS.user)
    .replace(/<@&\d+>/g, MENTION_FALLBACKS.role)
    .replace(/<#\d+>/g, MENTION_FALLBACKS.channel);
}
