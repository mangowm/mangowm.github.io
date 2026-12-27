import { describe, expect, it } from "vite-plus/test";
import { canonicalSchema, schemaStats, searchEntries } from "./canonical-schema";
import { GLOBAL_GROUPS } from "./schema-groups";

describe("canonical schema model", () => {
  it("covers every global option and directive", () => {
    const grouped = canonicalSchema.groups.reduce(
      (count, group) => count + group.entries.length,
      0,
    );

    expect(schemaStats.globalOptions).toBe(259);
    expect(schemaStats.directives).toBe(4);
    expect(grouped).toBe(schemaStats.globalOptions + schemaStats.directives);
  });

  it("covers every rule type and field", () => {
    expect(schemaStats.ruleTypes).toBe(6);
    expect(schemaStats.ruleFields).toBe(169);
    expect(canonicalSchema.ruleSections).toHaveLength(6);
  });

  it("renders monitor rule requirements", () => {
    const monitor = canonicalSchema.ruleSections.find((rule) => rule.key === "monitor_rule");
    expect(monitor?.constraints.length).toBeGreaterThan(0);
  });

  it("uses reference presentation categories without leftover catch-alls", () => {
    const groupIds = GLOBAL_GROUPS.map((group) => group.id);

    expect(groupIds).not.toContain("lifecycle");
    expect(groupIds).not.toContain("security");
    expect(groupIds).not.toContain("system");
    expect(groupIds).not.toContain("focus");
    expect(groupIds).not.toContain("floating");
    expect(groupIds).toContain("startup");

    const groupByKey = new Map(
      canonicalSchema.groups.flatMap((group) =>
        group.entries.map((entry) => [entry.key, group.id] as const),
      ),
    );

    expect(groupByKey.get("exec")).toBe("startup");
    expect(groupByKey.get("source_optional")).toBe("startup");
    expect(groupByKey.get("allow_shortcuts_inhibit")).toBe("behaviour");
    expect(groupByKey.get("allow_lock_transparent")).toBe("behaviour");
    expect(groupByKey.get("auto_reload_config")).toBe("behaviour");
    expect(groupByKey.get("focus_direction_only_zone_overlap")).toBe("behaviour");
    expect(groupByKey.get("float_full_to_top")).toBe("window");
  });

  it("assigns every group an entry list", () => {
    const knownGroups = new Set(GLOBAL_GROUPS.map((group) => group.id));

    for (const group of canonicalSchema.groups) {
      expect(knownGroups.has(group.id)).toBe(true);
      expect(group.entries.length).toBeGreaterThan(0);
    }

    for (const entry of canonicalSchema.allEntries) {
      if (entry.group) {
        expect(canonicalSchema.groups.some((group) => group.id === entry.group)).toBe(true);
      }
    }
  });

  it("keeps entry anchors unique", () => {
    const ids = canonicalSchema.allEntries.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("does not collide with section anchors", () => {
    const sectionIds = canonicalSchema.sectionIds;
    const entryIds = new Set(canonicalSchema.allEntries.map((entry) => entry.id));

    expect(new Set(sectionIds).size).toBe(sectionIds.length);
    for (const id of sectionIds) {
      expect(entryIds.has(id)).toBe(false);
    }
  });

  it("maps every entry and top-level key to a section", () => {
    const sections = new Set(canonicalSchema.sectionIds);
    for (const entry of canonicalSchema.allEntries) {
      expect(sections.has(entry.sectionId)).toBe(true);
    }
    for (const item of canonicalSchema.topLevelKeys) {
      expect(sections.has(item.sectionId)).toBe(true);
    }
  });

  it("uses rule enum labels", () => {
    const monitor = canonicalSchema.ruleSections.find((rule) => rule.key === "monitor_rule");
    const transform = monitor?.entries.find((entry) => entry.key === "rr");
    expect(transform?.enumValues?.[0]).toEqual({ value: "0", label: "Normal" });
  });

  it("carries dispatcher argument kinds", () => {
    expect(canonicalSchema.dispatcherArgs).toHaveLength(97);
    expect(canonicalSchema.dispatcherArgs.find((item) => item.name === "spawn")?.args).toEqual([
      "free text",
    ]);
    expect(
      canonicalSchema.dispatcherArgs.find((item) => item.name === "reload_config")?.args,
    ).toEqual([]);
    expect(
      canonicalSchema.dispatcherArgs.find((item) => item.name === "focusstack")?.argDetails[0]
        ?.kindLabel,
    ).toBe("next/prev/stack");
  });

  it("describes binding flags from the catalog", () => {
    const norepeat = canonicalSchema.bindingNodeEntries.find((entry) => entry.key === "norepeat");
    expect(norepeat?.description.length).toBeGreaterThan(0);
  });

  it("searches keys, enum values, and dispatchers", () => {
    expect(searchEntries("blur").length).toBeGreaterThan(0);
    expect(searchEntries("monitor_rule").length).toBeGreaterThan(0);
    expect(searchEntries("spawn").some((hit) => hit.entry.id === "dispatcher-spawn")).toBe(true);
  });
});
