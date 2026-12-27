import {
  serializeConf,
  serializeToml,
  type CanonicalConfig,
  type RuleKey,
  type RuleRecord,
} from "@mangowm.github.io/config";

export interface ConfigExample {
  conf: string;
  toml: string;
}

function trimTrailingNewline(text: string): string {
  return text.replace(/\n$/, "");
}

export function formatConfigExample(config: CanonicalConfig): ConfigExample {
  return {
    conf: trimTrailingNewline(serializeConf(config)),
    toml: trimTrailingNewline(serializeToml(config)),
  };
}

export function formatRuleExample(
  ruleKey: RuleKey,
  example: Record<string, unknown>,
): ConfigExample {
  return formatConfigExample({
    rule: { [ruleKey]: [example as RuleRecord] },
  });
}

export function formatBindingExample(example: unknown): ConfigExample {
  return formatConfigExample(example as CanonicalConfig);
}
