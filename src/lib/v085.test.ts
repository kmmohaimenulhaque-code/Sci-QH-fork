import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
import { APP_VERSION } from "./feature-flags";
import {
  CASE_BOARDS_STORAGE_KEY,
  exportCaseMarkdown,
  exportCaseZip,
  exportToObsidianCanvas,
  importAndVerifyCaseZip,
  loadCaseBoards,
  sanitizeBoardAyahPointers,
  type CaseBoard,
} from "./case-board";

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

function makeLegacyBoard(): CaseBoard {
  return {
    id: "board-legacy",
    title: "Legacy QF Migration Board",
    spaceId: "personal",
    isTemplateFork: false,
    camera: { x: 0, y: 0, zoom: 1 },
    frames: [],
    pins: [
      {
        id: "pin-ayah-1",
        kind: "ayah",
        title: "Surah Al-Baqarah 2:164",
        subtitle: "Signs in Creation",
        body: "Indeed, in the creation of the heavens and the earth... [legacy bundled translation]",
        userNote: "Compare with 3:190",
        x: 100,
        y: 120,
        width: 260,
        height: 180,
        sourceRef: {
          kind: "ayah",
          canonicalKey: "ayah:2:164",
          entryId: "2:164",
        },
      },
      {
        id: "pin-ayah-key-only",
        kind: "curated",
        title: "Surah Ar-Rum 30:48",
        subtitle: "Winds Raising Clouds",
        body: "Allah is He Who sends the winds... [legacy translation]",
        x: 420,
        y: 120,
        sourceRef: {
          kind: "curated",
          canonicalKey: "ayah:30:48",
        },
      },
      {
        id: "pin-hadith-1",
        kind: "hadith",
        title: "Sahih al-Bukhari #1",
        subtitle: "Umar bin Al-Khattab",
        body: "Actions are judged by intentions...",
        x: 100,
        y: 360,
        sourceRef: {
          kind: "hadith",
          canonicalKey: "hadith:bukhari:1",
          book: "bukhari",
          number: "1",
          grade: "Sahih",
        },
      },
      {
        id: "pin-note-1",
        kind: "personal-note",
        title: "My Study Note",
        body: "Keep this personal reflection intact.",
        x: 420,
        y: 360,
      },
      {
        id: "pin-link-1",
        kind: "link",
        title: "Reference Paper",
        body: "External citation summary",
        externalUrl: "https://quran.com/2/164",
        x: 740,
        y: 360,
      },
    ],
    wires: [
      {
        id: "w-1",
        fromPinId: "pin-ayah-1",
        toPinId: "pin-hadith-1",
        provenance: "personal",
        color: "#d4af37",
        alpha: 0.9,
        thickness: 2,
        curve: "curved",
        arrow: true,
      },
    ],
    updatedAt: "2026-12-15T00:00:00.000Z",
  };
}

describe("v0.8.5 version consistency", () => {
  it("bumps all version fields to 0.8.5", () => {
    expect(APP_VERSION).toBe("0.8.5");
    const root = process.cwd();
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.version).toBe("0.8.5");
    const tauriConf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
    expect(tauriConf.version).toBe("0.8.5");
    const cargo = fs.readFileSync(path.join(root, "src-tauri/Cargo.toml"), "utf8");
    expect(cargo).toContain('version = "0.8.5"');
    const sw = fs.readFileSync(path.join(root, "public/sw.js"), "utf8");
    expect(sw).toContain("sci-qh-shell-v2-0.8.5");
    expect(sw).toContain("sci-qh-runtime-v2-0.8.5");
  });
});

