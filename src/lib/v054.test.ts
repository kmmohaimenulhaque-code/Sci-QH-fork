import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LANG_CODES, t } from "./i18n";
import { SHARE_CARD_PALETTES, getShareCardPalette } from "./share-image";
import { THEMES, isThemeId, osPreferredTheme, type ThemeId } from "./theme";

const ROOT = resolve(__dirname, "../..");

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.trim().replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function relLum([r, g, b]: [number, number, number]): number {
  const ch = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relLum(hexToRgb(fgHex));
  const l2 = relLum(hexToRgb(bgHex));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function parseTokenBlock(css: string, selectorRegex: RegExp): Record<string, string> {
  const m = css.match(selectorRegex);
  if (!m) throw new Error(`Missing token block for ${selectorRegex}`);
  const vars: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const vm = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/);
    if (vm) vars[vm[1]] = vm[2].toLowerCase();
  }
  return vars;
}

const ALL_THEME_IDS: ThemeId[] = [
  "obsidian",
  "calm",
  "fajr",
  "ivory",
  "burgundy",
  "espresso",
  "navy",
  "plum",
  "emerald",
];

describe("v0.5.4 9-theme WCAG AA contrast, share cards, prepaint & 14-language coverage", () => {
  const tokensCss = readFileSync(resolve(ROOT, "src/styles/tokens.css"), "utf8");
  const prepaintJs = readFileSync(resolve(ROOT, "public/prepaint.js"), "utf8");
  const neuralMapTsx = readFileSync(resolve(ROOT, "src/components/NeuralMapView.tsx"), "utf8");

  const themeBlocks: Record<ThemeId, Record<string, string>> = {
    obsidian: parseTokenBlock(tokensCss, /:root\s*\{([\s\S]*?)\n\}/),
    calm: parseTokenBlock(tokensCss, /html\[data-theme="calm"\]\s*\{([\s\S]*?)\n\}/),
    fajr: parseTokenBlock(tokensCss, /html\[data-theme="fajr"\]\s*\{([\s\S]*?)\n\}/),
    ivory: parseTokenBlock(tokensCss, /html\[data-theme="ivory"\]\s*\{([\s\S]*?)\n\}/),
    burgundy: parseTokenBlock(tokensCss, /html\[data-theme="burgundy"\]\s*\{([\s\S]*?)\n\}/),
    espresso: parseTokenBlock(tokensCss, /html\[data-theme="espresso"\]\s*\{([\s\S]*?)\n\}/),
    navy: parseTokenBlock(tokensCss, /html\[data-theme="navy"\]\s*\{([\s\S]*?)\n\}/),
    plum: parseTokenBlock(tokensCss, /html\[data-theme="plum"\]\s*\{([\s\S]*?)\n\}/),
    emerald: parseTokenBlock(tokensCss, /html\[data-theme="emerald"\]\s*\{([\s\S]*?)\n\}/),
  };

  it("passes >= 4.5:1 WCAG AA across all 9 themes × 4 backgrounds × 7 foregrounds + focus rings", () => {
    const bgs = ["--bg-obsidian", "--bg-surface", "--bg-card", "--bg-inset"] as const;
    const fgs = [
      "--ivory-primary",
      "--ivory-secondary",
      "--ivory-muted",
      "--gold-brushed",
      "--gold-champagne",
      "--tier-curated",
      "--tier-qaf",
    ] as const;

    for (const themeId of ALL_THEME_IDS) {
      const vars = themeBlocks[themeId];
      for (const bg of bgs) {
        for (const fg of fgs) {
          const r = contrastRatio(vars[fg], vars[bg]);
          expect(r, `${themeId}: ${fg} (${vars[fg]}) on ${bg} (${vars[bg]}) = ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
        }
      }
      const onAcc = contrastRatio(vars["--on-accent"], vars["--gold-brushed"]);
      expect(onAcc, `${themeId}: --on-accent on --gold-brushed = ${onAcc.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);

      for (const bg of ["--bg-obsidian", "--bg-surface"] as const) {
        const focusR = contrastRatio(vars["--focus-ring"], vars[bg]);
        expect(focusR, `${themeId}: --focus-ring on ${bg} = ${focusR.toFixed(2)}:1`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("covers all 9 themes in theme.ts, prepaint.js, and all 14 languages", () => {
    expect(THEMES).toHaveLength(9);
    for (const id of ALL_THEME_IDS) {
      expect(isThemeId(id)).toBe(true);
      expect(prepaintJs).toContain(`"${id}"`);
    }
    expect(isThemeId("unknown-legacy-theme")).toBe(false);
    expect(osPreferredTheme()).toBe("obsidian");

    const keys = [
      "themeGroupLight",
      "themeGroupDark",
      "themeGroupColourful",
      "themeBurgundy",
      "themeEspresso",
      "themeNavy",
      "themePlum",
      "themeEmerald",
    ] as const;
    for (const lang of LANG_CODES) {
      for (const key of keys) {
        expect(t(lang, key), `${lang}.${key}`).toBeTruthy();
      }
    }
  });

  it("provides AA-compliant theme-adaptive share-card palettes for all 9 themes and token-driven NeuralMap intro", () => {
    for (const id of ALL_THEME_IDS) {
      const p = SHARE_CARD_PALETTES[id];
      expect(getShareCardPalette(id)).toEqual(p);
      expect(contrastRatio(p.ivoryPrimary, p.bgCard)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.ivorySecondary, p.bgCard)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.ivoryMuted, p.bgObsidian)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.goldChampagne, p.bgSurface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.daifText, p.bgCard)).toBeGreaterThanOrEqual(4.5);
    }
    expect(neuralMapTsx).not.toContain('ctx.fillStyle = "rgba(244, 236, 224, 0.85)"');
  });
});
