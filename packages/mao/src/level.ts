import { cardAttachment, memberAvatarUrl, postCard } from "./card.ts";
import { roleChanges, tierFor, tiersFromEnv, type Tier, type TierEnv } from "./levelroles.ts";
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
  LEVEL_CHANNEL_ID?: string;
};

type LevelAuthor = {
  id: string;
  username?: string | null;
  global_name?: string | null;
  bot?: boolean;
};

type LevelMember = {
  nick?: string | null;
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
  bot?: boolean;
};

export type Reaction = {
  guild_id?: string | null;
  channel_id?: string | null;
  user_id?: string | null;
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
};

type XpColumn = "last_xp_at" | "last_reaction_at";
type XpRow = { xp: number; last_xp_at: number; last_reaction_at: number };

export type Award = {
  level: number;
  xp: number;
  rank: number;
};

export function ensureLevels(sql: SqlStorage): void {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS levels (
      user_id TEXT PRIMARY KEY,
      xp INTEGER NOT NULL,
      last_xp_at INTEGER NOT NULL,
      last_reaction_at INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID`,
  );

  const columns = sql.exec<{ name: string }>("PRAGMA table_info(levels)").toArray();
  if (!columns.some((column) => column.name === "last_reaction_at")) {
    sql.exec("ALTER TABLE levels ADD COLUMN last_reaction_at INTEGER NOT NULL DEFAULT 0");
  }
}

function levelName(message: LevelMessage): string | null | undefined {
  return message.member?.nick || message.author.global_name || message.author.username;
}

export function levelProps(
  message: LevelMessage,
  level: number,
  { tier = null, earned = false, rank = null }: LevelOptions = {},
) {
  const label = tier ? (earned ? `Earned ${tier.name}` : tier.name) : null;
  const subtitle = [label, rank ? `Rank #${rank}` : null].filter(Boolean).join(" · ");

  return {
    eyebrow: "Level up",
    title: `${levelName(message)} reached level ${level}`,
    ...(subtitle ? { subtitle } : {}),
    avatar: memberAvatarUrl({
      ...message.member,
      guild_id: message.guild_id,
      user: message.author,
    }),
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
): Promise<string> {
  if (!eligibleMessage(message)) return "ignored";

  const xp = XP_MIN + Math.floor(Math.random() * (XP_MAX - XP_MIN + 1));
  const result = awardXp(sql, message.author.id, xp, "last_xp_at", XP_COOLDOWN);
  if (!result) return "no-level";

  return announce(env, env.LEVEL_CHANNEL_ID || message.channel_id, message, result);
}

export async function reactionXp(
  reaction: Reaction,
  env: LevelEnv,
  sql: SqlStorage,
): Promise<string> {
  if (!eligibleReaction(reaction)) return "ignored";

  const result = awardXp(sql, reaction.user_id, REACTION_XP, "last_reaction_at", REACTION_COOLDOWN);
  if (!result) return "no-level";

  const message: LevelMessage & { guild_id: string } = {
    guild_id: reaction.guild_id,
    channel_id: reaction.channel_id,
    member: reaction.member,
    author: { ...reaction.member.user, id: reaction.user_id },
  };

  return announce(env, env.LEVEL_CHANNEL_ID || reaction.channel_id, message, result);
}

async function syncLevelRole(
  env: LevelEnv,
  {
    guildId,
    userId,
    memberRoles,
    level,
  }: { guildId: string; userId: string; memberRoles: unknown; level: number },
): Promise<{ tier: Tier | null; earned: boolean } | null> {
  const tiers = tiersFromEnv(env);
  const earned = tierFor(level, tiers);
  if (!earned) return null;

  const { add, remove, target } = roleChanges(memberRoles, earned, tiers);
  const reason = `Level ${level} reward`;

  for (const roleId of add) {
    const result = await applyRole(env, { guildId, userId, roleId, action: "add", reason });
    if (result.error !== undefined) return { tier: target, earned: false };
  }

  if (!target) return { tier: null, earned: false };

  for (const roleId of remove) {
    await applyRole(env, { guildId, userId, roleId, action: "remove", reason });
  }

  return { tier: target, earned: add.includes(target.roleId) };
}

export async function restoreLevelRole(
  member: RestoreMember | null | undefined,
  env: LevelEnv,
  sql: SqlStorage,
) {
  if (!member?.user?.id || member.user.bot) return null;

  const row = sql
    .exec<{ xp: number }>("SELECT xp FROM levels WHERE user_id = ?", member.user.id)
    .toArray()[0];
  if (!row) return null;

  return syncLevelRole(env, {
    guildId: member.guild_id,
    userId: member.user.id,
    memberRoles: member.roles,
    level: levelFromXp(row.xp),
  });
}

async function announce(
  env: LevelEnv,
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
    });
    tier = synced?.tier ?? null;
    earned = synced?.earned ?? false;
  } catch (error) {
    console.error("level role failed", error);
  }

  if (!channelId) return "no-channel";

  const card = await cardAttachment(
    levelProps(message, result.level, { tier, earned, rank: result.rank }),
  );
  const body = levelBody(message, result.level, Boolean(card), {
    tier,
    earned,
    rank: result.rank,
  });
  const response = await postCard(env, channelId, body, card);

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
  userId: string,
  xp: number,
  column: XpColumn,
  cooldown: number,
): Award | null {
  const row = sql
    .exec<XpRow>(`SELECT xp, ${column} FROM levels WHERE user_id = ?`, userId)
    .toArray()[0];

  const now = Date.now();
  if (row && now - row[column] < cooldown) return null;

  const before = row?.xp ?? 0;
  const after = before + xp;
  const level = levelFromXp(after);

  sql.exec(
    `INSERT INTO levels (user_id, xp, last_xp_at, last_reaction_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET xp = excluded.xp, ${column} = excluded.${column}`,
    userId,
    after,
    column === "last_xp_at" ? now : 0,
    column === "last_reaction_at" ? now : 0,
  );

  if (level <= levelFromXp(before)) return null;

  return { level, xp: after, rank: rankFor(sql, after, userId) };
}

function rankFor(sql: SqlStorage, xp: number, userId: string): number {
  const row = sql
    .exec<{ ahead: number }>(
      "SELECT COUNT(*) AS ahead FROM levels WHERE xp > ? OR (xp = ? AND user_id < ?)",
      xp,
      xp,
      userId,
    )
    .toArray()[0];

  return Number(row?.ahead ?? 0) + 1;
}
