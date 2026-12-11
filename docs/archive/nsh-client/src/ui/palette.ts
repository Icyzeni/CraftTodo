/** Colors and text styles shared by every screen (Todoist's light palette). */

import { signal, Storage } from "nsh";

export interface Palette {
  bg: string;
  sidebar: string;
  sidebarHover: string;
  border: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  selected: string;
  hover: string;
  done: string;
  danger: string;
  shadow: string;
  /** Surface color for cards, inputs, and detail panels. */
  surface: string;
  /** Subtle background for secondary surfaces (e.g. detail panel). */
  surfaceAlt: string;
  /** Border for inputs and pills. */
  inputBorder: string;
  /** Muted text on light surfaces (labels, hints). */
  label: string;
  /** Golden hint text for dates and recurrence rules. */
  gold: string;
  /** Dimmed scrim color behind modals. */
  backdrop: string;
  /** Background of Todoist's grey buttons. */
  btnBg: string;
  /** Text color on grey buttons. */
  btnText: string;
  /** Background of inputs. */
  inputBg: string;
  /** Background of label chips. */
  chipBg: string;
  /** Pure white surface for modal cards. */
  white: string;
}

export const LIGHT: Palette = {
  bg: "#ffffff",
  sidebar: "#fafafa",
  sidebarHover: "#f0f0f0",
  border: "#ececec",
  text: "#202020",
  muted: "#a8a8a8",
  faint: "#d6d6d6",
  accent: "#dc4c3e",
  accentSoft: "#fdf0ee",
  selected: "#fff1ef",
  hover: "#f7f7f7",
  done: "#a8a8a8",
  danger: "#dc4c3e",
  shadow: "0 1px 2px rgba(0,0,0,0.04), 0 6px 20px rgba(0,0,0,0.06)",
  surface: "#ffffff",
  surfaceAlt: "#fbfbfb",
  inputBorder: "#e6e6e6",
  label: "#8a8a8a",
  gold: "#7a6f1f",
  backdrop: "rgba(0,0,0,0.35)",
  btnBg: "#f1f1f1",
  btnText: "#202020",
  inputBg: "#f9f9f9",
  chipBg: "#f2f2f2",
  white: "#ffffff",
};

export const DARK: Palette = {
  bg: "#1c1c1e",
  sidebar: "#2c2c2e",
  sidebarHover: "#3a3a3c",
  border: "#3a3a3c",
  text: "#f2f2f7",
  muted: "#8e8e93",
  faint: "#636366",
  accent: "#ff6b5f",
  accentSoft: "#3a2a28",
  selected: "#3a2a28",
  hover: "#3a3a3c",
  done: "#8e8e93",
  danger: "#ff6b5f",
  shadow: "0 1px 2px rgba(0,0,0,0.3), 0 6px 20px rgba(0,0,0,0.4)",
  surface: "#2c2c2e",
  surfaceAlt: "#1c1c1e",
  inputBorder: "#3a3a3c",
  label: "#8e8e93",
  gold: "#d6b04a",
  backdrop: "rgba(0,0,0,0.55)",
  btnBg: "#3a3a3c",
  btnText: "#f2f2f7",
  inputBg: "#232325",
  chipBg: "#3a3a3c",
  white: "#ffffff",
};

/** Whether dark mode is on; persisted through the app's Storage. */
export const dark = signal(false);

/**
 * The palette the app reads. Every getter reads `dark()`, so any view that
 * touches a colour re-renders when the theme flips — no manual wiring.
 */
export const C = {
  get bg() {
    return dark() ? DARK.bg : LIGHT.bg;
  },
  get sidebar() {
    return dark() ? DARK.sidebar : LIGHT.sidebar;
  },
  get sidebarHover() {
    return dark() ? DARK.sidebarHover : LIGHT.sidebarHover;
  },
  get border() {
    return dark() ? DARK.border : LIGHT.border;
  },
  get text() {
    return dark() ? DARK.text : LIGHT.text;
  },
  get muted() {
    return dark() ? DARK.muted : LIGHT.muted;
  },
  get faint() {
    return dark() ? DARK.faint : LIGHT.faint;
  },
  get accent() {
    return dark() ? DARK.accent : LIGHT.accent;
  },
  get accentSoft() {
    return dark() ? DARK.accentSoft : LIGHT.accentSoft;
  },
  get selected() {
    return dark() ? DARK.selected : LIGHT.selected;
  },
  get hover() {
    return dark() ? DARK.hover : LIGHT.hover;
  },
  get done() {
    return dark() ? DARK.done : LIGHT.done;
  },
  get danger() {
    return dark() ? DARK.danger : LIGHT.danger;
  },
  get shadow() {
    return dark() ? DARK.shadow : LIGHT.shadow;
  },
  get surface() {
    return dark() ? DARK.surface : LIGHT.surface;
  },
  get surfaceAlt() {
    return dark() ? DARK.surfaceAlt : LIGHT.surfaceAlt;
  },
  get inputBorder() {
    return dark() ? DARK.inputBorder : LIGHT.inputBorder;
  },
  get label() {
    return dark() ? DARK.label : LIGHT.label;
  },
  get gold() {
    return dark() ? DARK.gold : LIGHT.gold;
  },
  get backdrop() {
    return dark() ? DARK.backdrop : LIGHT.backdrop;
  },
  get btnBg() {
    return dark() ? DARK.btnBg : LIGHT.btnBg;
  },
  get btnText() {
    return dark() ? DARK.btnText : LIGHT.btnText;
  },
  get inputBg() {
    return dark() ? DARK.inputBg : LIGHT.inputBg;
  },
  get chipBg() {
    return dark() ? DARK.chipBg : LIGHT.chipBg;
  },
  get white() {
    return dark() ? DARK.white : LIGHT.white;
  },
} as Palette;

export const FONT =
  "'Inter', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', system-ui, -apple-system, sans-serif";

export const text = (size: number, color: string = C.text, weight: number = 400) =>
  ({ fontSize: size, color, fontWeight: weight, fontFamily: FONT } as const);

/** Flips the theme and persists the choice. */
export function toggleDarkMode() {
  dark.set(!dark());
  void Storage.setItem("focus.dark", dark() ? "1" : "0");
}

/** Restores the saved theme once the app starts. */
export function loadTheme(): void {
  void Storage.getItem("focus.dark").then((saved) => {
    dark.set(saved === "1");
  });
}
