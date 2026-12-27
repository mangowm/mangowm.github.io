import { describe, expect, it } from "vite-plus/test";
import { canonicalSchema } from "./canonical-schema";

describe("config examples", () => {
  it("renders the binding example in .conf and .toml", () => {
    const { conf, toml } = canonicalSchema.bindingExample;

    expect(conf).toContain("key_mode = default");
    expect(conf).toContain("bind = SUPER,Return,spawn,foot");
    expect(conf).toContain("bindl = CTRL,comma,spawn,brightnessctl set 10%+");
    expect(conf).toContain("bindn = SUPER,space,toggleoverview");
    expect(conf).not.toContain("{");

    expect(toml).toContain("[bind.default]");
    expect(toml).toContain('"SUPER+Return" = "spawn,foot"');
    expect(toml).toContain("[bind.default.lock]");
    expect(toml).toContain("[bind.default.norepeat]");
    expect(toml).not.toContain("{");
  });

  it("renders every rule example in both formats", () => {
    for (const rule of canonicalSchema.ruleSections) {
      expect(rule.examples?.length).toBeGreaterThan(0);
      const example = rule.examples?.[0];
      expect(example?.conf.startsWith(`${rule.key} = `)).toBe(true);
      expect(example?.toml.startsWith(`[[rule.${rule.key}]]`)).toBe(true);
      expect(example?.conf).not.toContain("{");
      expect(example?.toml).not.toContain("{");
    }
  });
});
