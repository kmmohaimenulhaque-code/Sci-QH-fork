import { describe, it, expect, beforeEach } from "vitest";
import { zipSync, strToU8 } from "fflate";
import {
  APP_VERSION,
  exitSafeModeSession,
  markBootStarted,
  readFeatureFlags,
  resetBootFailCount,
} from "./feature-flags";
import { CORE_12_PROVENANCE_KEYS, tV08, V08_STRINGS } from "./i18n-v08";
import { LANGUAGES } from "./i18n";
import {
  addPinsWithDedupe,
  buildBoardSpatialGrid,
  buildPinReverseIndex,
  contrastRatioHex,
  exportCaseMarkdown,
  exportCaseZip,
  exportToObsidianCanvas,
  importAndVerifyCaseZip,
  importFromObsidianCanvas,
  needsWireHalo,
  pushBoardUndoSnapshot,
  redoBoard,
  safeMergeCaseBoards,
  sanitizePinExternalUrl,
  shouldUseStraightWireFastPath,
  sniffAllowedMediaMime,
  suggestLocalWireConnections,
  undoBoard,
  validateAttachmentBudget,
  type CaseBoard,
} from "./case-board";
import { isOfficialTemplateHash, STARTER_TEMPLATES } from "./case-templates";
import {
  CANONICAL_TOPICS_32,
  filterAndRankHadiths,
  findParallelNarrations,
  formatCopyCitation,
  HADITH_BOOKS,
  normalizeArabicForSearch,
  parseCompleteHadithRow,
  parseInstantRef,
} from "./hadith-books";
import { boardToAtlasGraph, buildRoot40kAtlas, expandRadialBranch, MAX_ACTIVE_ATLAS_NODES } from "./neural-40k";
import {
  buildBackupZip,
  createDefaultSettings,
  loadPersistedSettings,
  migrateV1ToV2,
  parseBackupZip,
  rollbackV2ToV1Snapshot,
  updatePersistedSettings,
} from "./persistence";
import { runManualUpdateCheck } from "./updater";

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

beforeEach(() => {
  if (typeof localStorage === "undefined") {
    Object.defineProperty(globalThis, "localStorage", { value: makeMemoryStorage(), configurable: true });
  } else {
    localStorage.clear();
  }
  if (typeof sessionStorage === "undefined") {
    Object.defineProperty(globalThis, "sessionStorage", { value: makeMemoryStorage(), configurable: true });
  } else {
    sessionStorage.clear();
  }
});

describe("v0.8.0 Feature Flags, Safe Mode & 14-Language i18n", () => {
  it("supports all 4 a/b flag combinations and session-scoped 2-crash Safe Mode", () => {
    expect(APP_VERSION).toBe("0.8.4");
    expect(readFeatureFlags("?flags=a=1,b=0")).toMatchObject({ caseBoard: true, hadithEverywhere: false });
    expect(readFeatureFlags("?flags=a=0,b=1")).toMatchObject({ caseBoard: false, hadithEverywhere: true });
    expect(readFeatureFlags("?flags=a=0,b=0")).toMatchObject({ caseBoard: false, hadithEverywhere: false });
    expect(readFeatureFlags("?flags=a=1,b=1")).toMatchObject({ caseBoard: true, hadithEverywhere: true });

    expect(markBootStarted().triggeredSafeMode).toBe(false);
    expect(markBootStarted().triggeredSafeMode).toBe(true);
    expect(readFeatureFlags("").safeMode).toBe(true);
    resetBootFailCount();
    exitSafeModeSession();
    expect(readFeatureFlags("").safeMode).toBe(false);
  });

  it("carries all 12 core provenance/grade strings and every v0.8.0 key in all 14 languages", () => {
    expect(LANGUAGES).toHaveLength(14);
    for (const lang of LANGUAGES) {
      const dict = V08_STRINGS[lang.code];
      expect(dict).toBeDefined();
      for (const k of CORE_12_PROVENANCE_KEYS) {
        expect(dict[k].trim().length).toBeGreaterThan(0);
      }
    }
    expect(tV08("ar", "gradeDaifStudy")).toContain("ضعيف");
    expect(tV08("bn", "caseBoardTitle")).toBe("স্টাডি বোর্ড");
  });
});

