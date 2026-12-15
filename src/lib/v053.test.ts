import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LANG_CODES, t } from "./i18n";
import { THEMES, isThemeId } from "./theme";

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

describe("v0.5.3 WCAG 2.2 AA contrast & Fajr Indigo theme", () => {
  const tokensCss = readFileSync(resolve(ROOT, "src/styles/tokens.css"), "utf8");
  const componentsCss = readFileSync(resolve(ROOT, "src/styles/components.css"), "utf8");
  const prepaintJs = readFileSync(resolve(ROOT, "public/prepaint.js"), "utf8");

  const themeBlocks: Record<string, Record<string, string>> = {
    obsidian: parseTokenBlock(tokensCss, /:root\s*\{([\s\S]*?)\n\}/),
    calm: parseTokenBlock(tokensCss, /html\[data-theme="calm"\]\s*\{([\s\S]*?)\n\}/),
    fajr: parseTokenBlock(tokensCss, /html\[data-theme="fajr"\]\s*\{([\s\S]*?)\n\}/),
    ivory: parseTokenBlock(tokensCss, /html\[data-theme="ivory"\]\s*\{([\s\S]*?)\n\}/),
  };

  it("passes >= 4.5:1 WCAG AA on all text, muted, placeholder, disabled, badge, link, and button pairs across all 4 themes", () => {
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

    for (const [themeName, vars] of Object.entries(themeBlocks)) {
      for (const bg of bgs) {
        for (const fg of fgs) {
          const r = contrastRatio(vars[fg], vars[bg]);
          expect(r, `${themeName}: ${fg} (${vars[fg]}) on ${bg} (${vars[bg]}) = ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
        }
      }
      // Button / active pill text on accent
      const onAcc = contrastRatio(vars["--on-accent"], vars["--gold-brushed"]);
      expect(onAcc, `${themeName}: --on-accent on --gold-brushed = ${onAcc.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);

      // Focus indicator >= 3.0:1 against obsidian & surface
      for (const bg of ["--bg-obsidian", "--bg-surface"] as const) {
        const focusR = contrastRatio(vars["--focus-ring"], vars[bg]);
        expect(focusR, `${themeName}: --focus-ring on ${bg} = ${focusR.toFixed(2)}:1`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("guards components.css against hardcoded chrome/badge/gold-fallback colors", () => {
    const prePrint = componentsCss.split("@media print")[0];
    expect(prePrint).not.toContain("rgba(10, 10, 12");
    expect(prePrint).not.toContain("#e8c766");
    expect(prePrint).not.toContain("#a7d38f");
    expect(prePrint).not.toContain("var(--gold,");
    expect(prePrint).not.toContain("var(--gold,#");
  });

  it("ships Fajr Indigo theme across theme.ts, prepaint.js, and all 14 languages", () => {
    expect(isThemeId("fajr")).toBe(true);
    expect(THEMES.some((th) => th.id === "fajr")).toBe(true);
    expect(prepaintJs).toContain('"fajr"');
    for (const lang of LANG_CODES) {
      expect(t(lang, "themeFajr")).toBeTruthy();
    }
  });
});
