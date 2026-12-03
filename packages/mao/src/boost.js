import { cardAttachment, memberAvatarUrl, postCard } from "./card.js";

const EMBED_COLOR = 0xffba1d;
const BOOST = 8;

export function isBoost(message) {
  return message.type === BOOST;
}

export function boostName(message) {
  return message.member?.nick || message.author.global_name || message.author.username;
}

export function boostProps(message) {
  return {
    title: `Thanks, ${boostName(message)}`,
    avatar: memberAvatarUrl({
      ...message.member,
      guild_id: message.guild_id,
      user: message.author,
    }),
  };
}

export function boostBody(message, hasCard) {
  if (hasCard) return { embeds: [{ color: EMBED_COLOR }] };
  return { content: `Thanks, ${boostName(message)}` };
}

export async function boostMessage(message, env) {
  const channelId = env.BOOST_CHANNEL_ID;
  if (!channelId) return "no-channel";

  const card = await cardAttachment(boostProps(message));
  const response = await postCard(env, channelId, boostBody(message, Boolean(card)), card);
  return response.ok ? "posted" : `post ${response.status}`;
}