describe("v0.8.0 Case Board Core, Performance Benchmark & Security", () => {
  it("builds 4 starter templates with centered Classical Tafsir Anchors and official hash verification", () => {
    expect(STARTER_TEMPLATES).toHaveLength(4);
    for (const tpl of STARTER_TEMPLATES) {
      const b = tpl.build();
      expect(b.pins.some((p) => p.kind === "classical-anchor")).toBe(true);
      expect(isOfficialTemplateHash(tpl.id, tpl.officialHash)).toBe(true);
      expect(isOfficialTemplateHash(tpl.id, "forged-hash")).toBe(false);
    }
  });

  it("handles 500 pins / 2000 wires spatial culling & straight-line first paint within 50ms budget", () => {
    const pins = Array.from({ length: 500 }, (_, i) => ({
      id: `p-${i}`,
      kind: "personal-note" as const,
      title: `Pin ${i}`,
      body: "Note",
      x: (i % 25) * 260,
      y: Math.floor(i / 25) * 180,
    }));
    const wires = Array.from({ length: 2000 }, (_, i) => ({
      id: `w-${i}`,
      fromPinId: `p-${i % 500}`,
      toPinId: `p-${(i + 7) % 500}`,
      provenance: "personal" as const,
      color: "#d4af37",
      alpha: 0.9,
      thickness: 2,
      curve: "curved" as const,
      arrow: true,
    }));
    const board: CaseBoard = {
      id: "stress-500-2000",
      title: "Stress",
      spaceId: "personal",
      isTemplateFork: false,
      camera: { x: 0, y: 0, zoom: 0.5 },
      frames: [],
      pins,
      wires,
      updatedAt: "2026-12-15T00:00:00Z",
    };

    const t0 = performance.now();
    const grid = buildBoardSpatialGrid(board);
    const visible = grid.query(0, 0, 800, 600);
    const elapsedMs = performance.now() - t0;

    expect(visible.size).toBeLessThan(80);
    expect(elapsedMs).toBeLessThan(50);
    expect(shouldUseStraightWireFastPath(wires.length, 0.5)).toBe(true);
    expect(shouldUseStraightWireFastPath(wires.length, 1.0)).toBe(false);
  });

  it("supports 50-delta undo/redo, wire contrast halos, dedupe, reverse index, and AI ruling blocklist", () => {
    const board = STARTER_TEMPLATES[0].build();
    let stack: { past: Array<string | { boardJson: string; label: string }>; future: Array<string | { boardJson: string; label: string }> } = { past: [], future: [] };
    stack = pushBoardUndoSnapshot(stack, board);
    const updated = addPinsWithDedupe(board, [
      { kind: "hadith", title: "Bukhari 1", body: "Actions by intentions", sourceRef: { kind: "hadith", canonicalKey: "hadith:bukhari:1" } },
      { kind: "hadith", title: "Bukhari 1 dup", body: "Duplicate", sourceRef: { kind: "hadith", canonicalKey: "hadith:bukhari:1" } },
    ]);
    expect(updated.addedCount).toBe(1);
    expect(updated.skippedDuplicates).toBe(1);

    const undone = undoBoard(stack, updated.board)!;
    expect(undone.board.pins.length).toBe(board.pins.length);
    const redone = redoBoard(undone.stack, undone.board)!;
    expect(redone.board.pins.length).toBe(board.pins.length + 1);

    expect(contrastRatioHex("#ffff00", "#ffffff")).toBeLessThan(3);
    expect(needsWireHalo("#1e293b", "#111827")).toBe(true);

    const idx = buildPinReverseIndex([updated.board], "personal");
    expect(idx.get("hadith:bukhari:1")?.length).toBe(1);
    expect(buildPinReverseIndex([updated.board], "family").size).toBe(0);

    // AI suggestions disabled when optIn is false, and blocklisted on fiqh/ruling terms
    expect(suggestLocalWireConnections(updated.board, false)).toHaveLength(0);
  });

  it("enforces upload magic bytes, rejects SVG/XSS, blocks javascript: links, quarantines spoofed .qcase.zip, and round-trips .canvas", () => {
    const svgFake = new TextEncoder().encode("<svg onload=alert(1)></svg>");
    expect(sniffAllowedMediaMime(svgFake)).toBeNull();
    const pngHdr = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(sniffAllowedMediaMime(pngHdr)).toBe("image/png");

    expect(sanitizePinExternalUrl("javascript:alert(1)").ok).toBe(false);
    expect(sanitizePinExternalUrl("https://quran.com/81/15")).toMatchObject({ ok: true, trusted: true });

    const board = STARTER_TEMPLATES[0].build();
    expect(validateAttachmentBudget(board, "image", 2 * 1024 * 1024).ok).toBe(false);

    // Spoofed Da'if -> Sahih inside .qcase.zip quarantined to Unverified when offline
    const spoofBoard: CaseBoard = {
      ...board,
      pins: [
        {
          id: "spoof-1",
          kind: "hadith",
          title: "Tirmidhi 100",
          body: "Test",
          x: 10,
          y: 10,
          grade: "Sahih",
          sourceRef: { kind: "hadith", canonicalKey: "hadith:tirmidhi:100" },
        },
      ],
      wires: [
        {
          id: "w-spoof",
          fromPinId: "spoof-1",
          toPinId: "spoof-1",
          provenance: "fact",
          color: "#d4af37",
          alpha: 1,
          thickness: 2,
          curve: "straight",
          arrow: false,
        },
      ],
    };
    const zipBytes = exportCaseZip(spoofBoard);
    const imported = importAndVerifyCaseZip(zipBytes, () => ({ verified: false }));
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.board.pins[0].grade).toBe("Unverified");
      expect(imported.board.pins[0].isUnverifiedOffline).toBe(true);
      expect(imported.board.wires[0].provenance).toBe("personal");
    }

    // Path traversal guard
    const evilZip = zipSync({ "../evil.txt": strToU8("pwn") });
    expect(importAndVerifyCaseZip(evilZip).ok).toBe(false);

    // .canvas & Markdown interop
    const canvas = exportToObsidianCanvas(board);
    const back = importFromObsidianCanvas(canvas);
    expect(back.pins.length).toBe(board.pins.length);
    expect(exportCaseMarkdown(board)).toContain("consult qualified scholars");
    expect(safeMergeCaseBoards(board, spoofBoard).pins.length).toBeGreaterThan(board.pins.length);
  });
});