describe("v0.8.5 Quran Foundation pointer migration on load and export", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  it("legacyAyahPinBodyStrippedOnLoad (including malformed legacy pins surviving without losing boards)", () => {
    const legacyBoard = makeLegacyBoard();
    // Inject a malformed pin alongside valid ones
    const boardWithMalformed = {
      ...legacyBoard,
      pins: [
        ...legacyBoard.pins,
        { id: "malformed-ayah", kind: "ayah", title: "Surah 1:1", body: "In the name of Allah..." } as unknown as CaseBoard["pins"][number],
      ],
    };
    localStorage.setItem(CASE_BOARDS_STORAGE_KEY, JSON.stringify([boardWithMalformed]));

    const loaded = loadCaseBoards([]);
    expect(loaded).toHaveLength(1);
    const ayah1 = loaded[0].pins.find((p) => p.id === "pin-ayah-1")!;
    const ayahKeyOnly = loaded[0].pins.find((p) => p.id === "pin-ayah-key-only")!;
    const malformed = loaded[0].pins.find((p) => p.id === "malformed-ayah")!;

    expect(ayah1.body).not.toContain("heavens and the earth");
    expect(ayah1.body).toContain("Quran Foundation pointer");
    expect(ayah1.title).toBe("Surah Al-Baqarah 2:164");
    expect(ayah1.subtitle).toBe("Signs in Creation");
    expect(ayah1.sourceRef?.canonicalKey).toBe("ayah:2:164");
    expect(ayah1.x).toBe(100);
    expect(ayah1.y).toBe(120);
    expect(ayah1.width).toBe(260);
    expect(ayah1.height).toBe(180);

    expect(ayahKeyOnly.body).not.toContain("sends the winds");
    expect(ayahKeyOnly.body).toContain("Quran Foundation pointer");

    expect(malformed.body).not.toContain("In the name of Allah");
    expect(malformed.body).toContain("Quran Foundation pointer");
    expect(loaded[0].wires).toHaveLength(1);
  });

  it("legacyAyahPinBodyStrippedOnExport across .qcase.zip, Obsidian .canvas, Markdown, and import", () => {
    const legacyBoard = makeLegacyBoard();

    // 1. .qcase.zip
    const zipBytes = exportCaseZip(legacyBoard);
    const unzipped = unzipSync(zipBytes);
    const boardJson = JSON.parse(strFromU8(unzipped["board.json"])) as CaseBoard;
    const zipAyah = boardJson.pins.find((p) => p.id === "pin-ayah-1")!;
    expect(zipAyah.body).not.toContain("heavens and the earth");
    expect(zipAyah.body).toContain("Quran Foundation pointer");

    // 2. importAndVerifyCaseZip also strips if an external/old zip had legacy ayah body
    const reimported = importAndVerifyCaseZip(zipBytes);
    expect(reimported.ok).toBe(true);
    if (reimported.ok) {
      const impAyah = reimported.board.pins.find((p) => p.id === "pin-ayah-1")!;
      expect(impAyah.body).not.toContain("heavens and the earth");
      expect(impAyah.body).toContain("Quran Foundation pointer");
    }

    // 3. Obsidian .canvas
    const canvas = exportToObsidianCanvas(legacyBoard);
    const ayahNode = canvas.nodes.find((n) => n.id === "pin-ayah-1")!;
    expect(ayahNode.text).not.toContain("heavens and the earth");
    expect(ayahNode.text).toContain("Quran Foundation pointer");

    // 4. Markdown
    const md = exportCaseMarkdown(legacyBoard);
    expect(md).not.toContain("heavens and the earth");
    expect(md).toContain("Quran Foundation pointer");
  });

  it("userNotePreserved across load and export", () => {
    const legacyBoard = makeLegacyBoard();
    localStorage.setItem(CASE_BOARDS_STORAGE_KEY, JSON.stringify([legacyBoard]));
    const loaded = loadCaseBoards([]);
    const ayah1 = loaded[0].pins.find((p) => p.id === "pin-ayah-1")!;
    expect(ayah1.userNote).toBe("Compare with 3:190");

    const zipBytes = exportCaseZip(legacyBoard);
    const unzipped = unzipSync(zipBytes);
    const boardJson = JSON.parse(strFromU8(unzipped["board.json"])) as CaseBoard;
    expect(boardJson.pins.find((p) => p.id === "pin-ayah-1")!.userNote).toBe("Compare with 3:190");
  });

  it("hadithPinBodyUntouched (and personal-note / link pins untouched)", () => {
    const legacyBoard = makeLegacyBoard();
    const sanitized = sanitizeBoardAyahPointers(legacyBoard);
    expect(sanitized.pins.find((p) => p.id === "pin-hadith-1")!.body).toBe("Actions are judged by intentions...");
    expect(sanitized.pins.find((p) => p.id === "pin-note-1")!.body).toBe("Keep this personal reflection intact.");
    expect(sanitized.pins.find((p) => p.id === "pin-link-1")!.body).toBe("External citation summary");
  });

  it("migrationIdempotent (second sanitize / load produces identical output)", () => {
    const legacyBoard = makeLegacyBoard();
    const first = sanitizeBoardAyahPointers(legacyBoard);
    const second = sanitizeBoardAyahPointers(first);
    expect(second).toEqual(first);
  });
});

