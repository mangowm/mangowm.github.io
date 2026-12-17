import { cardAttachment, memberAvatarUrl, postCard, type AvatarUrlOptions } from "./card.ts";
import { fluxerMediaBase } from "./fluxer.ts";
import type { MessagingEnv, Platform } from "./platform.ts";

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

export type WelcomeEnv = {
  DISCORD_BOT_TOKEN?: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
  WELCOME_CHANNEL_ID?: string;
  FLUXER_WELCOME_CHANNEL_ID?: string;
};

export function welcomeName(member: WelcomeMember): string | null | undefined {
  return member.nick || member.user.global_name || member.user.username;
}

export function welcomeProps(member: WelcomeMember, options: AvatarUrlOptions = {}) {
  return {
    title: `Welcome, ${welcomeName(member)}`,
    avatar: memberAvatarUrl(member, options),
  };
}

export function welcomeBody(member: WelcomeMember, hasCard: boolean) {
  if (hasCard) return { embeds: [{ color: EMBED_COLOR }] };
  return { content: `Welcome, ${welcomeName(member)}` };
}

export async function welcomeMember(
  member: WelcomeMember,
  env: WelcomeEnv,
  platform: Platform = "discord",
): Promise<string> {
  const channelId = platform === "fluxer" ? env.FLUXER_WELCOME_CHANNEL_ID : env.WELCOME_CHANNEL_ID;
  if (!channelId) return "no-channel";
  if (member.user?.bot) return "bot";

  const mediaBase = platform === "fluxer" ? await fluxerMediaBase(env) : undefined;
  const card = await cardAttachment(welcomeProps(member, { platform, mediaBase }), { mediaBase });
  const response = await postCard(
    env as MessagingEnv,
    { platform, channelId },
    welcomeBody(member, Boolean(card)),
    card,
  );
  return response.ok ? "posted" : `post ${response.status}`;
}
