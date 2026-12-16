import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { APP_VERSION } from "./feature-flags";
import { CaseBoardView } from "../components/CaseBoardView";

function installMemoryStorage() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
  return store;
}

const ROOT = process.cwd();
const CASE_BOARD_TSX = fs.readFileSync(path.join(ROOT, "src/components/CaseBoardView.tsx"), "utf8");
const COMPONENTS_CSS = fs.readFileSync(path.join(ROOT, "src/styles/components.css"), "utf8");
const RELEASE_YML = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");

// Realistic Tauri 2.13.1 app/build.gradle.kts template (extracted from @tauri-apps/cli)
const REALISTIC_TAURI_TEMPLATE = `import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

android {
    compileSdk = 37
    namespace = "com.example.sciqh"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.example.sciqh"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("release") {
            optimization {
                enable = true
            }
        }
    }
}
`;

describe("v0.8.6 Case Board Fullscreen & FAB Sheet Scrolling", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  it("version086BumpEverywhere", () => {
    expect(APP_VERSION).toBe("0.8.8");
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    expect(pkg.version).toBe("0.8.8");
    const tauriConf = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
    expect(tauriConf.version).toBe("0.8.8");
    const cargo = fs.readFileSync(path.join(ROOT, "src-tauri/Cargo.toml"), "utf8");
    expect(cargo).toContain('version = "0.8.8"');
    const sw = fs.readFileSync(path.join(ROOT, "public/sw.js"), "utf8");
    expect(sw).toContain("sci-qh-shell-v2-0.8.8");
    expect(sw).toContain("sci-qh-runtime-v2-0.8.8");
  });

  it("fullscreenHudButtonAlwaysVisible", () => {
    const html = renderToStaticMarkup(createElement(CaseBoardView, { lang: "en" }));
    expect(html).toContain("cb-hud-pill");
    expect(html).toContain("cb-hud-fullscreen-btn");
    expect(html).toContain('aria-label="Enter fullscreen"');
    expect(html).toContain('title="Enter fullscreen"');
    expect(html).toContain('aria-pressed="false"');
    expect(COMPONENTS_CSS).toMatch(/\.cb-hud-pill button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
  });

  it("fullscreenSheetEntryNearTopOfSettingsTab", () => {
    const settingsIdx = CASE_BOARD_TSX.indexOf('{fabTab === "settings" && (');
    expect(settingsIdx).toBeGreaterThan(-1);
    const settingsSlice = CASE_BOARD_TSX.slice(settingsIdx, settingsIdx + 1400);
    expect(settingsSlice).toContain("cb-fab-section--top");
    expect(settingsSlice).toContain("cb-fab-fullscreen-btn");
    expect(settingsSlice).toContain("toggleFullscreen");
    // Ensure Fullscreen appears before Grid/Minimap/Wire/Backup in Settings & Tools
    expect(settingsSlice.indexOf("cb-fab-fullscreen-btn")).toBeLessThan(settingsSlice.indexOf("Snap to 20px grid"));
  });

  it("fullscreenToggleEnterAndExit", () => {
    expect(CASE_BOARD_TSX).toContain("el.requestFullscreen()");
    expect(CASE_BOARD_TSX).toContain("document.exitFullscreen()");
    expect(CASE_BOARD_TSX).toContain('aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}');
    expect(CASE_BOARD_TSX).toContain('title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}');
    expect(CASE_BOARD_TSX).toContain("aria-pressed={fullscreen}");
  });

  it("escapeKeyExitsFullscreen", () => {
    const escStart = CASE_BOARD_TSX.indexOf('if (e.key === "Escape")');
    expect(escStart).toBeGreaterThan(-1);
    const escBlock = CASE_BOARD_TSX.slice(escStart, escStart + 650);
    // Priority order: modals/menus/sheet close before fullscreen exits
    expect(escBlock.indexOf("setEditingPin(null)")).toBeLessThan(escBlock.indexOf("exitFullscreenNow"));
    expect(escBlock.indexOf("setContextMenu(null)")).toBeLessThan(escBlock.indexOf("exitFullscreenNow"));
    expect(escBlock.indexOf("setFabOpen(false)")).toBeLessThan(escBlock.indexOf("exitFullscreenNow"));
    // F key shortcut gated outside inputs/contenteditable
    expect(CASE_BOARD_TSX).toContain('if (inInput || targetEl?.isContentEditable) return;');
    expect(CASE_BOARD_TSX).toContain('e.key === "f" || e.key === "F"');
  });

  it("fullscreenChangeEventSyncsHudAndSheetState", () => {
    expect(CASE_BOARD_TSX).toContain('document.addEventListener("fullscreenchange", onFsChange)');
    expect(CASE_BOARD_TSX).toContain('document.removeEventListener("fullscreenchange", onFsChange)');
    expect(CASE_BOARD_TSX).toContain("const active = Boolean(document.fullscreenElement);");
  });

  it("fullscreenUnsupportedOrRejectedFallback", () => {
    // Rejecting or missing requestFullscreen falls back to CSS pseudo-fullscreen without throwing
    expect(CASE_BOARD_TSX).toContain("setCssFullscreen(true);");
    expect(CASE_BOARD_TSX).toContain('className={`cb-shell${fullscreen ? " is-fullscreen" : ""}`}');
    expect(COMPONENTS_CSS).toMatch(/\.cb-shell\.is-fullscreen,\s*\.cb-shell:fullscreen\s*\{[^}]*position:\s*fixed;[^}]*height:\s*100dvh;[^}]*z-index:\s*120;/s);
  });

  it("fabSheetBothTabsScrollToLastRow", () => {
    // Sticky tabs + single scroll container (.cb-fab-sheet__body) with dvh max-height & bottom padding
    expect(COMPONENTS_CSS).toMatch(/\.cb-fab-sheet\s*\{[^}]*max-height:\s*min\(68dvh,[^}]*overflow:\s*hidden;[^}]*display:\s*flex;\s*flex-direction:\s*column;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-fab-sheet__tabs\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-fab-sheet__body\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;[^}]*touch-action:\s*pan-y;[^}]*padding-bottom:\s*calc\(18px \+ env\(safe-area-inset-bottom/s);
    // Tab switch resets scrollTop cleanly
    expect(CASE_BOARD_TSX).toContain("if (sheetBodyRef.current) sheetBodyRef.current.scrollTop = 0;");
  });

  it("sheetScrollDoesNotPanOrZoomCanvas", () => {
    const sheetStart = CASE_BOARD_TSX.indexOf('className="cb-fab-sheet"');
    const sheetTag = CASE_BOARD_TSX.slice(sheetStart, sheetStart + 420);
    expect(sheetTag).toContain("onPointerDown={(e) => e.stopPropagation()}");
    expect(sheetTag).toContain("onWheel={(e) => e.stopPropagation()}");
    expect(sheetTag).toContain("onTouchStart={(e) => e.stopPropagation()}");
    expect(sheetTag).toContain("onTouchMove={(e) => e.stopPropagation()}");
  });

  it("seeMoreExpandedSectionScrollsIntoView", () => {
    expect(CASE_BOARD_TSX).toContain('className="cb-fab-see-more"');
    expect(CASE_BOARD_TSX).toContain('e.currentTarget.scrollIntoView?.({ block: "nearest", behavior: "smooth" })');
    expect(CASE_BOARD_TSX).toContain('onFocus={(e) => { (e.target as HTMLElement)?.scrollIntoView?.({ block: "nearest" }); }}');
  });

  it("fullscreenPreservesCameraSelectionAndPins", () => {
    // toggleFullscreen and exitFullscreenNow never mutate camera, pins, or selection, and z-index scale covers overlays
    const fsSection = CASE_BOARD_TSX.slice(
      CASE_BOARD_TSX.indexOf("const exitFullscreenNow"),
      CASE_BOARD_TSX.indexOf("const handleCreateNote"),
    );
    expect(fsSection).not.toContain("setSelectedPinId");
    expect(fsSection).not.toContain("setSelectedWireId");
    expect(fsSection).not.toContain("camera");
    expect(fsSection).not.toContain("localStorage");
    expect(COMPONENTS_CSS).toContain(".cb-shell.is-fullscreen .cb-hud-pill");
    expect(COMPONENTS_CSS).toContain(".cb-shell.is-fullscreen .cb-fab-sheet");
    expect(COMPONENTS_CSS).toContain(".cb-shell.is-fullscreen .cb-board-switcher__menu");
    expect(COMPONENTS_CSS).toContain(".cb-shell.is-fullscreen .cb-context-menu");
  });

  it("phoneMediaQueryLiftsHudAndFabAboveBottomNav", () => {
    expect(COMPONENTS_CSS).toContain("--cb-bottom-offset: calc(var(--cb-bottom-gap) + var(--cb-nav-clearance) + env(safe-area-inset-bottom, 0px));");
    expect(COMPONENTS_CSS).toMatch(/@media\s*\(max-width:\s*1023px\)\s*\{[^}]*--cb-nav-clearance:\s*68px;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-hud-pill\s*\{[^}]*bottom:\s*var\(--cb-bottom-offset\);/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-fab\s*\{[^}]*bottom:\s*var\(--cb-bottom-offset\);/s);
  });

  it("fullscreenResetsBottomNavClearanceToSafeAreaOnly", () => {
    expect(COMPONENTS_CSS).toMatch(/\.cb-shell\.is-fullscreen,\s*\.cb-shell:fullscreen\s*\{[^}]*--cb-nav-clearance:\s*0px;/s);
  });

  it("hudMaxWidthPreventsFabOverlapOnNarrowPhones", () => {
    expect(COMPONENTS_CSS).toMatch(/\.cb-hud-pill\s*\{[^}]*max-width:\s*calc\(100% - 88px\);[^}]*flex-wrap:\s*wrap;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-hud-pill button\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
    const html = renderToStaticMarkup(createElement(CaseBoardView, { lang: "en" }));
    const hudStart = html.indexOf("cb-hud-pill");
    const hudEnd = html.indexOf("cb-fab", hudStart);
    expect(html.slice(hudStart, hudEnd)).toContain("cb-hud-fullscreen-btn");
  });

  it("fabSheetAndMinimapClearNavAndFab", () => {
    expect(COMPONENTS_CSS).toMatch(/\.cb-fab-sheet\s*\{[^}]*bottom:\s*calc\(var\(--cb-bottom-offset\) \+ 66px\);[^}]*max-height:\s*min\(68dvh,\s*calc\(100dvh - var\(--cb-bottom-offset\) - 86px\),\s*540px\);/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-minimap\s*\{[^}]*bottom:\s*calc\(var\(--cb-bottom-offset\) \+ 66px\);/s);
  });
});