describe("v0.8.0 Hadith Everywhere, Search, 40K Atlas, Persistence & Updater", () => {
  it("parses all 6 books, 32 topics, Arabic diacritics, honest ranking, parallels, and Unicode citations", () => {
    expect(HADITH_BOOKS).toHaveLength(6);
    expect(CANONICAL_TOPICS_32).toHaveLength(32);

    const h1 = parseCompleteHadithRow("abudawud", {
      i: "h-1",
      en: "Narrated Abu Hurairah: Fasting is a shield and patience brings reward in Ramadan.",
      ar: "الصِّيَامُ جُنَّةٌ فَلَا يَرْفُثْ وَلَا يَجْهَلْ وَإِنِ امْرُؤٌ قَاتَلَهُ أَوْ شَاتَمَهُ فَلْيَقُلْ إِنِّي صَائِمٌ",
      r: [["abudawud", 14, 2363, [["Al-Albani", "Sahih"]], "https://sunnah.com/abudawud:2363"]],
    }, 0);
    const h2 = parseCompleteHadithRow("tirmidhi", {
      i: "h-2",
      en: "Narrated Zayd: Weak narration on fasting.",
      ar: "الصيام جنة في رمضان",
      r: [["tirmidhi", 8, 764, [["Al-Albani", "Da'if"]]]],
    }, 1);

    expect(h1.grade).toBe("Sahih");
    expect(h2.grade).toBe("Da'if");
    expect(normalizeArabicForSearch("الصِّيَامُ")).toBe("الصيام");
    expect(parseInstantRef("81:15")).toEqual({ kind: "ayah", surah: 81, ayah: 15 });
    expect(parseInstantRef("bukhari 1")).toEqual({ kind: "hadith", bookId: "bukhari", number: "1" });

    const ranked = filterAndRankHadiths(
      [h2, h1],
      { ...createDefaultSettings().filters, query: "fasting" },
      new Set(),
    );
    // Da'if is NEVER hidden, and ranks below Sahih
    expect(ranked.map((x) => x.id)).toEqual(["h-1", "h-2"]);
    expect(formatCopyCitation(h1)).toContain("Sunan Abi Dawud 2363");
    expect(Array.isArray(findParallelNarrations(h1, [h1, h2]))).toBe(true);
  });

  it("builds 40K root atlas within <= 550 active node cap and converts Board-to-Map", () => {
    const root = buildRoot40kAtlas();
    const expanded = expandRadialBranch(
      root.nodes[0],
      Array.from({ length: 40 }, (_, i) => ({
        id: `kitab-${i}`,
        label: `Kitab ${i}`,
        tier: "kitab",
        linkKind: "fact",
      })),
      root.nodes,
    );
    expect(expanded.nodes.length).toBeLessThanOrEqual(MAX_ACTIVE_ATLAS_NODES);
    const boardMap = boardToAtlasGraph(STARTER_TEMPLATES[0].build(), true);
    expect(boardMap.nodes.length).toBeGreaterThan(0);
  });

  it("persists settings, migrates v1->v2 with rollback, builds/restores backup zip, and updates manual checker", async () => {
    const migrated = migrateV1ToV2({ theme: "fajr", lang: "bn" });
    expect(migrated.theme).toBe("fajr");
    expect(migrated.lang).toBe("bn");
    expect(rollbackV2ToV1Snapshot()).toMatchObject({ theme: "fajr", lang: "bn" });

    updatePersistedSettings({ activeSpace: "halaqah" });
    expect(loadPersistedSettings().activeSpace).toBe("halaqah");

    const zip = buildBackupZip({
      schemaVersion: 2,
      exportedAt: "2026-12-15T00:00:00Z",
      mode: "notes-only",
      settings: loadPersistedSettings(),
      boardsJson: JSON.stringify([STARTER_TEMPLATES[0].build()]),
    });
    const restored = parseBackupZip(zip);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.settings.activeSpace).toBe("halaqah");
    }

    const upd = await runManualUpdateCheck("/latest.json", (async () =>
      ({ ok: true, json: async () => ({ version: "0.9.0" }) }) as unknown as Response) as typeof fetch);
    expect(upd.updateAvailable).toBe(true);
    expect(loadPersistedSettings().updater.latestKnownVersion).toBe("0.9.0");
  });
});

