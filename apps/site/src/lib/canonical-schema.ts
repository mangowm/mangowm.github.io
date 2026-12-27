import {
  BINDING_EXAMPLE,
  BINDING_FLAG_DESCRIPTIONS,
  BINDING_KEYWORDS,
  CATEGORIES,
  DIRECTIVES,
  DISPATCHER_ALIASES,
  DISPATCHER_ARG_KIND_LABELS,
  DISPATCHER_ARG_META,
  DISPATCHER_ARGS,
  DISPATCHER_CATEGORIES,
  DISPATCHER_CATEGORY_ORDER,
  DISPATCHER_DESCRIPTIONS,
  DISPATCHER_EXAMPLES,
  DISPATCHERS,
  GLOBAL_META,
  GLOBALS,
  RULES,
  RULE_FIELD_META,
} from "@mangowm.github.io/config/catalog";
import type {
  BindingFlag,
  CategoryId,
  DispatcherArgKind,
  GlobalDef,
  RuleDef,
  RuleFieldDef,
} from "@mangowm.github.io/config/catalog";
import { MANGO_VERSION, schema } from "@mangowm.github.io/config/schema";
import { formatBindingExample, formatRuleExample, type ConfigExample } from "./config-examples";
import {
  GLOBAL_GROUPS,
  GLOBAL_GROUP_LABELS,
  groupForOption,
  type GlobalGroupId,
} from "./schema-groups";

interface JsonNode {
  $ref?: string;
  type?: string;
  title?: string;
  description?: string;
  const?: unknown;
  default?: unknown;
  examples?: readonly unknown[];
  enum?: readonly unknown[];
  oneOf?: readonly { const?: unknown; title?: string }[];
  minimum?: number;
  maximum?: number;
  pattern?: string;
  uniqueItems?: boolean;
  items?: JsonNode;
  properties?: Record<string, JsonNode>;
  additionalProperties?: JsonNode | boolean;
  propertyNames?: JsonNode;
  anyOf?: readonly { required?: readonly string[] }[];
  dependentRequired?: Record<string, readonly string[]>;
  dependentSchemas?: Record<string, unknown>;
}

interface RootSchema {
  $schema?: string;
  $id?: string;
  title?: string;
  description?: string;
  properties?: Record<string, JsonNode>;
  $defs?: Record<string, JsonNode>;
}

export type EntryKind =
  | "boolean"
  | "integer"
  | "number"
  | "string"
  | "enum"
  | "color"
  | "curve"
  | "preset"
  | "layout"
  | "keybinding"
  | "tag"
  | "array"
  | "object"
  | "binding";

export interface EntryConstraint {
  label: string;
  value: string;
}

export interface EntryEnumValue {
  value: string;
  label: string;
}

export interface SchemaEntry {
  id: string;
  path: string;
  key: string;
  label: string;
  description: string;
  kind: EntryKind;
  typeLabel: string;
  typeSignature: string;
  optional: boolean;
  defaultLabel?: string;
  defaultColor?: string;
  constraints: EntryConstraint[];
  enumValues?: EntryEnumValue[];
  examples?: string[];
  searchTerms?: readonly string[];
  group?: GlobalGroupId;
  groupLabel: string;
  sectionId: string;
}

export interface GlobalGroup {
  id: GlobalGroupId;
  label: string;
  entries: SchemaEntry[];
}

export interface RuleSection {
  key: string;
  label: string;
  description: string;
  entries: SchemaEntry[];
  constraints: string[];
  examples?: ConfigExample[];
}

export interface BindingInfo {
  flags: string[];
  actionDescription: string;
  actionCountDescription: string;
}

export interface DispatcherArgDetail {
  name: string;
  label: string;
  description: string;
  kind: DispatcherArgKind;
  kindLabel: string;
  required: boolean;
  placeholder?: string;
}

export interface DispatcherArgInfo {
  name: string;
  category: CategoryId;
  categoryLabel: string;
  args: string[];
  description: string;
  aliases: readonly string[];
  examples: readonly string[];
  argDetails: DispatcherArgDetail[];
}

export interface DispatcherGroup {
  id: CategoryId;
  label: string;
  entries: DispatcherArgInfo[];
}

