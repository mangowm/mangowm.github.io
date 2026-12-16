export { bridgeChannel, bridgeChannels, bridgeEnabled } from "./bridge/config.ts";
export {
  composeMessageContent,
  clip,
  discordAvatar,
  discordName,
  fluxerAvatar,
  fluxerName,
  MAX_TOTAL_ATTACHMENT_BYTES,
  MAX_FILES,
  DISCORD_MAX_ATTACHMENT_BYTES,
  FLUXER_MAX_ATTACHMENT_BYTES,
} from "./bridge/content.ts";
export {
  catchUpBridge,
  catchUpBridgeDetailed,
  CATCHUP_CONTINUATION_DELAY_MS,
  CATCHUP_RETRY_BASE_MS,
  pendingBridgeCatchUp,
} from "./bridge/catchup.ts";
export {
  claimLink,
  cursorFor,
  deleteLink,
  deleteLinkGroup,
  finalizeLink,
  linkFor,
  linkForGroup,
  linkGroupFor,
  linksForGroup,
  PENDING_LINK_TTL_MS,
  recordCursor,
  releaseLink,
  reserveLink,
  saveLink,
} from "./bridge/links.ts";
export { formatBridgeMentions } from "./bridge/mentions.ts";
export {
  relayDiscordCreate,
  relayDiscordDelete,
  relayDiscordUpdate,
  relayFluxerCreate,
  relayFluxerDelete,
  relayFluxerUpdate,
} from "./bridge/relay.ts";
export { ensureBridge } from "./bridge/schema.ts";
export { webhookFromUrl } from "./bridge/webhooks.ts";
export type {
  BridgeAttachment,
  BridgeCatchUpOptions,
  BridgeCatchUpResult,
  BridgeChannel,
  BridgeEnv,
  BridgeMentionChannel,
  BridgeMentionMetadata,
  BridgeMentionRole,
  BridgeMentionUser,
  DiscordAuthor,
  DiscordBridgeMessage,
  Link,
  LinkReservation,
  LinkStatus,
  PendingBridgeCatchUp,
  Platform,
  StoredWebhook,
} from "./bridge/types.ts";
