export function xpForLevel(level) {
  return 50 * level * level + 25 * level;
}

export function levelFromXp(xp) {
  return Math.floor((-25 + Math.sqrt(625 + 200 * xp)) / 100);
}
