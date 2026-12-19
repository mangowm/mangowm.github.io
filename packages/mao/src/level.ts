import { cardAttachment, memberAvatarUrl, postCard } from "./card.ts";
import { fluxerMediaBase } from "./fluxer.ts";
import { roleChanges, tierFor, tiersFromEnv, type Tier, type TierEnv } from "./levelroles.ts";
import type { MessagingEnv, Platform } from "./platform.ts";
import { applyRole } from "./roles.ts";
import { levelFromXp } from "./xp.ts";

export const LEVEL_COLOR = 0xffba1d;
const XP_MIN = 15;
const XP_MAX = 40;
const XP_COOLDOWN = 60_000;
const MESSAGE_TYPES = new Set([0, 19, 21]);
const REACTION_XP = 25;
const REACTION_COOLDOWN = 300_000;

export type LevelEnv = TierEnv & {
  DISCORD_BOT_TOKEN: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
  LEVEL_CHANNEL_ID?: string;
  FLUXER_LEVEL_CHANNEL_ID?: string;
};

type LevelAuthor = {
  id: string;
  username?: string | null;
  global_name?: string | null;
  avatar?: string | null;
  discriminator?: string | null;
  bot?: boolean;
};

type LevelMember = {
  nick?: string | null;
  avatar?: string | null;
  roles?: unknown;
};

export type LevelMessage = {
  guild_id?: string | null;
  channel_id?: string | null;
  type?: number | null;
  webhook_id?: string | null;
  content?: string | null;
  attachments?: unknown[] | null;
  author: LevelAuthor;
  member?: LevelMember | null;
};

type ReactionUser = {
  id?: string;
  username?: string | null;
  global_name?: string | null;
  avatar?: string | null;
  discriminator?: string | null;
  bot?: boolean;
};

export type Reaction = {
  guild_id?: string | null;
  channel_id?: string | null;
  message_id?: string | null;
  user_id?: string | null;
  emoji?: { name?: string | null; id?: string | null } | null;
  member?: { nick?: string | null; roles?: unknown; user: ReactionUser } | null;
};

export type RestoreMember = {
  guild_id: string;
  roles?: unknown;
  user?: { id?: string; bot?: boolean } | null;
};

export type LevelOptions = {
  tier?: Tier | { name: string } | null;
  earned?: boolean;
  rank?: number | null;
  platform?: Platform;
  mediaBase?: string;
};

type XpColumn = "last_xp_at" | "last_reaction_at";
type XpRow = { xp: number; last_xp_at: number; last_reaction_at: number };

export type Award = {
  level: number;
  xp: number;
  rank: number;
};

const LEVELS_TABLE = `CREATE TABLE IF NOT EXISTS levels (
  platform TEXT NOT NULL DEFAULT 'discord',
  user_id TEXT NOT NULL,
  xp INTEGER NOT NULL,
  last_xp_at INTEGER NOT NULL,
  last_reaction_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (platform, user_id)
) WITHOUT ROWID`;

const MIGRATION_TABLE = `CREATE TABLE IF NOT EXISTS levels_platform_migration (
  platform TEXT NOT NULL DEFAULT 'discord',
  user_id TEXT NOT NULL,
  xp INTEGER NOT NULL,
  last_xp_at INTEGER NOT NULL,
  last_reaction_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (platform, user_id)
) WITHOUT ROWID`;

export function ensureLevels(sql: SqlStorage): void {
  const table = sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'levels'",
    )
    .toArray()[0];
  if (!table) {
    sql.exec(LEVELS_TABLE);
    return;
  }

  const columns = sql.exec<{ name: string; pk: number }>("PRAGMA table_info(levels)").toArray();
  if (!columns.some((column) => column.name === "last_reaction_at")) {
    sql.exec("ALTER TABLE levels ADD COLUMN last_reaction_at INTEGER NOT NULL DEFAULT 0");
  }

  const primary = columns.filter((column) => Number(column.pk) > 0).map((column) => column.name);
  if (primary.includes("platform") && primary.includes("user_id")) return;

  const hasPlatform = columns.some((column) => column.name === "platform");
  sql.exec(MIGRATION_TABLE);
  sql.exec(
    `INSERT OR REPLACE INTO levels_platform_migration
       (platform, user_id, xp, last_xp_at, last_reaction_at)
     SELECT ${hasPlatform ? "COALESCE(platform, 'discord')" : "'discord'"}, user_id, xp, last_xp_at,
            COALESCE(last_reaction_at, 0)
     FROM levels`,
  );
  sql.exec("DROP TABLE levels");
  sql.exec("ALTER TABLE levels_platform_migration RENAME TO levels");
}

