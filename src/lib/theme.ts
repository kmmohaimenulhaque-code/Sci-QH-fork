export type ThemeId =
  | "obsidian"
  | "calm"
  | "fajr"
  | "ivory"
  | "burgundy"
  | "espresso"
  | "navy"
  | "plum"
  | "emerald";

export type ThemeGroup = "light" | "dark" | "colourful";

export interface ThemeOption {
  id: ThemeId;
  group: ThemeGroup;
  swatches: [string, string, string];
}

export const DEFAULT_THEME: ThemeId = "obsidian";
export const THEME_STORAGE_KEY = "sci-qh-theme";

export const THEMES: ThemeOption[] = [
  { id: "ivory", group: "light", swatches: ["#faf6ee", "#ffffff", "#7a5a10"] },
  { id: "obsidian", group: "dark", swatches: ["#0a0a0c", "#16161b", "#d4af37"] },
  { id: "calm", group: "dark", swatches: ["#181c22", "#252b35", "#d2b46d"] },
  { id: "fajr", group: "dark", swatches: ["#0b1120", "#16223b", "#f59e0b"] },
  { id: "burgundy", group: "colourful", swatches: ["#19090e", "#261017", "#d9b166"] },
  { id: "espresso", group: "colourful", swatches: ["#140e0b", "#201712", "#c88a55"] },
  { id: "navy", group: "colourful", swatches: ["#09111e", "#101b2e", "#e2c792"] },
  { id: "plum", group: "colourful", swatches: ["#130d18", "#1e1526", "#e0a899"] },
  { id: "emerald", group: "colourful", swatches: ["#061a14", "#0d2820", "#c9a254"] },
];

const VALID_THEME_SET = new Set<string>(THEMES.map((t) => t.id));

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === "string" && VALID_THEME_SET.has(v);
}

export function osPreferredTheme(): ThemeId {
  try {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: light)").matches
    ) {
      return "ivory";
    }
  } catch {
    /* ignore matchMedia errors */
  }
  return DEFAULT_THEME;
}

export function storedTheme(): ThemeId {
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(v) ? v : osPreferredTheme();
  } catch {
    return osPreferredTheme();
  }
}

export function persistTheme(theme: ThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* ignore private-mode storage errors */
  }
}

export function applyDocumentTheme(theme: ThemeId): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
}
