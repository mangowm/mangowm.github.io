import { validPlatformId, type Platform } from "./platform.ts";

export const TIER_KEYS = [
  "LEVEL_ROLE_SEED",
  "LEVEL_ROLE_BUD",
  "LEVEL_ROLE_SPROUT",
  "LEVEL_ROLE_SAPLING",
  "LEVEL_ROLE_LOFTY",
  "LEVEL_ROLE_CANOPY",
] as const;

export type TierKey = (typeof TIER_KEYS)[number];

type FluxerTierKey = `FLUXER_${TierKey}`;

type TierDefinition = {
  level: number;
  name: string;
  key: TierKey;
};

export type Tier = TierDefinition & { roleId: string };

export type TierEnv = Partial<Record<TierKey | FluxerTierKey, string | undefined>>;

const TIERS: readonly TierDefinition[] = [
  { level: 0, name: "Seed", key: "LEVEL_ROLE_SEED" },
  { level: 5, name: "Bud", key: "LEVEL_ROLE_BUD" },
  { level: 15, name: "Sprout", key: "LEVEL_ROLE_SPROUT" },
  { level: 30, name: "Sapling", key: "LEVEL_ROLE_SAPLING" },
  { level: 50, name: "Lofty", key: "LEVEL_ROLE_LOFTY" },
  { level: 80, name: "Canopy", key: "LEVEL_ROLE_CANOPY" },
];

export function tiersFromEnv(
  env: TierEnv | null | undefined,
  platform: Platform = "discord",
): Tier[] {
  const source = env as Record<string, string | undefined> | null | undefined;

  return TIERS.map((tier) => ({
    ...tier,
    roleId: source?.[platform === "fluxer" ? `FLUXER_${tier.key}` : tier.key],
  }))
    .filter(
      (tier): tier is Tier & { roleId: string } =>
        typeof tier.roleId === "string" && validPlatformId(platform, tier.roleId),
    )
    .map(({ roleId, ...tier }) => ({ ...tier, roleId }));
}

export function tierFor(level: number, tiers: readonly Tier[]): Tier | null {
  let found: Tier | null = null;
  for (const tier of tiers) if (level >= tier.level) found = tier;
  return found;
}

export type RoleChange = {
  add: string[];
  remove: string[];
  target: Tier | null;
};

// Keep the highest tier. A manually granted higher tier wins.
export function roleChanges(
  currentRoles: unknown,
  earned: Tier | null,
  tiers: readonly Tier[],
): RoleChange {
  const current = new Set<string>();
  if (Array.isArray(currentRoles)) {
    for (const roleId of currentRoles) {
      if (typeof roleId === "string") current.add(roleId);
    }
  }

  let target: Tier | null = earned;
  for (const tier of tiers) {
    if (tier.level > (target?.level ?? -1) && current.has(tier.roleId)) target = tier;
  }

  if (!target) return { add: [], remove: [], target: null };

  const add = current.has(target.roleId) ? [] : [target.roleId];
  const remove = tiers
    .filter((tier) => tier.roleId !== target.roleId && current.has(tier.roleId))
    .map((tier) => tier.roleId);

  return { add, remove, target };
}
