import { cardAttachment, memberAvatarUrl, postCard } from "./card.js";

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

// Total XP needed to reach a level on the 50L² + 25L curve.
export function xpForLevel(level) {
  return 50 * level * level + 25 * level;
}

// Inverts the total-XP curve 50L² + 25L.
export function levelFromXp(xp) {
  return Math.floor((-25 + Math.sqrt(625 + 200 * xp)) / 100);
}

export function levelName(message) {
  return message.member?.nick || message.author.global_name || message.author.username;
}

export function levelProps(message, level) {
  return {
    eyebrow: "Level up",
    title: `${levelName(message)} reached level ${level}`,
    avatar: memberAvatarUrl({
      ...message.member,
      guild_id: message.guild_id,
      user: message.author,
    }),
  };
}

export function levelBody(message, level, hasCard) {
  if (hasCard) return { embeds: [{ color: LEVEL_COLOR }] };
  return { content: `${levelName(message)} reached level ${level}` };
}

export async function messageXp(message, env, sql) {
  const channelId = env.LEVEL_CHANNEL_ID;
  if (!channelId) return "no-channel";
  if (!eligibleMessage(message)) return "ignored";

  const xp = XP_MIN + Math.floor(Math.random() * (XP_MAX - XP_MIN + 1));
  const level = awardXp(sql, message.author.id, xp, "last_xp_at", XP_COOLDOWN);
  if (!level) return "no-level";

  return postLevel(env, channelId, message, level);
}

export async function reactionXp(reaction, env, sql) {
  const channelId = env.LEVEL_CHANNEL_ID;
  if (!channelId) return "no-channel";
  if (!eligibleReaction(reaction)) return "ignored";

  const level = awardXp(sql, reaction.user_id, REACTION_XP, "last_reaction_at", REACTION_COOLDOWN);
  if (!level) return "no-level";

  const message = {
    guild_id: reaction.guild_id,
    member: reaction.member,
    author: reaction.member.user,
  };

  return postLevel(env, channelId, message, level);
}

async function postLevel(env, channelId, message, level) {
  const card = await cardAttachment(levelProps(message, level));
  const response = await postCard(env, channelId, levelBody(message, level, Boolean(card)), card);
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

  return level > levelFromXp(before) ? level : null;
}