export interface TopLevelKey {
  key: string;
  label: string;
  description: string;
  typeLabel: string;
  sectionId: string;
}

const root = schema as unknown as RootSchema;
const rootProperties = root.properties ?? {};
const globalProperties = rootProperties.global?.properties ?? {};
const ruleProperties = rootProperties.rule?.properties ?? {};
const bindingNode = root.$defs?.KeyBindingNode;
const actionNode = root.$defs?.Action;

const DIRECTIVE_KEYS = DIRECTIVES.map((directive) => directive.key);
const BINDING_KEYS = Object.values(BINDING_KEYWORDS);

function typeLabelForGlobal(option: GlobalDef): string {
  switch (option.type) {
    case "bool":
      return "boolean";
    case "int":
      return "integer";
    case "float":
      return "number";
    case "string":
      return "string";
    case "enum":
      return "enum";
    case "color":
      return "color";
    case "curve":
      return "curve";
    case "preset":
      return "number[]";
    case "layout-array":
      return "layout[]";
  }
}

function kindForGlobal(option: GlobalDef): EntryKind {
  switch (option.type) {
    case "bool":
      return "boolean";
    case "int":
      return "integer";
    case "float":
      return "number";
    case "string":
      return "string";
    case "enum":
      return "enum";
    case "color":
      return "color";
    case "curve":
      return "curve";
    case "preset":
      return "preset";
    case "layout-array":
      return "layout";
  }
}

function kindForRuleField(field: RuleFieldDef): EntryKind {
  switch (field.type) {
    case "bool":
      return "boolean";
    case "int":
      return "integer";
    case "float":
      return "number";
    case "string":
    case "device-name":
      return "string";
    case "enum":
      return "enum";
    case "color":
      return "color";
    case "key-binding":
      return "keybinding";
    case "tag-id":
    case "tag-mask":
      return "tag";
  }
}

function typeLabelForRuleField(field: RuleFieldDef): string {
  switch (field.type) {
    case "bool":
      return "boolean";
    case "int":
      return "integer";
    case "float":
      return "number";
    case "string":
      return "string";
    case "device-name":
      return "device name";
    case "enum":
      return "enum";
    case "color":
      return "color";
    case "key-binding":
      return "key binding";
    case "tag-id":
      return "tag id";
    case "tag-mask":
      return "tag mask";
  }
}

function formatUnion(values: readonly unknown[]): string {
  if (values.length > 8) return `enum (${values.length} values)`;
  if (values.length === 0) return "never";
  return values
    .map((value) => (typeof value === "string" ? JSON.stringify(value) : String(value)))
    .join(" | ");
}

function typeSignatureForGlobal(option: GlobalDef, node: JsonNode | undefined): string {
  switch (option.type) {
    case "bool":
      return "boolean";
    case "int":
      return "integer";
    case "float":
      return "number";
    case "string":
      return "string";
    case "color":
      return '"0xRRGGBBAA"';
    case "curve":
      return "[number, number, number, number]";
    case "preset":
      return "number[]";
    case "layout-array":
      return "Layout[]";
    case "enum": {
      const values = node?.enum ?? option.options?.map((value) => value.value) ?? [];
      return formatUnion(values);
    }
  }
}

function typeSignatureForRuleField(field: RuleFieldDef, node: JsonNode | undefined): string {
  switch (field.type) {
    case "bool":
      return "boolean";
    case "int":
      return "integer";
    case "float":
      return "number";
    case "string":
    case "device-name":
      return "string";
    case "color":
      return '"0xRRGGBBAA"';
    case "enum": {
      const values = node?.enum ?? field.options.map((option) => option.value);
      return formatUnion(values);
    }
    case "key-binding":
      return "string";
    case "tag-id":
      return 'number | "*"';
    case "tag-mask":
      return "[0] | number[]";
  }
}

function formatScalar(value: unknown): string {
  if (typeof value === "string") return value === "" ? '""' : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null) return "null";
  return JSON.stringify(value);
}

function formatDefault(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    return value.length === 0 ? "[]" : `[${value.map(formatScalar).join(", ")}]`;
  }
  return formatScalar(value);
}

