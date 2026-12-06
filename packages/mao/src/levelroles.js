const SNOWFLAKE = /^\d{17,20}$/;

const TIERS = [
  { level: 0, name: "Seed", key: "LEVEL_ROLE_SEED" },
  { level: 5, name: "Bud", key: "LEVEL_ROLE_BUD" },
  { level: 15, name: "Sprout", key: "LEVEL_ROLE_SPROUT" },
  { level: 30, name: "Sapling", key: "LEVEL_ROLE_SAPLING" },
  { level: 50, name: "Lofty", key: "LEVEL_ROLE_LOFTY" },
  { level: 80, name: "Canopy", key: "LEVEL_ROLE_CANOPY" },
];

export function tiersFromEnv(env) {
  return TIERS.map((tier) => ({ ...tier, roleId: env?.[tier.key] })).filter(
    (tier) => typeof tier.roleId === "string" && SNOWFLAKE.test(tier.roleId),
  );
}

export function tierFor(level, tiers) {
  let found = null;
  for (const tier of tiers) if (level >= tier.level) found = tier;
  return found;
}

// Keep the highest tier. A manually granted higher tier wins.
export function roleChanges(currentRoles, earned, tiers) {
  const current = new Set(Array.isArray(currentRoles) ? currentRoles : []);

  let target = earned ?? null;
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
