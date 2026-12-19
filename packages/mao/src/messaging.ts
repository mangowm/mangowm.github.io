import {
  edit as discordEdit,
  getChannel as discordGetChannel,
  guildMember as discordGuildMember,
  guildRoles as discordGuildRoles,
  getUser as discordGetUser,
  post as discordPost,
  postFiles as discordPostFiles,
  createForumThread as discordCreateForumThread,
  createForumThreadFiles as discordCreateForumThreadFiles,
  updateMemberRoles as discordUpdateMemberRoles,
  type DiscordEnv,
  type DiscordFile,
  type DiscordMember,
  type DiscordUser,
} from "./discord.ts";
import {
  edit as fluxerEdit,
  getChannel as fluxerGetChannel,
  guildMember as fluxerGuildMember,
  guildRoles as fluxerGuildRoles,
  getUser as fluxerGetUser,
  post as fluxerPost,
  postFiles as fluxerPostFiles,
  createForumThread as fluxerCreateForumThread,
  createForumThreadFiles as fluxerCreateForumThreadFiles,
  updateMemberRoles as fluxerUpdateMemberRoles,
  type FluxerEnv,
  type FluxerFile,
  type FluxerMember,
  type FluxerUser,
} from "./fluxer.ts";
import {
  normalizeMessageBody,
  type Destination,
  type MessagingEnv,
  type Platform,
} from "./platform.ts";

export type MessageFile = DiscordFile | FluxerFile;
export type PlatformMember = DiscordMember | FluxerMember;
export type PlatformUser = DiscordUser | FluxerUser;

function asDiscordEnv(env: MessagingEnv): DiscordEnv {
  return env as MessagingEnv & DiscordEnv;
}

function asFluxerEnv(env: MessagingEnv): FluxerEnv {
  return env as MessagingEnv & FluxerEnv;
}

function normalized(platform: Platform, body: unknown): unknown {
  return normalizeMessageBody(platform, body);
}

export function post(env: MessagingEnv, dest: Destination, body: unknown): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerPost(asFluxerEnv(env), dest.channelId, normalized(dest.platform, body))
    : discordPost(asDiscordEnv(env), dest.channelId, normalized(dest.platform, body));
}

export function postFiles(
  env: MessagingEnv,
  dest: Destination,
  body: unknown,
  files: readonly MessageFile[],
): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerPostFiles(
        asFluxerEnv(env),
        dest.channelId,
        normalized(dest.platform, body),
        files as readonly FluxerFile[],
      )
    : discordPostFiles(
        asDiscordEnv(env),
        dest.channelId,
        normalized(dest.platform, body),
        files as readonly DiscordFile[],
      );
}

export function edit(
  env: MessagingEnv,
  dest: Destination,
  messageId: string,
  body: unknown,
): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerEdit(asFluxerEnv(env), dest.channelId, messageId, normalized(dest.platform, body))
    : discordEdit(asDiscordEnv(env), dest.channelId, messageId, normalized(dest.platform, body));
}

export function getChannel(env: MessagingEnv, dest: Destination): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerGetChannel(asFluxerEnv(env), dest.channelId)
    : discordGetChannel(asDiscordEnv(env), dest.channelId);
}

export function createForumThread(
  env: MessagingEnv,
  dest: Destination,
  body: unknown,
): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerCreateForumThread(asFluxerEnv(env), dest.channelId, normalized(dest.platform, body))
    : discordCreateForumThread(asDiscordEnv(env), dest.channelId, normalized(dest.platform, body));
}

export function createForumThreadFiles(
  env: MessagingEnv,
  dest: Destination,
  body: unknown,
  files: readonly MessageFile[],
): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerCreateForumThreadFiles(
        asFluxerEnv(env),
        dest.channelId,
        normalized(dest.platform, body),
        files as readonly FluxerFile[],
      )
    : discordCreateForumThreadFiles(
        asDiscordEnv(env),
        dest.channelId,
        normalized(dest.platform, body),
        files as readonly DiscordFile[],
      );
}

export function guildRoles(
  env: MessagingEnv,
  dest: { platform: Platform; guildId: string },
): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerGuildRoles(asFluxerEnv(env), dest.guildId)
    : discordGuildRoles(asDiscordEnv(env), dest.guildId);
}

export function updateMemberRoles(
  env: MessagingEnv,
  dest: { platform: Platform; guildId: string },
  userId: string,
  roles: string[],
  reason?: string,
): Promise<Response> {
  return dest.platform === "fluxer"
    ? fluxerUpdateMemberRoles(asFluxerEnv(env), dest.guildId, userId, roles, reason)
    : discordUpdateMemberRoles(asDiscordEnv(env), dest.guildId, userId, roles, reason);
}

export function guildMember(
  env: MessagingEnv,
  dest: { platform: Platform; guildId: string },
  userId: string,
): Promise<PlatformMember> {
  return dest.platform === "fluxer"
    ? (fluxerGuildMember(asFluxerEnv(env), dest.guildId, userId) as Promise<PlatformMember>)
    : (discordGuildMember(asDiscordEnv(env), dest.guildId, userId) as Promise<PlatformMember>);
}

export function getUser(
  env: MessagingEnv,
  platform: Platform,
  userId: string,
): Promise<PlatformUser> {
  return platform === "fluxer"
    ? (fluxerGetUser(asFluxerEnv(env), userId) as Promise<PlatformUser>)
    : (discordGetUser(asDiscordEnv(env), userId) as Promise<PlatformUser>);
}
