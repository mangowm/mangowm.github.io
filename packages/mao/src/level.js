import { cardAttachment, memberAvatarUrl, postCard } from "./card.js";

const EMBED_COLOR = 0xffba1d;
const XP_MIN = 15;
const XP_MAX = 40;
const XP_COOLDOWN = 60_000;
const MESSAGE_TYPES = new Set([0, 19, 21]);

export function ensureLevels(sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS levels (
      user_id TEXT PRIMARY KEY,
      xp INTEGER NOT NULL,
      last_xp_at INTEGER NOT NULL
    ) WITHOUT ROWID`,
  );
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
  if (hasCard) return { embeds: [{ color: EMBED_COLOR }] };
  return { content: `${levelName(message)} reached level ${level}` };
}

export async function levelUp(message, env, sql) {
  const channelId = env.LEVEL_CHANNEL_ID;
  if (!channelId) return "no-channel";
  if (!eligible(message)) return "ignored";

  const level = awardXp(sql, message);
  if (!level) return "no-level";

  const card = await cardAttachment(levelProps(message, level));
  const response = await postCard(env, channelId, levelBody(message, level, Boolean(card)), card);
  return response.ok ? "posted" : `post ${response.status}`;
}

function eligible(message) {
  return Boolean(
    message.guild_id &&
    !message.author?.bot &&
    !message.webhook_id &&
    MESSAGE_TYPES.has(message.type ?? 0) &&
    (message.content?.trim() || message.attachments?.length),
  );
}

function awardXp(sql, message) {
  const row = sql
    .exec("SELECT xp, last_xp_at FROM levels WHERE user_id = ?", message.author.id)
    .toArray()[0];

  const now = Date.now();
  if (row && now - row.last_xp_at < XP_COOLDOWN) return null;

  const before = row?.xp ?? 0;
  const after = before + XP_MIN + Math.floor(Math.random() * (XP_MAX - XP_MIN + 1));
  const level = levelFromXp(after);

  sql.exec(
    `INSERT INTO levels (user_id, xp, last_xp_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET xp = excluded.xp, last_xp_at = excluded.last_xp_at`,
    message.author.id,
    after,
    now,
  );

  return level > levelFromXp(before) ? level : null;
}
