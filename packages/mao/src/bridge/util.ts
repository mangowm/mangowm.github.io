import type { Platform } from "./types.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parsePlatform(value: string): Platform | null {
  return value === "discord" || value === "fluxer" ? value : null;
}

export function isNewer(id: string, cursor: string): boolean {
  try {
    return BigInt(id) > BigInt(cursor);
  } catch {
    return true;
  }
}

export function compareMessageIds(left: string, right: string): number {
  try {
    const a = BigInt(left);
    const b = BigInt(right);
    return a < b ? -1 : a > b ? 1 : 0;
  } catch {
    return left < right ? -1 : left > right ? 1 : 0;
  }
}