function levelName(message: LevelMessage): string | null | undefined {
  return message.member?.nick || message.author.global_name || message.author.username;
}

export function levelProps(
  message: LevelMessage,
  level: number,
  { tier = null, earned = false, rank = null, platform = "discord", mediaBase }: LevelOptions = {},
) {
  const label = tier ? (earned ? `Earned ${tier.name}` : tier.name) : null;
  const subtitle = [label, rank ? `Rank #${rank}` : null].filter(Boolean).join(" · ");

  return {
    eyebrow: "Level up",
    title: `${levelName(message)} reached level ${level}`,
    ...(subtitle ? { subtitle } : {}),
    avatar: memberAvatarUrl(
      {
        ...message.member,
        guild_id: message.guild_id,
        user: message.author,
      },
      { platform, mediaBase },
    ),
  };
}

export function levelBody(
  message: LevelMessage,
  level: number,
  hasCard: boolean,
  { tier = null, earned = false, rank = null }: LevelOptions = {},
):
  | { embeds: { color: number; description: string }[]; content?: undefined }
  | { content: string; embeds?: undefined } {
  const parts = [`${levelName(message)} reached level ${level}`];
  if (tier) parts.push(earned ? `earned ${tier.name}` : tier.name);
  if (rank) parts.push(`rank #${rank}`);
  const detail = parts.join(" · ");

  if (hasCard) return { embeds: [{ color: LEVEL_COLOR, description: detail }] };
  return { content: detail };
}

export async function messageXp(
  message: LevelMessage,
  env: LevelEnv,
  sql: SqlStorage,
  platform: Platform = "discord",
): Promise<string> {
  if (!eligibleMessage(message)) return "ignored";

  const xp = XP_MIN + Math.floor(Math.random() * (XP_MAX - XP_MIN + 1));
  const result = awardXp(sql, platform, message.author.id, xp, "last_xp_at", XP_COOLDOWN);
  if (!result) return "no-level";

  const configured = platform === "fluxer" ? env.FLUXER_LEVEL_CHANNEL_ID : env.LEVEL_CHANNEL_ID;
  return announce(env, platform, configured || message.channel_id, message, result);
}

export async function reactionXp(
  reaction: Reaction,
  env: LevelEnv,
  sql: SqlStorage,
  platform: Platform = "discord",
): Promise<string> {
  if (!eligibleReaction(reaction)) return "ignored";

  const result = awardXp(
    sql,
    platform,
    reaction.user_id,
    REACTION_XP,
    "last_reaction_at",
    REACTION_COOLDOWN,
  );
  if (!result) return "no-level";

  const message: LevelMessage & { guild_id: string } = {
    guild_id: reaction.guild_id,
    channel_id: reaction.channel_id,
    member: reaction.member,
    author: { ...reaction.member.user, id: reaction.user_id },
  };

  const configured = platform === "fluxer" ? env.FLUXER_LEVEL_CHANNEL_ID : env.LEVEL_CHANNEL_ID;
  return announce(env, platform, configured || reaction.channel_id, message, result);
}

async function syncLevelRole(
  env: LevelEnv,
  {
    guildId,
    userId,
    memberRoles,
    level,
    platform,
  }: {
    guildId: string;
    userId: string;
    memberRoles: unknown;
    level: number;
    platform: Platform;
  },
): Promise<{ tier: Tier | null; earned: boolean } | null> {
  const tiers = tiersFromEnv(env, platform);
  const earned = tierFor(level, tiers);
  if (!earned) return null;

  if (platform === "fluxer" && !env.FLUXER_BOT_TOKEN) {
    console.warn(
      "level roles: skipping Fluxer role sync because FLUXER_BOT_TOKEN is not configured",
    );
    return null;
  }

  const { add, remove, target } = roleChanges(memberRoles, earned, tiers);
  const reason = `Level ${level} reward`;

  for (const roleId of add) {
    const result = await applyRole(env, {
      guildId,
      userId,
      roleId,
      action: "add",
      reason,
      platform,
    });
    if (result.error !== undefined) {
      if (platform === "fluxer") {
        console.warn("level roles: Fluxer role update skipped", result.error);
      }
      return { tier: target, earned: false };
    }
  }

  if (!target) return { tier: null, earned: false };

  for (const roleId of remove) {
    const result = await applyRole(env, {
      guildId,
      userId,
      roleId,
      action: "remove",
      reason,
      platform,
    });
    if (result.error !== undefined && platform === "fluxer") {
      console.warn("level roles: Fluxer role removal skipped", result.error);
    }
  }

  return { tier: target, earned: add.includes(target.roleId) };
}