describe("v0.8.5 Android Gradle Kotlin DSL signing & API 36 workflow", () => {
  it("configure-android-signing.py emits pure Kotlin with zero java.* references, API 36, minSdk >= 26, and is idempotent", () => {
    const fixture = `plugins {
    id("com.android.application")
}

val tauriProperties = Properties().apply { }

android {
    compileSdk = 34
    defaultConfig {
        minSdk = 24
        targetSdk = 34
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
        }
    }
}
`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sciqh-v085-gradle-"));
    const appDir = path.join(tmpDir, "app");
    fs.mkdirSync(appDir, { recursive: true });
    const gradleFile = path.join(appDir, "build.gradle.kts");
    const gradlePropsFile = path.join(tmpDir, "gradle.properties");
    fs.writeFileSync(gradleFile, fixture, "utf8");
    fs.writeFileSync(gradlePropsFile, "org.gradle.jvmargs=-Xmx2048m\n", "utf8");

    const scriptPath = path.resolve(process.cwd(), "scripts/configure-android-signing.py");
    execFileSync("python3", [scriptPath, gradleFile], { stdio: "pipe" });
    const afterFirst = fs.readFileSync(gradleFile, "utf8");
    execFileSync("python3", [scriptPath, gradleFile], { stdio: "pipe" });
    const afterSecond = fs.readFileSync(gradleFile, "utf8");

    // Idempotency
    expect(afterSecond).toBe(afterFirst);

    // Zero java.* or import java.* references
    expect(afterSecond).not.toContain("java.io.");
    expect(afterSecond).not.toContain("java.util.");
    expect(afterSecond).not.toMatch(/import\s+java\./);

    // Unsigned / no-keystore.properties path + env-var fallbacks
    expect(afterSecond).toContain("if (keystorePropertiesFile.exists())");
    expect(afterSecond).toContain('signingConfigs.findByName("release")');
    expect(afterSecond).toContain('System.getenv("ANDROID_KEYSTORE_PATH")');
    expect(afterSecond).toContain('System.getenv("ANDROID_KEY_ALIAS")');
    expect(afterSecond).toContain('System.getenv("ANDROID_KEYSTORE_PASSWORD")');
    expect(afterSecond).toContain('System.getenv("ANDROID_KEY_PASSWORD")');

    // API 36 + minSdk >= 26 + 16 KB page-size alignment
    expect(afterSecond).toContain("compileSdk = 36");
    expect(afterSecond).toContain("targetSdk = 36");
    expect(afterSecond).toContain("minSdk = 26");
    expect(afterSecond).not.toContain("minSdk = 24");
    expect(afterSecond).toContain("useLegacyPackaging = false");

    // gradle.properties suppressUnsupportedCompileSdk=36
    const props = fs.readFileSync(gradlePropsFile, "utf8");
    expect(props).toContain("android.suppressUnsupportedCompileSdk=36");

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("release.yml installs android-36, sets timeout-minutes: 45, keeps aarch64-apple-darwin, and has valid inline Python", () => {
    const workflowPath = path.resolve(process.cwd(), ".github/workflows/release.yml");
    const yml = fs.readFileSync(workflowPath, "utf8");
    expect(yml).toContain("platforms;android-36");
    expect(yml).toContain("build-tools;36.0.0");
    expect(yml).toContain("timeout-minutes: 45");
    expect(yml).toContain("aarch64-apple-darwin");
    expect(yml).toContain("android.suppressUnsupportedCompileSdk=36");

    // Verify all inline python3 - << 'EOF' blocks parse with ast.parse
    const pyCheck = `
import ast, re, pathlib
yml = pathlib.Path(${JSON.stringify(workflowPath)}).read_text()
blocks = [m[1] for m in re.findall(r"python3 - <<\s*'(PY|EOF)'\\n(.*?)\\n\\s*\\1", yml, re.S)]
assert len(blocks) >= 1, "Expected inline python blocks"
for b in blocks:
    lines = b.splitlines()
    min_indent = min((len(l) - len(l.lstrip())) for l in lines if l.strip())
    dedented = "\\n".join(l[min_indent:] if len(l) >= min_indent else l for l in lines)
    ast.parse(dedented)
`;
    execFileSync("python3", ["-c", pyCheck], { stdio: "pipe" });
  });
});
