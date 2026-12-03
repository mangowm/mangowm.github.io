import { describe, expect, it } from "vite-plus/test";
import { levelFromXp, xpForLevel } from "./xp.js";

describe("xp curve", () => {
  it("matches the imported Arcane leaderboard", () => {
    expect(levelFromXp(608100)).toBe(110);
    expect(levelFromXp(313024)).toBe(78);
    expect(levelFromXp(178525)).toBe(59);
    expect(levelFromXp(135157)).toBe(51);
    expect(levelFromXp(120267)).toBe(48);
    expect(levelFromXp(94412)).toBe(43);
    expect(levelFromXp(85717)).toBe(41);
    expect(levelFromXp(84389)).toBe(40);
    expect(levelFromXp(52984)).toBe(32);
    expect(levelFromXp(50593)).toBe(31);
  });

  it("uses 50L² + 25L totals", () => {
    expect(xpForLevel(0)).toBe(0);
    expect(xpForLevel(20)).toBe(20500);
    expect(xpForLevel(40)).toBe(81000);
    expect(xpForLevel(60)).toBe(181500);
    expect(xpForLevel(80)).toBe(322000);
    expect(xpForLevel(100)).toBe(502500);
  });

  it("round-trips every level", () => {
    for (let level = 0; level <= 150; level += 1) {
      expect(levelFromXp(xpForLevel(level))).toBe(level);
    }
  });

  it("does not level up one XP early", () => {
    for (const level of [20, 40, 60, 80, 100]) {
      expect(levelFromXp(xpForLevel(level) - 1)).toBe(level - 1);
      expect(levelFromXp(xpForLevel(level))).toBe(level);
    }
  });
});
