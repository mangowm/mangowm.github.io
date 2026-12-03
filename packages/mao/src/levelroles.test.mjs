import { describe, expect, it } from "vite-plus/test";
import { roleChanges, tierFor, tiersFromEnv } from "./levelroles.js";

const ROLES = {
  BUD: "111111111111111111",
  SPROUT: "222222222222222222",
  SAPLING: "333333333333333333",
  LOFTY: "444444444444444444",
  CANOPY: "555555555555555555",
};

const env = {
  LEVEL_ROLE_BUD: ROLES.BUD,
  LEVEL_ROLE_SPROUT: ROLES.SPROUT,
  LEVEL_ROLE_SAPLING: ROLES.SAPLING,
  LEVEL_ROLE_LOFTY: ROLES.LOFTY,
  LEVEL_ROLE_CANOPY: ROLES.CANOPY,
};

const tiers = tiersFromEnv(env);
const byName = (name) => tiers.find((tier) => tier.name === name);

describe("levelroles", () => {
  it("only accepts snowflake role ids", () => {
    expect(tiersFromEnv({ LEVEL_ROLE_BUD: "123", LEVEL_ROLE_SPROUT: ROLES.SPROUT })).toEqual([
      { level: 40, name: "Sprout", key: "LEVEL_ROLE_SPROUT", roleId: ROLES.SPROUT },
    ]);
    expect(tiersFromEnv({})).toEqual([]);
  });

  it("picks the highest tier reached", () => {
    expect(tierFor(19, tiers)).toBeNull();
    expect(tierFor(20, tiers)?.name).toBe("Bud");
    expect(tierFor(39, tiers)?.name).toBe("Bud");
    expect(tierFor(40, tiers)?.name).toBe("Sprout");
    expect(tierFor(60, tiers)?.name).toBe("Sapling");
    expect(tierFor(80, tiers)?.name).toBe("Lofty");
    expect(tierFor(99, tiers)?.name).toBe("Lofty");
    expect(tierFor(100, tiers)?.name).toBe("Canopy");
    expect(tierFor(250, tiers)?.name).toBe("Canopy");
  });

  it("adds the first tier a member earns", () => {
    expect(roleChanges([], byName("Bud"), tiers)).toEqual({ add: [ROLES.BUD], remove: [] });
  });

  it("swaps a lower tier for the earned one", () => {
    expect(roleChanges([ROLES.BUD], byName("Sprout"), tiers)).toEqual({
      add: [ROLES.SPROUT],
      remove: [ROLES.BUD],
    });
  });

  it("drops every lower tier when jumping ranks", () => {
    expect(roleChanges([ROLES.BUD, ROLES.SPROUT], byName("Canopy"), tiers)).toEqual({
      add: [ROLES.CANOPY],
      remove: [ROLES.BUD, ROLES.SPROUT],
    });
  });

  it("does nothing when the earned tier is already held", () => {
    expect(roleChanges([ROLES.SPROUT], byName("Sprout"), tiers)).toEqual({ add: [], remove: [] });
  });

  it("keeps a manually granted higher tier", () => {
    expect(roleChanges([ROLES.CANOPY], byName("Bud"), tiers)).toEqual({ add: [], remove: [] });
    expect(roleChanges([ROLES.CANOPY, ROLES.BUD], byName("Sprout"), tiers)).toEqual({
      add: [],
      remove: [ROLES.BUD],
    });
  });

  it("ignores unrelated roles", () => {
    expect(roleChanges(["999999999999999999"], byName("Bud"), tiers)).toEqual({
      add: [ROLES.BUD],
      remove: [],
    });
  });

  it("does nothing before the first tier", () => {
    expect(roleChanges([ROLES.BUD], null, tiers)).toEqual({ add: [], remove: [] });
    expect(roleChanges([], null, tiers)).toEqual({ add: [], remove: [] });
  });
});