export async function restoreLevelRole(
  member: RestoreMember | null | undefined,
  env: LevelEnv,
  sql: SqlStorage,
  platform: Platform = "discord",
) {
  if (!member?.user?.id || member.user.bot) return null;

  ensureLevels(sql);
  const row = sql
    .exec<{ xp: number }>(
      "SELECT xp FROM levels WHERE platform = ? AND user_id = ?",
      platform,
      member.user.id,
    )
    .toArray()[0];
  if (!row) return null;

  return syncLevelRole(env, {
    guildId: member.guild_id,
    userId: member.user.id,
    memberRoles: member.roles,
    level: levelFromXp(row.xp),
    platform,
  });
}

async function announce(
  env: LevelEnv,
  platform: Platform,
  channelId: string | null | undefined,
  message: LevelMessage & { guild_id: string },
  result: Award,
): Promise<string> {
  let tier: Tier | null = null;
  let earned = false;
  try {
    const synced = await syncLevelRole(env, {
      guildId: message.guild_id,
      userId: message.author.id,
      memberRoles: message.member?.roles,
      level: result.level,
      platform,
    });
    tier = synced?.tier ?? null;
    earned = synced?.earned ?? false;
  } catch (error) {
    console.error("level role failed", error);
  }

  if (!channelId) return "no-channel";

  const mediaBase = platform === "fluxer" ? await fluxerMediaBase(env) : undefined;
  const options: LevelOptions = {
    tier,
    earned,
    rank: result.rank,
    platform,
    ...(mediaBase ? { mediaBase } : {}),
  };
  const card = await cardAttachment(
    levelProps(message, result.level, options),
    mediaBase ? { mediaBase } : {},
  );
  const body = levelBody(message, result.level, Boolean(card), {
    tier,
    earned,
    rank: result.rank,
  });
  const response = await postCard(env as MessagingEnv, { platform, channelId }, body, card);

  return response.ok ? "posted" : `post ${response.status}`;
}

function eligibleMessage(
  message: LevelMessage,
): message is LevelMessage & { guild_id: string; author: LevelAuthor } {
  return Boolean(
    message.guild_id &&
    !message.author?.bot &&
    !message.webhook_id &&
    MESSAGE_TYPES.has(message.type ?? 0) &&
    (message.content?.trim() || message.attachments?.length),
  );
}

function eligibleReaction(
  reaction: Reaction,
): reaction is Reaction & { guild_id: string; user_id: string; member: { user: ReactionUser } } {
  return Boolean(
    reaction.guild_id && reaction.user_id && reaction.member?.user && !reaction.member.user.bot,
  );
}

function awardXp(
  sql: SqlStorage,
  platform: Platform,
  userId: string,
  xp: number,
  column: XpColumn,
  cooldown: number,
): Award | null {
  ensureLevels(sql);
  const row = sql
    .exec<XpRow>(
      "SELECT xp, last_xp_at, last_reaction_at FROM levels WHERE platform = ? AND user_id = ?",
      platform,
      userId,
    )
    .toArray()[0];

  const now = Date.now();
  if (row && now - row[column] < cooldown) return null;

  const before = row?.xp ?? 0;
  const after = before + xp;
  const level = levelFromXp(after);

  sql.exec(
    `INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(platform, user_id) DO UPDATE SET
       xp = excluded.xp,
       ${column} = excluded.${column}`,
    platform,
    userId,
    after,
    column === "last_xp_at" ? now : 0,
    column === "last_reaction_at" ? now : 0,
  );

  if (level <= levelFromXp(before)) return null;

  return { level, xp: after, rank: rankFor(sql, platform, after, userId) };
}

function rankFor(sql: SqlStorage, platform: Platform, xp: number, userId: string): number {
  const row = sql
    .exec<{ ahead: number }>(
      `SELECT COUNT(*) AS ahead FROM levels
       WHERE platform = ? AND (xp > ? OR (xp = ? AND user_id < ?))`,
      platform,
      xp,
      xp,
      userId,
    )
    .toArray()[0];

  return Number(row?.ahead ?? 0) + 1;
}