function formatExamples(values: readonly unknown[] | undefined): string[] | undefined {
  if (!values?.length) return undefined;
  return values.map((value) => formatDefault(value) ?? "");
}

function enumValuesFromNode(node: JsonNode | undefined): EntryEnumValue[] | undefined {
  const branches = node?.oneOf;
  if (branches?.length) {
    return branches.map((branch) => ({
      value: String(branch.const),
      label: branch.title ?? String(branch.const),
    }));
  }

  const values = node?.items?.enum ?? node?.enum;
  if (!values?.length) return undefined;
  return values.map((value) => ({
    value: String(value),
    label: String(value),
  }));
}

function constraintsFromNode(node: JsonNode | undefined): EntryConstraint[] {
  if (!node) return [];

  const constraints: EntryConstraint[] = [];

  if (node.minimum !== undefined && node.maximum !== undefined) {
    constraints.push({ label: "Range", value: `${node.minimum} to ${node.maximum}` });
  } else if (node.minimum !== undefined) {
    constraints.push({ label: "Min", value: String(node.minimum) });
  } else if (node.maximum !== undefined) {
    constraints.push({ label: "Max", value: String(node.maximum) });
  }

  if (node.uniqueItems) {
    constraints.push({ label: "Unique", value: "yes" });
  }

  return constraints;
}

function makeGlobalEntry(option: GlobalDef, node: JsonNode | undefined): SchemaEntry {
  const group = groupForOption(option);
  const enumValues =
    option.type === "enum"
      ? option.options?.map((value) => ({ value: value.value, label: value.label }))
      : option.type === "layout-array"
        ? enumValuesFromNode(node)
        : undefined;

  const constraints = constraintsFromNode(node);
  if (option.type === "curve") {
    constraints.unshift({ label: "Curve", value: "x1, y1, x2, y2" });
  }
  if (option.type === "preset") {
    constraints.unshift({ label: "Values", value: "0.1 to 1" });
  }

  return {
    id: `global-${option.key}`,
    path: `global.${option.key}`,
    key: option.key,
    label: node?.title ?? option.label,
    description: node?.description ?? option.description,
    kind: kindForGlobal(option),
    typeLabel: typeLabelForGlobal(option),
    typeSignature: typeSignatureForGlobal(option, node),
    optional: true,
    defaultLabel: formatDefault(node?.default),
    defaultColor:
      option.type === "color" && typeof node?.default === "string" ? node.default : undefined,
    constraints,
    enumValues,
    examples: formatExamples(node?.examples ?? option.examples),
    searchTerms: GLOBAL_META[option.key]?.aliases,
    group,
    groupLabel: GLOBAL_GROUP_LABELS[group],
    sectionId: `group-${group}`,
  };
}

function makeDirectiveEntry(key: string, node: JsonNode | undefined): SchemaEntry {
  return {
    id: `global-${key}`,
    path: `global.${key}`,
    key,
    label: node?.title ?? key,
    description: node?.description ?? "",
    kind: "array",
    typeLabel: "string[]",
    typeSignature: "string[]",
    optional: true,
    defaultLabel: formatDefault(node?.default),
    constraints: constraintsFromNode(node),
    group: "startup",
    groupLabel: GLOBAL_GROUP_LABELS.startup,
    sectionId: "group-startup",
  };
}

function makeRuleEntry(
  rule: RuleDef,
  field: RuleFieldDef,
  node: JsonNode | undefined,
): SchemaEntry {
  const constraints = constraintsFromNode(node);

  if (field.type === "key-binding") {
    constraints.unshift({ label: "Format", value: "e.g. SUPER-XF86AudioMute" });
  }
  if (field.type === "tag-id") {
    constraints.unshift({ label: "Tags", value: "0 to 31 or *" });
  }
  if (field.type === "tag-mask") {
    constraints.unshift({ label: "Tags", value: "[0] or 1 to 31" });
  }

  const enumValues =
    field.type === "enum" && field.options.length > 0
      ? field.options.map((option) => ({ value: option.value, label: option.label }))
      : enumValuesFromNode(node);

  return {
    id: `rule-${rule.key}-${field.key}`,
    path: `rule.${rule.key}.${field.key}`,
    key: field.key,
    label: node?.title ?? field.label,
    description: node?.description ?? field.description,
    kind: kindForRuleField(field),
    typeLabel: typeLabelForRuleField(field),
    typeSignature: typeSignatureForRuleField(field, node),
    optional: true,
    constraints,
    enumValues,
    examples: formatExamples(node?.examples ?? field.examples),
    searchTerms: RULE_FIELD_META[rule.key]?.[field.key]?.aliases,
    groupLabel: rule.label,
    sectionId: `rule-${rule.key}`,
  };
}

