import { describe, expect, it } from "vite-plus/test";
import { type Tier, roleChanges, tierFor, tiersFromEnv } from "./levelroles.ts";

const ROLES = {
  SEED: "666666666666666666",
  BUD: "111111111111111111",
  SPROUT: "222222222222222222",
  SAPLING: "333333333333333333",
  LOFTY: "444444444444444444",
  CANOPY: "555555555555555555",
};

const env = {
  LEVEL_ROLE_SEED: ROLES.SEED,
  LEVEL_ROLE_BUD: ROLES.BUD,
  LEVEL_ROLE_SPROUT: ROLES.SPROUT,
  LEVEL_ROLE_SAPLING: ROLES.SAPLING,
  LEVEL_ROLE_LOFTY: ROLES.LOFTY,
  LEVEL_ROLE_CANOPY: ROLES.CANOPY,
};

const tiers = tiersFromEnv(env);
const byName = (name: string): Tier => {
  const tier = tiers.find((entry) => entry.name === name);
  if (!tier) throw new Error(`missing tier ${name}`);
  return tier;
};

describe("levelroles", () => {
  it("only accepts snowflake role ids", () => {
    expect(tiersFromEnv({ LEVEL_ROLE_BUD: "123", LEVEL_ROLE_SPROUT: ROLES.SPROUT })).toEqual([
      { level: 15, name: "Sprout", key: "LEVEL_ROLE_SPROUT", roleId: ROLES.SPROUT },
    ]);
    expect(tiersFromEnv({})).toEqual([]);
  });

  it("reads Fluxer tier role ids from the FLUXER_ prefix only", () => {
    const mixed = {
      LEVEL_ROLE_SEED: ROLES.SEED,
      LEVEL_ROLE_BUD: ROLES.BUD,
      FLUXER_LEVEL_ROLE_SEED: "12345",
      FLUXER_LEVEL_ROLE_BUD: "67890",
      FLUXER_LEVEL_ROLE_SPROUT: "bad",
    };

    expect(tiersFromEnv(mixed, "fluxer")).toEqual([
      { level: 0, name: "Seed", key: "LEVEL_ROLE_SEED", roleId: "12345" },
      { level: 5, name: "Bud", key: "LEVEL_ROLE_BUD", roleId: "67890" },
    ]);
    expect(tiersFromEnv(mixed)).toEqual([
      { level: 0, name: "Seed", key: "LEVEL_ROLE_SEED", roleId: ROLES.SEED },
      { level: 5, name: "Bud", key: "LEVEL_ROLE_BUD", roleId: ROLES.BUD },
    ]);
  });

  it("picks the highest tier reached", () => {
    expect(tierFor(0, tiers)?.name).toBe("Seed");
    expect(tierFor(4, tiers)?.name).toBe("Seed");
    expect(tierFor(5, tiers)?.name).toBe("Bud");
    expect(tierFor(14, tiers)?.name).toBe("Bud");
    expect(tierFor(15, tiers)?.name).toBe("Sprout");
    expect(tierFor(29, tiers)?.name).toBe("Sprout");
    expect(tierFor(30, tiers)?.name).toBe("Sapling");
    expect(tierFor(49, tiers)?.name).toBe("Sapling");
    expect(tierFor(50, tiers)?.name).toBe("Lofty");
    expect(tierFor(79, tiers)?.name).toBe("Lofty");
    expect(tierFor(80, tiers)?.name).toBe("Canopy");
    expect(tierFor(250, tiers)?.name).toBe("Canopy");
  });

  it("adds the first tier a member earns", () => {
    expect(roleChanges([], byName("Seed"), tiers)).toEqual({
      add: [ROLES.SEED],
      remove: [],
      target: byName("Seed"),
    });
    expect(roleChanges([], byName("Bud"), tiers)).toEqual({
      add: [ROLES.BUD],
      remove: [],
      target: byName("Bud"),
    });
  });

  it("removes seed when bud is earned", () => {
    expect(roleChanges([ROLES.SEED], byName("Bud"), tiers)).toEqual({
      add: [ROLES.BUD],
      remove: [ROLES.SEED],
      target: byName("Bud"),
    });
  });

  it("swaps a lower tier for the earned one", () => {
    expect(roleChanges([ROLES.BUD], byName("Sprout"), tiers)).toEqual({
      add: [ROLES.SPROUT],
      remove: [ROLES.BUD],
      target: byName("Sprout"),
    });
  });

  it("drops every lower tier when jumping ranks", () => {
    expect(roleChanges([ROLES.BUD, ROLES.SPROUT], byName("Canopy"), tiers)).toEqual({
      add: [ROLES.CANOPY],
      remove: [ROLES.BUD, ROLES.SPROUT],
      target: byName("Canopy"),
    });
  });

  it("does nothing when the earned tier is already held", () => {
    expect(roleChanges([ROLES.SPROUT], byName("Sprout"), tiers)).toEqual({
      add: [],
      remove: [],
      target: byName("Sprout"),
    });
  });

  it("swaps sprout for sapling at level 30", () => {
    expect(roleChanges([ROLES.SPROUT], byName("Sapling"), tiers)).toEqual({
      add: [ROLES.SAPLING],
      remove: [ROLES.SPROUT],
      target: byName("Sapling"),
    });
  });

  it("keeps sapling across levels 31 and 32", () => {
    expect(roleChanges([ROLES.SAPLING], byName("Sapling"), tiers)).toEqual({
      add: [],
      remove: [],
      target: byName("Sapling"),
    });
  });

  it("cleans up a lower tier without reporting a new tier", () => {
    expect(roleChanges([ROLES.SEED, ROLES.BUD], byName("Bud"), tiers)).toEqual({
      add: [],
      remove: [ROLES.SEED],
      target: byName("Bud"),
    });
    expect(roleChanges([ROLES.SEED, ROLES.SAPLING], byName("Sapling"), tiers)).toEqual({
      add: [],
      remove: [ROLES.SEED],
      target: byName("Sapling"),
    });
  });

  it("keeps a manually granted higher tier", () => {
    expect(roleChanges([ROLES.CANOPY], byName("Bud"), tiers)).toEqual({
      add: [],
      remove: [],
      target: byName("Canopy"),
    });
    expect(roleChanges([ROLES.CANOPY, ROLES.BUD], byName("Sprout"), tiers)).toEqual({
      add: [],
      remove: [ROLES.BUD],
      target: byName("Canopy"),
    });
  });

  it("ignores unrelated roles", () => {
    expect(roleChanges(["999999999999999999"], byName("Bud"), tiers)).toEqual({
      add: [ROLES.BUD],
      remove: [],
      target: byName("Bud"),
    });
  });

  it("does nothing before the first tier", () => {
    expect(roleChanges([ROLES.BUD], null, tiers)).toEqual({
      add: [],
      remove: [],
      target: byName("Bud"),
    });
    expect(roleChanges([], null, tiers)).toEqual({ add: [], remove: [], target: null });
  });
});
