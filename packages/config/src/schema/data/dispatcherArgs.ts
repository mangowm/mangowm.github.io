// Derived from src/config/binding_parse.c parse_func_name and docs/bindings/keys.md.
import { VARIABLE_PATTERN } from "../core";
import { GLOBALS } from "./globals";
import { LAYOUTS } from "./layouts";
import { ALL_TAGS, TAG_MASK_PATTERN } from "./tags";

export type DispatcherArgKind =
  | "direction"
  | "circle"
  | "focus-stack"
  | "overcircle"
  | "int"
  | "float"
  | "bool"
  | "tag-mask"
  | "layout"
  | "monitor"
  | "option"
  | "string"
  | "free"
  | "mouse-action"
  | "force"
  | "switcher"
  | "on-off"
  | "prev-next"
  | "index100"
  | "unit-float"
  | "workspace-overview";

export const DISPATCHER_ARG_KIND_LABELS: Record<DispatcherArgKind, string> = {
  direction: "direction",
  circle: "next/prev",
  "focus-stack": "next/prev/stack",
  overcircle: "next/prev/current",
  int: "integer",
  float: "number",
  bool: "0/1",
  "tag-mask": "tag mask",
  layout: "layout",
  monitor: "monitor",
  option: "option",
  string: "text",
  free: "free text",
  "mouse-action": "mouse action",
  force: "force/unforce",
  switcher: "switcher",
  "on-off": "on/off",
  "prev-next": "prev/next",
  index100: "0 to 100",
  "unit-float": "0 to 1",
  "workspace-overview": "all/occupied/scroll",
};

export const DISPATCHER_ARG_OPTIONS = {
  direction: ["left", "right", "up", "down", "alldir"],
  circle: ["next", "prev"],
  "focus-stack": ["next", "prev", "stack_next", "stack_prev"],
  overcircle: ["next", "prev", "current_next", "current_prev"],
  switcher: ["next", "prev", "all_next", "all_prev", "all_tag_next", "all_tag_prev"],
  "prev-next": ["prev", "next"],
  "mouse-action": ["curmove", "curresize", "curnormal", "curpressed"],
  force: ["force", "unforce"],
  "on-off": ["on", "off", "toggle"],
  bool: ["0", "1"],
  "tag-mask": ALL_TAGS.map(String),
  layout: [...LAYOUTS],
  "workspace-overview": ["all", "occupied", "scroll_all", "scroll_occupied"],
} as const satisfies Partial<Record<DispatcherArgKind, readonly string[]>>;

function ci(value: string): string {
  return value
    .split("")
    .map((char) => (/[a-z]/.test(char) ? `[${char}${char.toUpperCase()}]` : char))
    .join("");
}

function optionPattern(values: readonly string[], insensitive = false): string {
  return `(?:${values.map(insensitive ? ci : (value) => value).join("|")})`;
}

const DIRECTION = optionPattern(DISPATCHER_ARG_OPTIONS.direction, true);
const CIRCLE = optionPattern(DISPATCHER_ARG_OPTIONS.circle, true);
const FOCUS_STACK = optionPattern(DISPATCHER_ARG_OPTIONS["focus-stack"], true);
const OVERCIRCLE = optionPattern(DISPATCHER_ARG_OPTIONS.overcircle, true);
const MOUSE_ACTION = optionPattern(DISPATCHER_ARG_OPTIONS["mouse-action"], true);
const FORCE = optionPattern(DISPATCHER_ARG_OPTIONS.force, true);
const SWITCHER = optionPattern(DISPATCHER_ARG_OPTIONS.switcher);
const ON_OFF = optionPattern(DISPATCHER_ARG_OPTIONS["on-off"]);
const PREV_NEXT = optionPattern(DISPATCHER_ARG_OPTIONS["prev-next"]);
const WORKSPACE_OVERVIEW = optionPattern(DISPATCHER_ARG_OPTIONS["workspace-overview"]);
const MONITOR_VALUE = "(?:(?!&&)[^,])+";
const MONITOR_FIELD = `(?:name|make|model|serial):${MONITOR_VALUE}`;
const MONITOR_SPEC = `(?:${MONITOR_FIELD}(?:&&${MONITOR_FIELD})*|${VARIABLE_PATTERN}(?:&&${MONITOR_FIELD})*|[^,:&]+)`;
const CONFIG_KEYS = [
  ...GLOBALS.map((option) => option.key),
  "key_mode",
  "env",
  "var",
  "exec",
  "exec_once",
  "source",
  "source_optional",
  "monitor_rule",
  "tag_rule",
  "layer_rule",
  "window_rule",
  "window_rule_once",
  "device_rule",
  "mousebind",
  "axisbind",
  "gesturebind",
  "switchbind",
];
const OPTION_NAME = `(?:${[...CONFIG_KEYS, "bind(?:[slrpc]*)"]
  .sort((a, b) => b.length - a.length)
  .join("|")})`;

function withVariablePattern(pattern: string): string {
  return `(?:${pattern}|${VARIABLE_PATTERN})`;
}