function makeEnvEntry(key: "env" | "var", node: JsonNode | undefined): SchemaEntry {
  const constraints: EntryConstraint[] = [{ label: "Values", value: "string" }];

  if (key === "env") {
    constraints.unshift({ label: "Keys", value: "non-empty" });
  } else {
    constraints.unshift({ label: "Keys", value: "[A-Za-z_][A-Za-z0-9_]*" });
  }

  return {
    id: key,
    path: key,
    key,
    label: node?.title ?? key,
    description: node?.description ?? "",
    kind: "object",
    typeLabel: "string map",
    typeSignature: "Record<string, string>",
    optional: true,
    constraints,
    groupLabel: "Environment & Variables",
    sectionId: "env-var",
  };
}

function makeBindingEntry(key: string, node: JsonNode | undefined): SchemaEntry {
  return {
    id: `binding-${key}`,
    path: key,
    key,
    label: node?.title ?? key,
    description: node?.description ?? "",
    kind: "binding",
    typeLabel: "binding map",
    typeSignature: "Record<string, BindingNode>",
    optional: true,
    constraints: [{ label: "Value", value: "BindingNode" }],
    groupLabel: "Bindings",
    sectionId: "bindings",
  };
}

function makeActionEntry(key: string, node: JsonNode | undefined): SchemaEntry {
  const constraints: EntryConstraint[] = [];

  if (key === "dispatcher") {
    constraints.push({
      label: "Values",
      value: `${node?.enum?.length ?? 0} dispatchers (listed below)`,
    });
  }
  if (key === "variable" && node?.pattern) {
    constraints.push({ label: "Pattern", value: node.pattern });
  }

  return {
    id: `action-${key}`,
    path: `action.${key}`,
    key,
    label: node?.title ?? key,
    description:
      key === "dispatcher"
        ? "A dispatcher name."
        : key === "args"
          ? "Raw text after the first comma, validated for the selected dispatcher."
          : (node?.description ?? ""),
    kind: key === "dispatcher" ? "enum" : "string",
    typeLabel: key === "dispatcher" ? "enum" : "string",
    typeSignature: key === "dispatcher" ? formatUnion(node?.enum ?? []) : "string",
    optional: true,
    constraints,
    groupLabel: "Action object",
    sectionId: "bindings",
  };
}

function bindingFlagDescription(key: string): string | undefined {
  return key in BINDING_FLAG_DESCRIPTIONS
    ? BINDING_FLAG_DESCRIPTIONS[key as BindingFlag]
    : undefined;
}

function makeBindingNodeEntry(key: string, node: JsonNode | undefined): SchemaEntry {
  return {
    id: `binding-node-${key}`,
    path: `KeyBindingNode.${key}`,
    key,
    label: key,
    description: bindingFlagDescription(key) ?? node?.description ?? "",
    kind: "binding",
    typeLabel: "binding node",
    typeSignature: "binding node",
    optional: true,
    constraints: [],
    groupLabel: "Binding node",
    sectionId: "bindings",
  };
}

