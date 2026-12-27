import {
  BINDING_DIRECTIONS,
  BINDING_SWITCH_STATES,
  MOUSE_BUTTONS,
} from "@mangowm.github.io/config/catalog";

/** `s` forces keysym matching, `l` works while locked, `r` fires on release, `p` passes through, `c` allows conflicts, `n` ignores key repeat */
export interface KeybindFlags {
  symOnly: boolean;
  onLock: boolean;
  onRelease: boolean;
  pass: boolean;
  allowConflict: boolean;
  norepeat: boolean;
}

export type BindingType = "keyboard" | "mouse" | "axis" | "switch" | "gesture";

export { BINDING_DIRECTIONS, BINDING_SWITCH_STATES, MOUSE_BUTTONS };

export type NamedMouseButton = (typeof MOUSE_BUTTONS)[number];

export const SWITCH_STATE_LABELS: Record<string, string> = {
  lid_on: "Lid Closed",
  lid_off: "Lid Open",
  tablet_on: "Tablet On",
  tablet_off: "Tablet Off",
  keypad_slide_on: "Keypad Exposed",
  keypad_slide_off: "Keypad Hidden",
};

export const MOUSE_BUTTON_LABELS: Record<string, string> = {
  btn_left: "Left",
  btn_right: "Right",
  btn_middle: "Middle / Scroll",
  btn_side: "Side",
  btn_extra: "Extra",
  btn_forward: "Forward",
  btn_back: "Back",
  btn_task: "Task",
};

export const BINDING_MOTIONS = BINDING_DIRECTIONS;

export interface Keybinding {
  readonly id: string;
  readonly keyword: string;
  readonly ordinal: number;
  readonly type: BindingType;

  readonly mods: string;
  readonly key: string;
  readonly func: string;
  readonly args: string;

  readonly mode: string;
  readonly flags: KeybindFlags;
  readonly fingers: string;
}
