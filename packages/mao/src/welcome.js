import { cardAttachment, memberAvatarUrl, postCard } from "./card.js";

const EMBED_COLOR = 0xffba1d;

export function welcomeName(member) {
  return member.nick || member.user.global_name || member.user.username;
}

export function welcomeProps(member) {
  return {
    title: `Welcome, ${welcomeName(member)}`,
    avatar: memberAvatarUrl(member),
  };
}

export function welcomeBody(member, hasCard) {
  if (hasCard) return { embeds: [{ color: EMBED_COLOR }] };
  return { content: `Welcome, ${welcomeName(member)}` };
}

export async function welcomeMember(member, env) {
  const channelId = env.WELCOME_CHANNEL_ID;
  if (!channelId) return "no-channel";
  if (member.user?.bot) return "bot";

  const card = await cardAttachment(welcomeProps(member));
  const response = await postCard(env, channelId, welcomeBody(member, Boolean(card)), card);
  return response.ok ? "posted" : `post ${response.status}`;
}