function makeRuleConstraints(rule: RuleDef, node: JsonNode | undefined): string[] {
  if (!node) return [];

  const constraints: string[] = [];
  const matchFields = (node.anyOf ?? [])
    .map((variant) => variant.required?.join(" and "))
    .filter((value): value is string => Boolean(value));

  if (matchFields.length) {
    constraints.push(
      `Match at least one of: ${matchFields.map((value) => `\`${value}\``).join(", ")}.`,
    );
  }

  for (const [key, required] of Object.entries(node.dependentRequired ?? {})) {
    constraints.push(
      `Setting \`${key}\` also requires ${required.map((value) => `\`${value}\``).join(", ")}.`,
    );
  }

  if (rule.key === "monitor_rule" && node.dependentSchemas?.custom) {
    constraints.push("When `custom` is false, set `width`, `height`, and `refresh` together.");
  }

  return constraints;
}

function topLevelSectionId(key: string): string {
  if (key === "global") return "group-appearance";
  if (key === "env" || key === "var") return "env-var";
  if (key === "rule") return "rule-monitor_rule";
  return "bindings";
}

function topLevelTypeLabel(key: string): string {
  if (key === "global") {
    return `object (${Object.keys(globalProperties).length} fields)`;
  }
  if (key === "env" || key === "var") return "string map";
  if (key === "rule") return `object (${RULES.length} arrays)`;
  return "binding map";
}

const globalEntries = GLOBALS.map((option) =>
  makeGlobalEntry(option, globalProperties[option.key]),
);

const directiveEntries = DIRECTIVE_KEYS.map((key) =>
  makeDirectiveEntry(key, globalProperties[key]),
);

const ruleSections: RuleSection[] = RULES.map((rule) => {
  const ruleNode = ruleProperties[rule.key];
  const fieldProperties = ruleNode?.items?.properties ?? {};

  return {
    key: rule.key,
    label: rule.label,
    description: rule.description,
    entries: rule.fields.map((field) => makeRuleEntry(rule, field, fieldProperties[field.key])),
    constraints: makeRuleConstraints(rule, ruleNode?.items),
    examples: rule.examples?.map((example) => formatRuleExample(rule.key, example)),
  };
});

const envVarEntries = [
  makeEnvEntry("env", rootProperties.env),
  makeEnvEntry("var", rootProperties.var),
];

const bindingEntries = BINDING_KEYS.map((key) => makeBindingEntry(key, rootProperties[key]));

const actionEntries = Object.entries(actionNode?.properties ?? {}).map(([key, node]) =>
  makeActionEntry(key, node),
);

const bindingNodeEntries = Object.entries(bindingNode?.properties ?? {}).map(([key, node]) =>
  makeBindingNodeEntry(key, node),
);

const groups: GlobalGroup[] = GLOBAL_GROUPS.map((group) => ({
  ...group,
  entries:
    group.id === "startup"
      ? directiveEntries
      : globalEntries.filter((entry) => entry.group === group.id),
})).filter((group) => group.entries.length > 0);

const baseEntries: SchemaEntry[] = [
  ...globalEntries,
  ...directiveEntries,
  ...ruleSections.flatMap((rule) => rule.entries),
  ...envVarEntries,
  ...bindingEntries,
  ...actionEntries,
  ...bindingNodeEntries,
];

const sectionIds = [
  "overview",
  "bindings",
  "dispatchers",
  "env-var",
  ...groups.map((group) => `group-${group.id}`),
  ...ruleSections.map((rule) => `rule-${rule.key}`),
];

const topLevelKeys: TopLevelKey[] = Object.entries(rootProperties).map(([key, node]) => ({
  key,
  label: node.title ?? key,
  description: node.description ?? "",
  typeLabel: topLevelTypeLabel(key),
  sectionId: topLevelSectionId(key),
}));

const dispatcherArgs: DispatcherArgInfo[] = DISPATCHERS.map((name) => {
  const category = DISPATCHER_CATEGORIES[name];
  const argDetails: DispatcherArgDetail[] = DISPATCHER_ARG_META[name].map((arg) => ({
    name: arg.name,
    label: arg.label,
    description: arg.description,
    kind: arg.kind,
    kindLabel: DISPATCHER_ARG_KIND_LABELS[arg.kind],
    required: arg.required,
    ...(arg.placeholder === undefined ? {} : { placeholder: arg.placeholder }),
  }));

  return {
    name,
    category,
    categoryLabel: CATEGORIES[category].label,
    args: DISPATCHER_ARGS[name].map((kind) => DISPATCHER_ARG_KIND_LABELS[kind]),
    description: DISPATCHER_DESCRIPTIONS[name],
    aliases: DISPATCHER_ALIASES[name] ?? [],
    examples: DISPATCHER_EXAMPLES[name] ?? [],
    argDetails,
  };
});

const dispatcherGroups: DispatcherGroup[] = DISPATCHER_CATEGORY_ORDER.map((id) => ({
  id,
  label: CATEGORIES[id].label,
  entries: dispatcherArgs.filter((dispatcher) => dispatcher.category === id),
})).filter((group) => group.entries.length > 0);

const dispatcherEntries: SchemaEntry[] = dispatcherArgs.map((dispatcher) => ({
  id: `dispatcher-${dispatcher.name}`,
  path: `bind.${dispatcher.name}`,
  key: dispatcher.name,
  label: dispatcher.args.length > 0 ? dispatcher.args.join(", ") : "No arguments",
  description: dispatcher.description,
  kind: "binding",
  typeLabel: "dispatcher",
  typeSignature: dispatcher.args.length > 0 ? dispatcher.args.join(", ") : "no arguments",
  optional: true,
  constraints: [],
  searchTerms: [
    ...dispatcher.aliases,
    ...dispatcher.examples,
    ...dispatcher.argDetails.flatMap((arg) => [arg.label, arg.description]),
  ],
  groupLabel: "Dispatchers",
  sectionId: "dispatchers",
}));

const allEntries: SchemaEntry[] = [...baseEntries, ...dispatcherEntries];

const bindingInfo: BindingInfo = {
  flags: bindingNode?.properties ? Object.keys(bindingNode.properties) : [],
  actionDescription: actionNode?.description ?? "",
  actionCountDescription: "A trigger holds one action, or several under a conflict node.",
};

export const canonicalSchema = {
  version: MANGO_VERSION,
  id: root.$id ?? `https://mangowm.github.io/config/${MANGO_VERSION}/schema.json`,
  title: root.title ?? "mangowm configuration",
  description: root.description ?? "",
  groups,
  ruleSections,
  envVarEntries,
  bindingEntries,
  actionEntries,
  bindingNodeEntries,
  bindingInfo,
  bindingExample: formatBindingExample(BINDING_EXAMPLE),
  dispatcherArgs,
  dispatcherGroups,
  topLevelKeys,
  sectionIds,
  allEntries,
};

