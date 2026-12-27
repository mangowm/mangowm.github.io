import {
  CATEGORIES,
  GLOBAL_CATEGORY_ORDER,
  GLOBAL_META,
  type CategoryId,
  type GlobalDef,
} from "@mangowm.github.io/config/catalog";

export type GlobalGroupId = CategoryId | "colors" | "startup";

interface GlobalGroupDef {
  id: GlobalGroupId;
  label: string;
}

// Reference presentation: keep catalog categories that stand on their own and
// fold small or awkward ones into the closest useful section.
const CATEGORY_REDIRECTS: Partial<Record<CategoryId, GlobalGroupId>> = {
  focus: "behaviour",
  floating: "window",
  security: "behaviour",
  system: "behaviour",
};

const categoryGroups: GlobalGroupDef[] = GLOBAL_CATEGORY_ORDER.flatMap((id) => {
  if (CATEGORY_REDIRECTS[id]) return [];
  return [{ id, label: CATEGORIES[id].label }];
});

const appearanceIndex = categoryGroups.findIndex((group) => group.id === "appearance");

export const GLOBAL_GROUPS: readonly GlobalGroupDef[] = [
  ...categoryGroups.slice(0, appearanceIndex + 1),
  { id: "colors", label: "Colors" },
  ...categoryGroups.slice(appearanceIndex + 1),
  { id: "startup", label: "Startup" },
];

export const GLOBAL_GROUP_LABELS: Record<GlobalGroupId, string> = Object.fromEntries(
  GLOBAL_GROUPS.map((group) => [group.id, group.label]),
) as Record<GlobalGroupId, string>;

export function groupForOption(option: GlobalDef): GlobalGroupId {
  if (option.type === "color") return "colors";
  const category = GLOBAL_META[option.key]?.category ?? "behaviour";
  return CATEGORY_REDIRECTS[category] ?? category;
}
