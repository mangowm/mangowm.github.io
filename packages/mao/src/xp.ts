export function xpForLevel(level: number): number {
  return 50 * level * level + 25 * level;
}

export function levelFromXp(xp: number): number {
  return Math.floor((-25 + Math.sqrt(625 + 200 * xp)) / 100);
}