export const schemaStats = {
  globalOptions: GLOBALS.length,
  directives: directiveEntries.length,
  ruleTypes: RULES.length,
  ruleFields: ruleSections.reduce((count, rule) => count + rule.entries.length, 0),
  totalEntries: allEntries.length,
};

export interface SearchHit {
  entry: SchemaEntry;
  score: number;
}

const searchIndex = allEntries.map((entry) => ({
  entry,
  text: [
    entry.path,
    entry.key,
    entry.label,
    entry.description,
    entry.groupLabel,
    entry.typeLabel,
    entry.defaultLabel ?? "",
    ...(entry.enumValues?.map((value) => `${value.label} ${value.value}`) ?? []),
    ...(entry.searchTerms ?? []),
  ]
    .join(" ")
    .toLowerCase(),
}));

export function searchEntries(query: string): SearchHit[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  const tokens = normalized.split(/\s+/);
  const hits: SearchHit[] = [];

  for (const item of searchIndex) {
    if (!tokens.every((token) => item.text.includes(token))) continue;

    const key = item.entry.key.toLowerCase();
    const path = item.entry.path.toLowerCase();
    const label = item.entry.label.toLowerCase();

    let score = 4;
    if (key === normalized || path === normalized) score = 0;
    else if (key.startsWith(normalized) || path.startsWith(normalized)) score = 1;
    else if (key.includes(normalized) || path.includes(normalized)) score = 2;
    else if (label.includes(normalized)) score = 3;

    hits.push({ entry: item.entry, score });
  }

  return hits.sort((a, b) => a.score - b.score || a.entry.path.localeCompare(b.entry.path));
}

export function colorValue(value: string) {
  const match = /^0[xX]([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(
    value,
  );
  if (!match) return null;

  const red = match[1] ?? "00";
  const green = match[2] ?? "00";
  const blue = match[3] ?? "00";
  const alpha = match[4] ?? "ff";
  return {
    hex: `#${red}${green}${blue}`,
    rgba: `rgba(${Number.parseInt(red, 16)}, ${Number.parseInt(green, 16)}, ${Number.parseInt(blue, 16)}, ${Number.parseInt(alpha, 16) / 255})`,
  };
}
