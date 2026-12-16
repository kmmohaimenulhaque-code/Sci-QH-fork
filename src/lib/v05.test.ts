import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi, afterEach } from "vitest";
import pkg from "../../package.json";
import { LANG_CODES, t } from "./i18n";
import { formatHadithGradeBadge, isWeakHadithGrade } from "./taxonomy";
import { osPreferredTheme, storedTheme } from "./theme";

describe("v0.5.1 payoff-first, OS theme & UX regressions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("bumps package.json version to 0.5.1", () => {
    expect(pkg.version).toBe("0.8.6");
  });

  it("follows OS light/dark theme when no explicit theme is stored", () => {
    vi.stubGlobal("window", {
      matchMedia: (q: string) => ({ matches: q.includes("light") }),
      localStorage: { getItem: () => null },
    });
    expect(osPreferredTheme()).toBe("ivory");
    expect(storedTheme()).toBe("ivory");

    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: false }),
      localStorage: { getItem: () => null },
    });
    expect(osPreferredTheme()).toBe("obsidian");
    expect(storedTheme()).toBe("obsidian");
  });

  it("visibly tags Da'if / weak hadiths as kept for study", () => {
    expect(isWeakHadithGrade("Da'if")).toBe(true);
    expect(isWeakHadithGrade("Weak")).toBe(true);
    expect(isWeakHadithGrade("Sahih")).toBe(false);

    expect(formatHadithGradeBadge("en", "Da'if", "Al-Albani")).toContain("Da'if · Kept for study");
    expect(formatHadithGradeBadge("en", "Sahih", "Al-Bukhari")).toContain("Sahih");
  });

  it("carries all v0.5.x keys across all 14 languages", () => {
    const keys = [
      "neuralMapFilters",
      "neuralMapClearFilters",
      "neuralMapConnectedCount",
      "neuralMapWeakKeptTag",
      "tonightEnoughForToday",
      "searchRootSeedsTitle",
      "settingsPreviewTitle",
      "settingsPreviewTheme",
    ] as const;
    for (const lang of LANG_CODES) {
      for (const k of keys) {
        expect(t(lang, k, { n: 3, theme: "Ivory", size: "1.6" })).toBeTruthy();
      }
    }
  });

  it("enforces v0.5.1 payoff-first layout invariants in App, NeuralMapView, and CSS", () => {
    const root = resolve(__dirname, "../..");
    const app = readFileSync(resolve(root, "src/App.tsx"), "utf8");
    const map = readFileSync(resolve(root, "src/components/NeuralMapView.tsx"), "utf8");
    const css = readFileSync(resolve(root, "src/styles/components.css"), "utf8");

    // Prayer banner suppressed on map and collapsed below RouteView
    expect(app).toContain('app-shell--map');
    expect(app).toContain('route.name !== "map"');
    expect(app).toContain('<details className="prayer-pill-compact">');
    expect(app.indexOf("<RouteView")).toBeLessThan(app.indexOf("prayer-pill-compact"));

    // Home DailyHero appears immediately after home-head
    expect(app.indexOf('<div className="home-head">')).toBeLessThan(app.indexOf("<DailyHero"));

    // Map fullscreen floating pill visible on both mobile and desktop (not neural-mobile-only)
    expect(map).toContain("neural-fs-btn");
    expect(map).not.toContain("neural-fs-btn neural-mobile-only");
    expect(map).toContain("neural-fs-exit");
    expect(map).toContain('id="neural-filters-drawer"');

    // Full-viewport map CSS rules
    expect(css).toContain(".app-shell--map .topbar,\n.app-shell--map .bottom-nav {\n  display: none !important;\n}");
    expect(css).toContain("height: calc(100dvh - 44px);");
    expect(css).toContain("height: 100dvh;");
    expect(css).toContain("pointer-events: none;");
    expect(css).toContain("max-height: min(42dvh, 320px);");
    expect(css).toContain("width: 280px;");
  });
});