describe("v0.8.6 Android Tauri Template Signing & Preflight Fix", () => {
  it("androidSigningStripsTauriTemplateJavaImports and androidSigningOutputHasZeroJavaReferences", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sciqh-v086-tpl-"));
    const appDir = path.join(tmpDir, "app");
    fs.mkdirSync(appDir, { recursive: true });
    const gradleFile = path.join(appDir, "build.gradle.kts");
    const gradlePropsFile = path.join(tmpDir, "gradle.properties");
    fs.writeFileSync(gradleFile, REALISTIC_TAURI_TEMPLATE, "utf8");
    fs.writeFileSync(gradlePropsFile, "org.gradle.jvmargs=-Xmx2048m\n", "utf8");

    const scriptPath = path.resolve(ROOT, "scripts/configure-android-signing.py");
    execFileSync("python3", [scriptPath, gradleFile], { stdio: "pipe" });
    const out = fs.readFileSync(gradleFile, "utf8");

    // Zero java.* or import java.* references in output (including template's import java.util.Properties)
    expect(out).not.toMatch(/java\.io\.|java\.util\.|import\s+java\./);
    expect(out).toContain("fun loadSimpleProps(");
    expect(out).toContain('val tauriProperties = loadSimpleProps("tauri.properties", useRoot = false)');
    expect(out).toContain('(tauriProperties["tauri.android.versionCode"] ?: "1").toInt()');
    expect(out).toContain("compileSdk = 36");
    expect(out).toContain("targetSdk = 36");
    expect(out).toContain("minSdk = 26");
    expect(out).toContain("useLegacyPackaging = false");
    expect(out).toContain('signingConfigs.findByName("release")');
    expect(fs.readFileSync(gradlePropsFile, "utf8")).toContain("android.suppressUnsupportedCompileSdk=36");

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("androidSigningIdempotentOnRealTemplate and androidSigningDedupesLoaderAndSigningConfig", () => {
    const prePopulated =
      REALISTIC_TAURI_TEMPLATE +
      `\nval keystorePropertiesFile = rootProject.file("keystore.properties")\n` +
      `android {\n    signingConfigs {\n        create("release") { }\n    }\n}\n`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sciqh-v086-idem-"));
    const appDir = path.join(tmpDir, "app");
    fs.mkdirSync(appDir, { recursive: true });
    const gradleFile = path.join(appDir, "build.gradle.kts");
    fs.writeFileSync(gradleFile, prePopulated, "utf8");

    const scriptPath = path.resolve(ROOT, "scripts/configure-android-signing.py");
    execFileSync("python3", [scriptPath, gradleFile], { stdio: "pipe" });
    const first = fs.readFileSync(gradleFile, "utf8");
    execFileSync("python3", [scriptPath, gradleFile], { stdio: "pipe" });
    const second = fs.readFileSync(gradleFile, "utf8");

    expect(second).toBe(first);
    expect(first.match(/val keystorePropertiesFile/g)?.length).toBe(1);
    expect(first.match(/signingConfigs\s*\{/g)?.length).toBe(1);
    expect(first.match(/signingConfigs\.findByName\("release"\)/g)?.length).toBe(1);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("release.yml checks all 4 Android Rust targets and uploads Gradle diagnostics on failure", () => {
    expect(RELEASE_YML).toContain("aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android");
    expect(RELEASE_YML).toContain("Upload Android Gradle diagnostics on failure");
    expect(RELEASE_YML).toContain("src-tauri/gen/android/app/build.gradle.kts");
    expect(RELEASE_YML).not.toContain("path: |\n            src-tauri/gen/android/keystore.properties");
  });
});
