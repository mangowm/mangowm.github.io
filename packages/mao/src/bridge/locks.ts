import type { Platform } from "./types.ts";

const bridgeLocks = new Map<string, Promise<void>>();

export async function withBridgeLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = bridgeLocks.get(key);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous ? previous.then(() => current) : current;
  bridgeLocks.set(key, tail);

  if (previous) await previous;
  try {
    return await work();
  } finally {
    release();
    if (bridgeLocks.get(key) === tail) {
      bridgeLocks.delete(key);
    }
  }
}

export function channelLockKey(platform: Platform, channelId: string): string {
  return `channel:${platform}:${channelId}`;
}

export function webhookLockKey(platform: Platform, channelId: string): string {
  return `webhook:${platform}:${channelId}`;
}

export function linkGroupLockKey(linkGroup: string): string {
  return `group:${linkGroup}`;
}
