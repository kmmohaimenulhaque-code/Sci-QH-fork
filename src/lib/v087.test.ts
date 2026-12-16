import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { APP_VERSION } from "./feature-flags";
import { CaseBoardView } from "../components/CaseBoardView";
import {
  CASE_BOARDS_STORAGE_KEY,
  DEFAULT_WIRE_COLOR,
  exportCaseZip,
  importAndVerifyCaseZip,
  loadCaseBoards,
  normalizeHex,
  pushBoardUndoSnapshot,
  renameWire,
  saveCaseBoards,
  truncateWireLabel,
  undoBoard,
  updateWireColor,
  type BoardDeltaStack,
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

function makeWireBoard(): CaseBoard {
  return {
    id: "board-wires",
    title: "Wire Test Board",
    spaceId: "personal",
    isTemplateFork: false,
    camera: { x: 0, y: 0, zoom: 1 },
    frames: [],
    pins: [
      { id: "p1", kind: "personal-note", title: "Pin 1", body: "Body 1", x: 60, y: 60 },
      { id: "p2", kind: "personal-note", title: "Pin 2", body: "Body 2", x: 360, y: 60 },
      { id: "p3", kind: "personal-note", title: "Pin 3", body: "Body 3", x: 200, y: 260 },
    ],
    wires: [
      {
        id: "w1",
        fromPinId: "p1",
        toPinId: "p2",
        provenance: "personal",
        color: "#38bdf8",
        alpha: 0.9,
        thickness: 2,
        curve: "curved",
        arrow: true,
      },
      {
        id: "w2",
        fromPinId: "p2",
        toPinId: "p3",
        provenance: "fact",
        color: "#10b981",
        alpha: 0.9,
        thickness: 2,
        curve: "curved",
        arrow: true,
      },
    ],
    updatedAt: "2026-12-16T00:00:00.000Z",
  };
}

const ROOT = process.cwd();
const CASE_BOARD_TSX = fs.readFileSync(path.join(ROOT, "src/components/CaseBoardView.tsx"), "utf8");
const COMPONENTS_CSS = fs.readFileSync(path.join(ROOT, "src/styles/components.css"), "utf8");

describe("v0.8.7 Top Built-In Color Strip Removal, Wire Picker & Individual Naming", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  it("version is bumped to 0.8.7 in app version files", () => {
    expect(APP_VERSION).toBe("0.8.7");
  });

  it("topBuiltInColorStripRemoved", () => {
    const html = renderToStaticMarkup(createElement(CaseBoardView, { lang: "en" }));
    expect(html).not.toContain("Wire Colour:");
    expect(html).not.toContain("filter-chips");
    expect(CASE_BOARD_TSX).not.toContain("wireSwatches");
    expect(CASE_BOARD_TSX).not.toContain("wireColorFilter");
  });

  it("existingWireColorsSurvivePaletteRemoval", () => {
    const board = makeWireBoard();
    saveCaseBoards([board]);
    const loaded = loadCaseBoards([]);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].wires.find((w) => w.id === "w1")?.color).toBe("#38bdf8");
    expect(loaded[0].wires.find((w) => w.id === "w2")?.color).toBe("#10b981");

    const html = renderToStaticMarkup(createElement(CaseBoardView, { lang: "en" }));
    // Starter template wires render with their stored colors in SVG
    expect(html).toContain('stroke="#38bdf8"');
    expect(html).toContain('stroke="#10b981"');
  });

  it("clickWireOpensInspectorWithPickerAndNameField", () => {
    expect(CASE_BOARD_TSX).toContain('className={`cb-wire-group${isSelected ? " is-selected" : ""}`}');
    expect(CASE_BOARD_TSX).toContain('className="cb-wire-selected-halo"');
    expect(CASE_BOARD_TSX).toContain('aria-label="Wire Inspector"');
    expect(CASE_BOARD_TSX).toContain('aria-label="Wire name"');
    expect(CASE_BOARD_TSX).toContain('aria-label="Wire color picker"');
    expect(CASE_BOARD_TSX).toContain('aria-label="Wire hex color"');
    expect(CASE_BOARD_TSX).toContain('if (e.key === "Enter" || e.key === " ")');
  });

  it("wireHitAreaIsFingerFriendly", () => {
    expect(CASE_BOARD_TSX).toContain("const hitStrokeWidth = Math.max(28, Math.round(28 / Math.max(0.5, activeBoard.camera.zoom)));");
    expect(CASE_BOARD_TSX).toContain('className="cb-wire-hit" stroke="transparent" strokeWidth={hitStrokeWidth}');
    // Pins/cards still win their own clicks and canvas pan still works outside wires
    expect(CASE_BOARD_TSX).toContain('if ((e.target as HTMLElement).closest(".cb-pin, .cb-wire-midpoint');
  });

  it("colorPickerRecolorsOnlyThatWire, hexFieldValidation, cancelRevertsColor, and colorChangeIsSingleUndoStep", () => {
    const b0 = makeWireBoard();
    const b1 = updateWireColor(b0, "w1", "#ec4899");
    expect(b1.wires.find((w) => w.id === "w1")?.color).toBe("#ec4899");
    expect(b1.wires.find((w) => w.id === "w2")?.color).toBe("#10b981");

    // hexFieldValidation: invalid hex rejected without corrupting wire
    expect(normalizeHex("not-a-hex")).toBeNull();
    const unchanged = updateWireColor(b1, "w1", "not-a-hex");
    expect(unchanged.wires.find((w) => w.id === "w1")?.color).toBe("#ec4899");

    // Reset to default affects only w1
    const resetB = updateWireColor(b1, "w1", DEFAULT_WIRE_COLOR);
    expect(resetB.wires.find((w) => w.id === "w1")?.color).toBe(DEFAULT_WIRE_COLOR);
    expect(resetB.wires.find((w) => w.id === "w2")?.color).toBe("#10b981");

    // colorChangeIsSingleUndoStep: multiple live drag ticks collapse to 1 undo snapshot
    let stack: BoardDeltaStack = { past: [], future: [] };
    stack = pushBoardUndoSnapshot(stack, b0, "Edit wire");
    const finalBoard = updateWireColor(updateWireColor(b0, "w1", "#ff0000"), "w1", "#00ff88");
    const undone = undoBoard(stack, finalBoard);
    expect(undone).not.toBeNull();
    expect(undone!.board.wires.find((w) => w.id === "w1")?.color).toBe("#38bdf8");

    // cancelWireEditSession reverts dirty edits
    expect(CASE_BOARD_TSX).toContain("const cancelWireEditSession = () => {");
    expect(CASE_BOARD_TSX).toContain("mutateBoardLive(() => snap);");
  });

  it("renameWirePersistsAcrossSaveReloadExportImport, clearNameRemovesLabel, duplicateNamesAllowed, and longNameTruncatesOnCanvasFullInInspector", () => {
    const b0 = makeWireBoard();
    const longName = "Direct Gravitational Collapse Evidence Chain";
    const b1 = renameWire(b0, "w1", longName);
    const b2 = renameWire(b1, "w2", longName); // duplicateNamesAllowed (identity is wire id)

    expect(b2.wires.find((w) => w.id === "w1")?.label).toBe(longName);
    expect(b2.wires.find((w) => w.id === "w2")?.label).toBe(longName);

    // Canvas truncates while inspector keeps full name
    const truncated = truncateWireLabel(longName, 22);
    expect(truncated.length).toBeLessThanOrEqual(22);
    expect(truncated.endsWith("…")).toBe(true);
    expect(CASE_BOARD_TSX).toContain("const shortLabel = truncateWireLabel(trimmedLabel, 22);");
    expect(CASE_BOARD_TSX).toContain('value={selectedWire.label || ""}');

    // Persist across save/reload
    saveCaseBoards([b2]);
    const reloaded = loadCaseBoards([]);
    expect(reloaded[0].wires.find((w) => w.id === "w1")?.label).toBe(longName);

    // Persist across .qcase.zip export/import
    const zipBytes = exportCaseZip(reloaded[0]);
    const imported = importAndVerifyCaseZip(zipBytes);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.board.wires.find((w) => w.id === "w1")?.label).toBe(longName);
      expect(imported.board.wires.find((w) => w.id === "w2")?.label).toBe(longName);
    }

    // clearNameRemovesLabel on w1 without touching w2
    const cleared = renameWire(b2, "w1", "   ");
    expect(cleared.wires.find((w) => w.id === "w1")?.label).toBeUndefined();
    expect(cleared.wires.find((w) => w.id === "w2")?.label).toBe(longName);
  });

  it("inspectorReachableWithSheetSeeMoreExpanded", () => {
    expect(COMPONENTS_CSS).toMatch(/\.cb-wire-inspector\s*\{[^}]*z-index:\s*65;[^}]*max-height:\s*calc\(100dvh - var\(--cb-bottom-offset\) - 88px\);[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;[^}]*touch-action:\s*pan-y;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-shell\.is-fullscreen\s+\.cb-wire-inspector,\s*\.cb-shell:fullscreen\s+\.cb-wire-inspector\s*\{\s*z-index:\s*132;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-wire-inspector__name\s*\{[^}]*min-height:\s*44px;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-wire-inspector__picker\s*\{[^}]*width:\s*44px;\s*height:\s*44px;/s);
    expect(COMPONENTS_CSS).toMatch(/\.cb-wire-inspector__hex\s*\{[^}]*min-height:\s*44px;/s);
  });

  it("androidSigningAndWorkflowByteIdentical vs v0.8.6 baseline", () => {
    const out = execFileSync("git", ["diff", "--name-only", "v086-base", "--", ".github/workflows/release.yml", "scripts/configure-android-signing.py", "src-tauri/gen/android"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim();
    expect(out).toBe("");
  });
});