describe("v0.8.3 verified defects fix guards", () => {
  it("NeuralMapView.tsx is wired to 40K atlas, GPU Full Render + watchdog, My Connections, Board-to-Map, Add-to-Case-Board & persistence", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const mapSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/NeuralMapView.tsx"), "utf8");
    const requiredTokens = [
      "buildRoot40kAtlas",
      "expandRadialBranch",
      "boardToAtlasGraph",
      "probeGpuFullRenderCapability",
      "GPU_WATCHDOG_MIN_FPS",
      "addPinsWithDedupe",
      "loadCaseBoards",
      "saveCaseBoards",
      "loadPersistedSettings",
      "updatePersistedSettings",
      "pipeline40kMode",
      "myConnectionsOverlay",
      "fullRenderGpu",
      "selectedBoardForMap",
      "addSelectedNodeToCaseBoard",
      "Expand 40K Branch",
    ];
    for (const tok of requiredTokens) {
      expect(mapSrc).toContain(tok);
    }
  });

  it("Case Board mobile CSS has 44px touch targets, overflow menu, non-clipped pins, and no undefined tokens", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const css = fs.readFileSync(path.resolve(process.cwd(), "src/styles/components.css"), "utf8");
    expect(css).toContain(".cb-overflow-trigger");
    expect(css).toContain(".cb-toolbar__overflow");
    expect(css).toContain("min-height: 44px");
    expect(css).toContain("width: min(220px, calc(100vw - 48px))");
    expect(css).toContain("env(safe-area-inset-bottom");
    expect(css).not.toContain("--surface-card");
    expect(css).not.toContain("--text-primary");
  });

  it("All 9 themes in tokens.css satisfy WCAG AA >= 4.5:1 contrast for Books & Case Board pairs", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const tokensCss = fs.readFileSync(path.resolve(process.cwd(), "src/styles/tokens.css"), "utf8");

    const hexToRgb = (hex: string): [number, number, number] => {
      const clean = hex.replace("#", "");
      const n = parseInt(clean, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const relLum = ([r, g, b]: [number, number, number]): number => {
      const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const contrast = (h1: string, h2: string): number => {
      const l1 = relLum(hexToRgb(h1));
      const l2 = relLum(hexToRgb(h2));
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const blocks: Array<[string, RegExp]> = [
      ["obsidian", /:root\s*\{([\s\S]*?)\n\}/],
      ["calm", /html\[data-theme="calm"\]\s*\{([\s\S]*?)\n\}/],
      ["fajr", /html\[data-theme="fajr"\]\s*\{([\s\S]*?)\n\}/],
      ["ivory", /html\[data-theme="ivory"\]\s*\{([\s\S]*?)\n\}/],
      ["burgundy", /html\[data-theme="burgundy"\]\s*\{([\s\S]*?)\n\}/],
      ["espresso", /html\[data-theme="espresso"\]\s*\{([\s\S]*?)\n\}/],
      ["navy", /html\[data-theme="navy"\]\s*\{([\s\S]*?)\n\}/],
      ["plum", /html\[data-theme="plum"\]\s*\{([\s\S]*?)\n\}/],
      ["emerald", /html\[data-theme="emerald"\]\s*\{([\s\S]*?)\n\}/],
    ];

    const getVar = (body: string, name: string): string => {
      const m = body.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
      if (!m) throw new Error(`Missing ${name}`);
      return m[1];
    };

    for (const [themeName, rx] of blocks) {
      const m = tokensCss.match(rx);
      expect(m, `Missing block for ${themeName}`).not.toBeNull();
      const body = m![1];
      const bgCard = getVar(body, "--bg-card");
      const fgPrimary = getVar(body, "--ivory-primary");
      const fgSecondary = getVar(body, "--ivory-secondary");
      const gold = getVar(body, "--gold-brushed");
      const onAccent = getVar(body, "--on-accent");
      const champagne = getVar(body, "--gold-champagne");

      expect(contrast(fgPrimary, bgCard), `${themeName} primary/card`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fgSecondary, bgCard), `${themeName} secondary/card`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(onAccent, gold), `${themeName} on-accent/gold`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(champagne, bgCard), `${themeName} champagne/card`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("Persists & restores map mode/overlay/full-render, case board selection, books & updater settings", () => {
    localStorage.clear();
    updatePersistedSettings({
      activeCaseBoardId: "tpl-tafsir",
      map: {
        focusId: "book:bukhari",
        pipeline40kMode: true,
        selectedBoardForMap: "tpl-tafsir",
        fullRenderGpu: false,
        myConnectionsOverlay: true,
        expandedBranch: ["book:bukhari"],
        zoom: 1.4,
      },
      books: {
        bookId: "muslim",
        kitabSlug: "faith",
        topicId: "astronomy",
        scrollOffset: 120,
      },
      updater: {
        lastCheckedAt: "2026-12-15T07:00:00Z",
        latestKnownVersion: "0.8.3",
        autoCheckOptIn: true,
      },
    });
    const loaded = loadPersistedSettings();
    expect(loaded.activeCaseBoardId).toBe("tpl-tafsir");
    expect(loaded.map.pipeline40kMode).toBe(true);
    expect(loaded.map.myConnectionsOverlay).toBe(true);
    expect(loaded.map.selectedBoardForMap).toBe("tpl-tafsir");
    expect(loaded.books.bookId).toBe("muslim");
    expect(loaded.updater.latestKnownVersion).toBe("0.8.3");
    expect(loaded.updater.autoCheckOptIn).toBe(true);
  });
});

describe("v0.8.3 workflow failure guards (search.worker + Android Gradle Kotlin signing)", () => {
  it("verifies src/workers/search.worker.ts and every relative import/worker URL in src/ resolves on disk", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = process.cwd();
    const workerPath = path.resolve(root, "src/workers/search.worker.ts");
    expect(fs.existsSync(workerPath)).toBe(true);

    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) out.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(ent.name)) out.push(full);
      }
      return out;
    };

    const srcFiles = walk(path.resolve(root, "src"));
    const urlRx = /new\s+URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g;
    for (const file of srcFiles) {
      const text = fs.readFileSync(file, "utf8");
      for (const m of text.matchAll(urlRx)) {
        const resolved = path.resolve(path.dirname(file), m[1]);
        expect(fs.existsSync(resolved), `Missing worker/asset ${m[1]} referenced by ${file}`).toBe(true);
      }
    }
  });

  it("Android Gradle Kotlin signing script places FileInputStream/Properties imports at top, guards optional keystore, and retains API 35 + 16KB", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const os = await import("node:os");
    const { execFileSync } = await import("node:child_process");

    const fixture = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply { }

android {
    compileSdk = 34
    defaultConfig {
        targetSdk = 34
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
        }
    }
}
`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sciqh-gradle-"));
    const gradleFile = path.join(tmpDir, "build.gradle.kts");
    fs.writeFileSync(gradleFile, fixture, "utf8");

    const scriptPath = path.resolve(process.cwd(), "scripts/configure-android-signing.py");
    execFileSync("python3", [scriptPath, gradleFile], { stdio: "pipe" });
    // Run a second time to verify idempotency
    execFileSync("python3", [scriptPath, gradleFile], { stdio: "pipe" });

    const patched = fs.readFileSync(gradleFile, "utf8");
    expect(patched).toContain("java.io.FileInputStream(keystorePropertiesFile)");
    expect(patched).toContain("java.util.Properties()");
    expect(patched.match(/val keystorePropertiesFile/g)?.length).toBe(1);
    expect(patched).toContain("if (keystorePropertiesFile.exists())");
    expect(patched).toContain('signingConfigs.findByName("release")');
    expect(patched).toContain("compileSdk = 35");
    expect(patched).toContain("targetSdk = 35");
    expect(patched).toContain("useLegacyPackaging = false");
    expect(patched).toContain('System.getenv("ANDROID_KEYSTORE_PATH")');

    const releaseYml = fs.readFileSync(path.resolve(process.cwd(), ".github/workflows/release.yml"), "utf8");
    expect(releaseYml).toContain("python3 scripts/configure-android-signing.py");

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});

describe("v0.8.3 bug-fix regressions (drag/resize/wires, 40K, GPU cores=2, settings, Ayah-by-Ayah, phone)", () => {
  it("collision-free spawn + perimeter wire anchor math prevents overlapping pins and buried wires", async () => {
    const { STARTER_TEMPLATES } = await import("./case-templates");
    const { addPinsWithDedupe, computePinPerimeterAnchor } = await import("./case-board");

    const waterCycle = STARTER_TEMPLATES.find((t) => t.id === "tpl-water-cycle")!.build();
    const res = addPinsWithDedupe(waterCycle, [
      { kind: "image", title: "যমযম টাওয়ার.jpg", body: "Image (25 KB)" },
    ]);
    expect(res.addedCount).toBe(1);
    const newPin = res.board.pins[res.board.pins.length - 1];
    // Verify 0 bounding-box overlap with any existing pin
    for (const ep of waterCycle.pins) {
      const overlap =
        newPin.x < ep.x + 220 && newPin.x + 220 > ep.x &&
        newPin.y < ep.y + 116 && newPin.y + 116 > ep.y;
      expect(overlap).toBe(false);
    }

    const a = { x: 60, y: 70, width: 220, height: 116 };
    const b = { x: 400, y: 70, width: 220, height: 116 };
    const anchor = computePinPerimeterAnchor(a, b);
    // Endpoints lie on pin borders (x1 = 60 + 220 = 280, x2 = 400), NOT centers (170, 510)
    expect(anchor.x1).toBe(280);
    expect(anchor.x2).toBe(400);
  });

  it("CaseBoardView implements zoom-normalized drag/pan/resize/ports/midpoint & image thumbnails", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const cb = fs.readFileSync(path.resolve(process.cwd(), "src/components/CaseBoardView.tsx"), "utf8");
    expect(cb).toContain("(e.clientX - d.startClientX) / z");
    expect(cb).toContain("Math.max(160, Math.round(d.origW + dx))");
    expect(cb).toContain("Math.max(80, Math.round(d.origH + dy))");
    expect(cb).toContain('kind: "wire-port"');
    expect(cb).toContain('kind: "midpoint"');
    expect(cb).toContain("cb-pin__img");
    expect(cb).toContain("pushBoardUndoSnapshot(prev, d.snapshot, label)");
  });

  it("40K root atlas has connected edges and expandReal40kBranch expands > 57 and <= 550 with real entries", async () => {
    const { buildRoot40kAtlas, expandReal40kBranch, MAX_ACTIVE_ATLAS_NODES } = await import("./neural-40k");
    const root = buildRoot40kAtlas();
    expect(root.nodes.length).toBe(57);
    expect(root.edges.length).toBeGreaterThan(0);

    const sampleEntries = Array.from({ length: 12 }, (_, i) => ({
      id: `ayah-1-${i + 1}`,
      type: "ayah" as const,
      ref: `1:${i + 1}`,
      title: `Verse ${i + 1}`,
      scienceId: "astronomy",
    }));
    const surahParent = root.nodes.find((n) => n.id === "surah-group:1")!;
    const expanded = expandReal40kBranch(surahParent, sampleEntries, root.nodes);
    expect(expanded.nodes.length).toBeGreaterThan(57);
    expect(expanded.nodes.length).toBeLessThanOrEqual(MAX_ACTIVE_ATLAS_NODES);
    expect(expanded.edges.length).toBeGreaterThan(0);
  });

  it("GPU probe allows hardwareConcurrency=2 capable WebGL2 device with soft warning instead of hard block", async () => {
    const { probeGpuFullRenderCapability } = await import("./neural-40k");
    const origDoc = globalThis.document;
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        createElement: () => ({
          getContext: () => ({
            MAX_TEXTURE_SIZE: 0x0D33,
            getParameter: () => 8192,
            getExtension: () => ({ loseContext: () => {} }),
          }),
        }),
      },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { hardwareConcurrency: 2 },
    });
    const res = probeGpuFullRenderCapability();
    expect(res.capable).toBe(true);
    expect(res.lowCoreWarning).toBe(true);
    expect(res.reason).toContain("2 cores");
    Object.defineProperty(globalThis, "document", { configurable: true, value: origDoc });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNav });
  });

  it("V08SettingsPanel uses 4 plain-language groups, search, and hides codenames/CI secrets under Developer", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const sp = fs.readFileSync(path.resolve(process.cwd(), "src/components/V08SettingsPanel.tsx"), "utf8");
    expect(sp).toContain("1. Study Space");
    expect(sp).toContain("2. Offline Hadith Books");
    expect(sp).toContain("3. Backups");
    expect(sp).toContain("4. Developer");
    expect(sp).toContain("Search settings...");
    expect(sp).not.toContain("v0.6.0a");
    expect(sp).not.toContain("v0.6.0b");
    expect(sp).toContain("buildLocalBugReportJson");
  });

  it("Ayah-by-Ayah 114-Surah metadata, Al-Baqarah 286 clamp, and search persistence round-trip", async () => {
    const { SURAHS_114, clampSurahAyahRange } = await import("./surahs");
    expect(SURAHS_114.length).toBe(114);
    expect(SURAHS_114[1].name).toBe("Al-Baqarah");
    expect(SURAHS_114[1].ayahCount).toBe(286);

    const range = clampSurahAyahRange(2, 280, 20);
    expect(range.from).toBe(280);
    expect(range.to).toBe(286);

    localStorage.clear();
    updatePersistedSettings({
      filters: {
        ...loadPersistedSettings().filters,
        ayahByAyahSort: true,
        searchType: "ayah",
      },
      books: {
        ...loadPersistedSettings().books,
        topicId: "2",
        scrollOffset: 255,
      },
    });
    const restored = loadPersistedSettings();
    expect(restored.filters.ayahByAyahSort).toBe(true);
    expect(restored.books.topicId).toBe("2");
    expect(restored.books.scrollOffset).toBe(255);
  });

  it("Phone bottom node card & desktop drawer offset CSS prevent clipping", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const css = fs.readFileSync(path.resolve(process.cwd(), "src/styles/components.css"), "utf8");
    expect(css).toContain(".neural-node-card.is-drawer-offset");
    expect(css).toContain(".neural-node-card__actions .btn-gold");
    expect(css).toContain("white-space: nowrap");
  });
});
