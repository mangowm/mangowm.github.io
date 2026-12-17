import type { Platform } from "../platform.ts";
import type { FluxerMessage } from "../fluxer.ts";

export type { Platform };

declare global {
  interface Env {
    FLUXER_BOT_TOKEN?: string;
    FLUXER_API_URL?: string;
    FLUXER_GATEWAY_URL?: string;
    FLUXER_MEDIA_URL?: string;
  }
}

export type BridgeChannel = {
  discord: string;
  fluxer: string;
  discordWebhook?: string;
  fluxerWebhook?: string;
  threads?: boolean;
};

export type BridgeThread = {
  platform: Platform;
  threadId: string;
  parentChannelId: string;
  peerPlatform: Platform;
  peerThreadId: string;
  peerParentChannelId: string;
  starterMessageId: string | null;
  peerStarterMessageId: string | null;
  linkGroup: string | null;
  state: "active" | "deleting";
  createdAt: number;
};

export type BridgeChannelTag = {
  id?: string;
  name?: string;
  moderated?: boolean;
  emojiId?: string | null;
  emojiName?: string | null;
};

export type BridgeChannelMeta = {
  platform: Platform;
  channelId: string;
  type: number | null;
  availableTags: BridgeChannelTag[];
  flags: number | null;
  fetchedAt: number;
};

export type BridgeContext = {
  mapping: BridgeChannel;
  sourcePlatform: Platform;
  sourceChannelId: string;
  targetPlatform: Platform;
  targetChannelId: string;
  webhookChannelId: string;
  threadId?: string;
};

export type BridgeThreadCreate = {
  id: string;
  parent_id?: string | null;
  type?: number | null;
  name?: string | null;
  newly_created?: boolean;
  applied_tags?: readonly string[] | null;
  flags?: number | null;
};

export type BridgeThreadUpdate = {
  id: string;
  parent_id?: string | null;
  type?: number | null;
  name?: string | null;
  applied_tags?: readonly string[] | null;
  flags?: number | null;
  thread_metadata?: {
    archived?: boolean | null;
    locked?: boolean | null;
    auto_archive_duration?: number | null;
  } | null;
};

export type BridgeThreadDelete = {
  id: string;
  parent_id?: string | null;
};

export type BridgeThreadPairInput = {
  platform: Platform;
  threadId: string;
  parentChannelId: string;
  peerPlatform: Platform;
  peerThreadId: string;
  peerParentChannelId: string;
  starterMessageId?: string | null;
  peerStarterMessageId?: string | null;
  linkGroup?: string | null;
};

export type BridgeEnv = {
  DISCORD_BOT_TOKEN: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
  BRIDGE_CHANNELS?: string;
};

export type DiscordAuthor = {
  id?: string;
  username?: string | null;
  global_name?: string | null;
  discriminator?: string | null;
  avatar?: string | null;
  bot?: boolean;
};

export type BridgeMentionUser = {
  id?: string | null;
  username?: string | null;
  global_name?: string | null;
};

export type BridgeMentionRole =
  | string
  | {
      id?: string | null;
      name?: string | null;
    };

export type BridgeMentionChannel = {
  id?: string | null;
  name?: string | null;
  type?: number | null;
};

export type BridgeMentionMetadata = {
  mentions?: readonly BridgeMentionUser[] | null;
  mention_roles?: readonly BridgeMentionRole[] | null;
  mention_channels?: readonly BridgeMentionChannel[] | null;
};

export type DiscordBridgeMessage = {
  id: string;
  channel_id?: string | null;
  guild_id?: string | null;
  type?: number | null;
  webhook_id?: string | null;
  content?: string | null;
  author?: DiscordAuthor | null;
  member?: { nick?: string | null; avatar?: string | null } | null;
  attachments?: BridgeAttachment[] | null;
  message_reference?: { message_id?: string | null } | null;
  mentions?: BridgeMentionUser[] | null;
  mention_roles?: BridgeMentionRole[] | null;
  mention_channels?: BridgeMentionChannel[] | null;
  mention_everyone?: boolean | null;
};

export type BridgeAttachment = {
  url?: string | null;
  filename?: string | null;
  content_type?: string | null;
  size?: number | null;
  description?: string | null;
  title?: string | null;
  flags?: number | null;
  spoiler?: boolean;
};

export type BridgeFile = {
  data: Uint8Array;
  filename: string;
  type: string;
  description?: string;
  spoiler?: boolean;
};

export type LinkStatus = "pending" | "active";

export type StoredWebhook = {
  id: string;
  token: string;
};

export type Link = {
  linkGroup: string;
  source: Platform;
  sourceId: string;
  sourceChannelId: string | null;
  target: Platform;
  targetChannelId: string;
  targetMessageId: string;
  webhook: StoredWebhook | null;
  status: LinkStatus;
  createdAt: number;
};

export type LinkReservation = { reserved: boolean; link: Link };

export type BridgeCatchUpOptions = {
  now?: number;
  maxPages?: number;
  force?: boolean;
};

export type BridgeCatchUpResult = {
  relayed: number;
  pending: boolean;
  nextAttemptAt: number | null;
  retryAfterMs: number | null;
};

export type PendingBridgeCatchUp = {
  platform: Platform;
  channelId: string;
  nextAttemptAt: number;
  attempts: number;
};

export type BridgeMessage = DiscordBridgeMessage | FluxerMessage;
