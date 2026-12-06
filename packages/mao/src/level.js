import { cardAttachment, memberAvatarUrl, postCard } from "./card.js";
import { roleChanges, tierFor, tiersFromEnv } from "./levelroles.js";
import { applyRole } from "./roles.js";
import { levelFromXp } from "./xp.js";

export const LEVEL_COLOR = 0xffba1d;
const XP_MIN = 15;
const XP_MAX = 40;
const XP_COOLDOWN = 60_000;
const MESSAGE_TYPES = new Set([0, 19, 21]);
const REACTION_XP = 25;
const REACTION_COOLDOWN = 300_000;

export function ensureLevels(sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS levels (
      user_id TEXT PRIMARY KEY,
      xp INTEGER NOT NULL,
      last_xp_at INTEGER NOT NULL,
      last_reaction_at INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID`,
  );

  const columns = sql.exec("PRAGMA table_info(levels)").toArray();
  if (!columns.some((column) => column.name === "last_reaction_at")) {
    sql.exec("ALTER TABLE levels ADD COLUMN last_reaction_at INTEGER NOT NULL DEFAULT 0");
  }
}

function levelName(message) {
  return message.member?.nick || message.author.global_name || message.author.username;
}

/** @typedef {{ tier?: { name: string } | null, earned?: boolean, rank?: number | null }} LevelOptions */

/**
 * @param {object} message
 * @param {number} level
 * @param {LevelOptions} [options]
 */
export function levelProps(message, level, { tier = null, earned = false, rank = null } = {}) {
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

/**
 * @param {object} message
 * @param {number} level
 * @param {boolean} hasCard
 * @param {LevelOptions} [options]
 */
export function levelBody(
  message,
  level,
  hasCard,
  { tier = null, earned = false, rank = null } = {},
) {
  const parts = [`${levelName(message)} reached level ${level}`];
  if (tier) parts.push(earned ? `earned ${tier.name}` : tier.name);
  if (rank) parts.push(`rank #${rank}`);
  const detail = parts.join(" · ");

  if (hasCard) return { embeds: [{ color: LEVEL_COLOR, description: detail }] };
  return { content: detail };
}

export async function messageXp(message, env, sql) {
  if (!eligibleMessage(message)) return "ignored";

  const xp = XP_MIN + Math.floor(Math.random() * (XP_MAX - XP_MIN + 1));
  const result = awardXp(sql, message.author.id, xp, "last_xp_at", XP_COOLDOWN);
  if (!result) return "no-level";

  return announce(env, env.LEVEL_CHANNEL_ID || message.channel_id, message, result);
}

export async function reactionXp(reaction, env, sql) {
  if (!eligibleReaction(reaction)) return "ignored";

  const result = awardXp(sql, reaction.user_id, REACTION_XP, "last_reaction_at", REACTION_COOLDOWN);
  if (!result) return "no-level";

  const message = {
    guild_id: reaction.guild_id,
    channel_id: reaction.channel_id,
    member: reaction.member,
    author: reaction.member.user,
  };

  return announce(env, env.LEVEL_CHANNEL_ID || reaction.channel_id, message, result);
}

async function syncLevelRole(env, { guildId, userId, memberRoles, level }) {
  const tiers = tiersFromEnv(env);
  const earned = tierFor(level, tiers);
  if (!earned) return null;

  const { add, remove, target } = roleChanges(memberRoles, earned, tiers);
  const reason = `Level ${level} reward`;

  for (const roleId of add) {
    const result = await applyRole(env, { guildId, userId, roleId, action: "add", reason });
    if (result.error) return { tier: target, earned: false };
  }

  for (const roleId of remove) {
    await applyRole(env, { guildId, userId, roleId, action: "remove", reason });
  }

  return { tier: target, earned: add.includes(target.roleId) };
}

export async function restoreLevelRole(member, env, sql) {
  if (!member?.user?.id || member.user.bot) return null;

  const row = sql.exec("SELECT xp FROM levels WHERE user_id = ?", member.user.id).toArray()[0];
  if (!row) return null;

  return syncLevelRole(env, {
    guildId: member.guild_id,
    userId: member.user.id,
    memberRoles: member.roles,
    level: levelFromXp(row.xp),
  });
}

async function announce(env, channelId, message, result) {
  let tier = null;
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
  const body = levelBody(message, result.level, Boolean(card), { tier, earned, rank: result.rank });
  const response = await postCard(env, channelId, body, card);

  return response.ok ? "posted" : `post ${response.status}`;
}

function eligibleMessage(message) {
  return Boolean(
    message.guild_id &&
    !message.author?.bot &&
    !message.webhook_id &&
    MESSAGE_TYPES.has(message.type ?? 0) &&
    (message.content?.trim() || message.attachments?.length),
  );
}

function eligibleReaction(reaction) {
  return Boolean(
    reaction.guild_id && reaction.user_id && reaction.member?.user && !reaction.member.user.bot,
  );
}

function awardXp(sql, userId, xp, column, cooldown) {
  const row = sql.exec(`SELECT xp, ${column} FROM levels WHERE user_id = ?`, userId).toArray()[0];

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

function rankFor(sql, xp, userId) {
  const row = sql
    .exec(
      "SELECT COUNT(*) AS ahead FROM levels WHERE xp > ? OR (xp = ? AND user_id < ?)",
      xp,
      xp,
      userId,
    )
    .toArray()[0];

  return Number(row?.ahead ?? 0) + 1;
}
