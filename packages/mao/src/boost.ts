import { cardAttachment, memberAvatarUrl, postCard } from "./card.ts";
import type { Platform } from "./platform.ts";

const EMBED_COLOR = 0xffba1d;
const BOOST = 8;

export type BoostUser = {
  id?: string;
  avatar?: string | null;
  discriminator?: string | null;
  global_name?: string | null;
  username?: string | null;
};

export type BoostMessage = {
  type?: number;
  guild_id?: string;
  channel_id?: string;
  member?: { nick?: string | null; avatar?: string | null; user?: BoostUser | null } | null;
  author: BoostUser;
};

export function isBoost(message: { type?: number }): boolean {
  return message.type === BOOST;
}

export function boostName(message: BoostMessage): string | null | undefined {
  return message.member?.nick || message.author.global_name || message.author.username;
}

export function boostProps(message: BoostMessage) {
  return {
    title: `Thanks, ${boostName(message)}`,
    avatar: memberAvatarUrl({
      ...message.member,
      guild_id: message.guild_id,
      user: message.author,
    }),
  };
}

export function boostBody(message: BoostMessage, hasCard: boolean) {
  if (hasCard) return { embeds: [{ color: EMBED_COLOR }] };
  return { content: `Thanks, ${boostName(message)}` };
}

export async function boostMessage(
  message: BoostMessage,
  env: { BOOST_CHANNEL_ID?: string; DISCORD_BOT_TOKEN: string },
  platform: Platform = "discord",
): Promise<string> {
  if (platform !== "discord") return "unsupported";

  const channelId = env.BOOST_CHANNEL_ID;
  if (!channelId) return "no-channel";

  const card = await cardAttachment(boostProps(message));
  const response = await postCard(
    env,
    { platform: "discord", channelId },
    boostBody(message, Boolean(card)),
    card,
  );
  return response.ok ? "posted" : `post ${response.status}`;
}
