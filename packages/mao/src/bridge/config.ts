import type { BridgeChannel, BridgeEnv, Platform } from "./types.ts";
import { isRecord } from "./util.ts";

const CHANNEL_ID = /^\d{5,22}$/;

export function bridgeChannels(env: BridgeEnv): BridgeChannel[] {
  if (!env.BRIDGE_CHANNELS) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(env.BRIDGE_CHANNELS) as unknown;
  } catch {
    console.error("bridge: BRIDGE_CHANNELS is not valid JSON");
    return [];
  }

  if (!Array.isArray(parsed)) {
    console.error("bridge: BRIDGE_CHANNELS must be an array");
    return [];
  }

  const channels: BridgeChannel[] = [];
  const discordToFluxer = new Map<string, string>();
  const fluxerToDiscord = new Map<string, string>();

  for (const entry of parsed) {
    if (!isRecord(entry)) continue;
    const { discord, fluxer, discordWebhook, fluxerWebhook, threads } = entry;
    if (typeof discord !== "string" || typeof fluxer !== "string") continue;
    if (!CHANNEL_ID.test(discord) || !CHANNEL_ID.test(fluxer)) continue;

    const mappedFluxer = discordToFluxer.get(discord);
    const mappedDiscord = fluxerToDiscord.get(fluxer);
    if (mappedFluxer === fluxer && mappedDiscord === discord) continue;

    if (mappedFluxer !== undefined && mappedFluxer !== fluxer) {
      console.error(
        `bridge: BRIDGE_CHANNELS conflict: discord channel ${discord} is already mapped to fluxer channel ${mappedFluxer}; skipping conflicting mapping to fluxer channel ${fluxer}`,
      );
      continue;
    }

    if (mappedDiscord !== undefined && mappedDiscord !== discord) {
      console.error(
        `bridge: BRIDGE_CHANNELS conflict: fluxer channel ${fluxer} is already mapped to discord channel ${mappedDiscord}; skipping conflicting mapping from discord channel ${discord}`,
      );
      continue;
    }

    discordToFluxer.set(discord, fluxer);
    fluxerToDiscord.set(fluxer, discord);

    channels.push({
      discord,
      fluxer,
      ...(typeof discordWebhook === "string" ? { discordWebhook } : {}),
      ...(typeof fluxerWebhook === "string" ? { fluxerWebhook } : {}),
      ...(threads === true ? { threads: true } : {}),
    });
  }

  return channels;
}

export function bridgeEnabled(env: BridgeEnv): boolean {
  return Boolean(env.FLUXER_BOT_TOKEN) && bridgeChannels(env).length > 0;
}

export function bridgeChannel(
  env: BridgeEnv,
  platform: Platform,
  channelId: string,
): BridgeChannel | null {
  return (
    bridgeChannels(env).find((channel) =>
      platform === "discord" ? channel.discord === channelId : channel.fluxer === channelId,
    ) ?? null
  );
}