const ARG_PATTERNS: Record<DispatcherArgKind, string> = {
  direction: withVariablePattern(DIRECTION),
  circle: withVariablePattern(CIRCLE),
  "focus-stack": withVariablePattern(FOCUS_STACK),
  overcircle: withVariablePattern(OVERCIRCLE),
  int: withVariablePattern("[+-]?[0-9]+"),
  float: withVariablePattern("[+-]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?"),
  bool: withVariablePattern(`[${DISPATCHER_ARG_OPTIONS.bool.join("")}]`),
  "tag-mask": withVariablePattern(TAG_MASK_PATTERN),
  layout: withVariablePattern(optionPattern(DISPATCHER_ARG_OPTIONS.layout)),
  monitor: MONITOR_SPEC,
  option: withVariablePattern(OPTION_NAME),
  string: "[^,]+",
  free: ".*",
  "mouse-action": withVariablePattern(MOUSE_ACTION),
  force: withVariablePattern(FORCE),
  switcher: withVariablePattern(SWITCHER),
  "on-off": withVariablePattern(ON_OFF),
  "prev-next": withVariablePattern(PREV_NEXT),
  index100: withVariablePattern("[+]?(?:[0-9]|[1-9][0-9]|100)"),
  "unit-float": withVariablePattern("[+]?(?:0(?:\\.[0-9]+)?|1(?:\\.0+)?)"),
  "workspace-overview": withVariablePattern(WORKSPACE_OVERVIEW),
};

export const DISPATCHER_ARGS = {
  centerwin: [],
  chvt: ["int"],
  comboview: ["tag-mask"],
  create_virtual_output: ["string"],
  destroy_all_virtual_output: [],
  disable_monitor: ["monitor"],
  dwindle_split_horizontal: [],
  dwindle_split_vertical: [],
  dwindle_toggle_current_split: [],
  dwindle_toggle_split_direction: [],
  enable_monitor: ["monitor"],
  enteroverview: [],
  enterworkspaceoverview: ["workspace-overview"],
  exchange_client: ["direction"],
  exchange_stack_client: ["circle"],
  focusdir: ["direction"],
  focusid: [],
  focuslast: [],
  focusmon: ["monitor"],
  focusstack: ["focus-stack"],
  focus_window_or_workspace: ["direction"],
  groupfocus: ["circle"],
  groupjoin: ["direction"],
  groupleave: [],
  incgaps: ["int"],
  incnmaster: ["int"],
  killclient: ["force"],
  leaveoverview: [],
  leaveworkspaceoverview: [],
  load_config_file: ["string"],
  minimized: [],
  move_client: ["direction"],
  moveresize: ["mouse-action"],
  movewin: ["int", "int"],
  overcircle: ["overcircle"],
  quit: [],
  reload_config: [],
  resizewin: ["int", "int"],
  restore_minimized: [],
  scroller_stack: ["direction"],
  setkeymode: ["string"],
  setlayout: ["layout"],
  setmfact: ["float"],
  setoption: ["option", "free"],
  set_proportion: ["unit-float"],
  sleep_monitor: ["monitor"],
  sleep_toggle_monitor: ["monitor"],
  smartkillclient: [],
  smartmovewin: ["direction"],
  smartresizewin: ["direction"],
  spawn: ["free"],
  spawn_on_empty: ["string", "tag-mask"],
  spawn_shell: ["free"],
  switcher: ["switcher"],
  switch_keyboard_layout: ["index100"],
  switch_layout: [],
  switch_proportion_preset: ["circle"],
  tag: ["tag-mask", "bool"],
  tagcrossmon: ["tag-mask", "monitor"],
  tagmon: ["monitor", "bool"],
  tagsilent: ["tag-mask"],
  tag_special_silent: [],
  tag_special_tag: [],
  tagtoleft: ["bool"],
  tagtoright: ["bool"],
  toggle_all_floating: [],
  togglefakefullscreen: [],
  togglefloating: [],
  togglefullscreen: [],
  togglegaps: [],
  toggleglobal: [],
  togglegroupbar: [],
  togglehdr: ["on-off", "monitor"],
  togglejump: ["bool"],
  togglemaximizescreen: [],
  toggle_monitor: ["monitor"],
  toggle_named_scratchpad: ["string", "string", "string"],
  toggleoverlay: [],
  toggleoverview: ["bool"],
  toggleworkspaceoverview: ["workspace-overview"],
  toggle_render_border: [],
  toggle_scratchpad: [],
  toggle_special_tag: [],
  toggletag: ["tag-mask"],
  toggle_trackpad_enable: [],
  toggleview: ["tag-mask"],
  view: ["tag-mask", "bool"],
  viewcrossmon: ["tag-mask", "monitor"],
  view_insert: ["prev-next"],
  viewnext_have_client: ["bool"],
  viewprev_have_client: ["bool"],
  viewtoleft: ["bool"],
  viewtoleft_have_client: ["bool"],
  viewtoright: ["bool"],
  viewtoright_have_client: ["bool"],
  wakeup_monitor: ["monitor"],
  zoom: [],
} as const satisfies Record<string, readonly DispatcherArgKind[]>;

export type DispatcherName = keyof typeof DISPATCHER_ARGS;
export const DISPATCHERS = Object.keys(DISPATCHER_ARGS) as DispatcherName[];

export function argSequencePattern(args: readonly DispatcherArgKind[]): string {
  let tail = "";
  for (let index = args.length - 1; index >= 0; index -= 1) {
    const kind = args[index];
    if (!kind) continue;
    const pattern = ARG_PATTERNS[kind];
    tail = `(?:\\s*,\\s*(?:${pattern})?${tail})?`;
  }
  return tail;
}

export function argsPattern(name: DispatcherName): string {
  const [first, ...rest] = DISPATCHER_ARGS[name];
  if (!first) return "^\\s*(?:0)?\\s*$";
  return `^\\s*(?:${ARG_PATTERNS[first]}${argSequencePattern(rest)})?\\s*$`;
}
