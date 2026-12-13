import { cardAttachment, memberAvatarUrl, postCard } from "./card.ts";

const EMBED_COLOR = 0xffba1d;

export type WelcomeUser = {
  id?: string;
  avatar?: string | null;
  discriminator?: string | null;
  global_name?: string | null;
  username?: string | null;
  bot?: boolean;
};

export type WelcomeMember = {
  nick?: string | null;
  user: WelcomeUser;
};

export function welcomeName(member: WelcomeMember): string | null | undefined {
  return member.nick || member.user.global_name || member.user.username;
}

export function welcomeProps(member: WelcomeMember) {
  return {
    title: `Welcome, ${welcomeName(member)}`,
    avatar: memberAvatarUrl(member),
  };
}

export function welcomeBody(member: WelcomeMember, hasCard: boolean) {
  if (hasCard) return { embeds: [{ color: EMBED_COLOR }] };
  return { content: `Welcome, ${welcomeName(member)}` };
}

export async function welcomeMember(
  member: WelcomeMember,
  env: { WELCOME_CHANNEL_ID?: string; DISCORD_BOT_TOKEN: string },
): Promise<string> {
  const channelId = env.WELCOME_CHANNEL_ID;
  if (!channelId) return "no-channel";
  if (member.user?.bot) return "bot";

  const card = await cardAttachment(welcomeProps(member));
  const response = await postCard(env, channelId, welcomeBody(member, Boolean(card)), card);
  return response.ok ? "posted" : `post ${response.status}`;
}
