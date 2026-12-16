import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, beforeEach } from "vitest";
import {
  computeParallelWireOffsets,
  deletePinAtomic,
  deleteWireAtomic,
  duplicatePin,
  loadCaseBoards,
  pinToSelectedBoard,
  pushBoardUndoSnapshot,
  resolvePinLinks,
  saveCaseBoards,
  undoBoard,
  type BoardDeltaStack,
  type CaseBoard,
} from "./case-board";
import { CaseBoardView } from "../components/CaseBoardView";
import { BoardPickerPopover } from "../components/BoardPickerPopover";
import { APP_VERSION } from "./feature-flags";

function installMemoryStorage() {
  const makeStore = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, String(v)); },
      removeItem: (k: string) => { map.delete(k); },
      clear: () => { map.clear(); },
      get length() { return map.size; },
      key: (i: number) => [...map.keys()][i] ?? null,
    };
  };
  Object.defineProperty(globalThis, "localStorage", { value: makeStore(), configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: makeStore(), configurable: true });
}

function makeSampleBoard(overrides: Partial<CaseBoard> = {}): CaseBoard {
  return {
    id: "board-alpha",
    title: "Black Holes & Cosmic Collapses",
    spaceId: "personal",
    isTemplateFork: false,
    camera: { x: 0, y: 0, zoom: 1 },
    frames: [
      { id: "f1", title: "81:15-16 Verses", x: 20, y: 20, width: 320, height: 220, color: "#d4af37" },
    ],
    pins: [
      {
        id: "p1",
        kind: "ayah",
        title: "Surah At-Takwir 81:15-16",
        body: "Ayah pointer only",
        x: 40,
        y: 60,
        sourceRef: { kind: "ayah", canonicalKey: "ayah:81:15-16" },
      },
      {
        id: "p2",
        kind: "hadith",
        title: "Sahih al-Bukhari #1",
        body: "Intentions hadith",
        x: 340,
        y: 60,
        sourceRef: { kind: "hadith", canonicalKey: "hadith:bukhari:1", book: "bukhari", number: "1" },
      },
    ],
    wires: [
      {
        id: "w1",
        fromPinId: "p1",
        toPinId: "p2",
        provenance: "personal",
        color: "#d4af37",
        alpha: 0.9,
        thickness: 2,
        curve: "curved",
        arrow: true,
      },
      {
        id: "w2",
        fromPinId: "p1",
        toPinId: "p2",
        provenance: "fact",
        color: "#38bdf8",
        alpha: 0.9,
        thickness: 2,
        curve: "curved",
        arrow: true,
        label: "Thematic Link",
      },
    ],
    updatedAt: "2026-12-16T00:00:00Z",
    ...overrides,
  };
}

const ROOT = resolve(__dirname, "../..");

describe("v0.8.4 Case Board, Quick Pin Picker & Hyperlinks", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  it("version is bumped to 0.8.4", () => {
    expect(APP_VERSION).toBe("0.8.8");
  });

  it("deletePinAtomic removes pin + connected wires in one undoable step", () => {
    const b0 = makeSampleBoard();
    let stack: BoardDeltaStack = { past: [], future: [] };
    stack = pushBoardUndoSnapshot(stack, b0, "Delete pin");
    const b1 = deletePinAtomic(b0, "p1");
    expect(b1.pins).toHaveLength(1);
    expect(b1.wires).toHaveLength(0);

    const undone = undoBoard(stack, b1);
    expect(undone).not.toBeNull();
    expect(undone!.board.pins).toHaveLength(2);
    expect(undone!.board.wires).toHaveLength(2);
    expect(undone!.label).toBe("Delete pin");

    const b2 = deleteWireAtomic(b0, "w1");
    expect(b2.wires).toHaveLength(1);
  });

  it("undoIgnoresCamera: handleZoom, handleFitAll, and pan use mutateBoardLive instead of commitBoardUpdate", () => {
    const cb = readFileSync(resolve(ROOT, "src/components/CaseBoardView.tsx"), "utf8");
    const zoomBlock = cb.slice(cb.indexOf("const handleZoom"), cb.indexOf("const handleFitAll") + 120);
    expect(zoomBlock).toContain("mutateBoardLive");
    expect(zoomBlock).not.toContain("commitBoardUpdate");
  });

  it("parallelWireFanning assigns distinct offsets to parallel wires", () => {
    const b = makeSampleBoard({
      wires: [
        { id: "w1", fromPinId: "p1", toPinId: "p2", provenance: "personal", color: "#d4af37", alpha: 1, thickness: 2, curve: "curved", arrow: true },
        { id: "w2", fromPinId: "p1", toPinId: "p2", provenance: "personal", color: "#38bdf8", alpha: 1, thickness: 2, curve: "curved", arrow: true },
        { id: "w3", fromPinId: "p2", toPinId: "p1", provenance: "fact", color: "#10b981", alpha: 1, thickness: 2, curve: "curved", arrow: true },
      ],
    });
    const offsets = computeParallelWireOffsets(b.wires);
    const sigs = new Set([...offsets.values()].map((v) => `${v.ox}:${v.oy}`));
    expect(sigs.size).toBe(3);
  });

  it("legacyBoardMigration loads v0.8.2/v0.8.3 board without locked/zIndex/fromSide", () => {
    const legacy = makeSampleBoard();
    saveCaseBoards([legacy]);
    const loaded = loadCaseBoards([]);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].pins[0].locked).toBeUndefined();
    expect(loaded[0].pins[0].zIndex).toBeUndefined();
    const dup = duplicatePin(loaded[0], "p1");
    expect(dup.newPin).not.toBeNull();
    expect(dup.newPin!.locked).toBe(false);
  });

  it("boardPickerTarget pins to selected board (not boards[0]) and supports new board creation", () => {
    const b1 = makeSampleBoard({ id: "b1", title: "First Board" });
    const b2 = makeSampleBoard({ id: "b2", title: "Second Board", pins: [], wires: [] });

    const res = pinToSelectedBoard([b1, b2], "b2", {
      kind: "ayah",
      title: "Al-Fatihah 1:2",
      body: "Surah Al-Fatihah (1:2) — Quran Foundation pointer",
      sourceRef: { kind: "ayah", canonicalKey: "ayah:1:2" },
    });
    expect(res.targetBoard.id).toBe("b2");
    expect(res.boards[0].pins).toHaveLength(2);
    expect(res.boards[1].pins).toHaveLength(1);

    const resNew = pinToSelectedBoard([], null, {
      kind: "hadith",
      title: "Bukhari #1",
      body: "Actions are by intentions",
      sourceRef: { kind: "hadith", canonicalKey: "hadith:bukhari:1", book: "bukhari", number: "1" },
    }, "My Hadith Study");
    expect(resNew.boards).toHaveLength(1);
    expect(resNew.targetBoard.title).toBe("My Hadith Study");
    expect(resNew.targetBoard.pins).toHaveLength(1);
  });

  it("resolvePinLinks generates hyperlinks for ayah, hadith, curated, and link pins", () => {
    const ayahLinks = resolvePinLinks(makeSampleBoard().pins[0]);
    expect(ayahLinks.internalHref).toContain("#/search?q=81%3A15-16");
    expect(ayahLinks.externalHref).toBe("https://quran.com/81/15");

    const hadithLinks = resolvePinLinks(makeSampleBoard().pins[1]);
    expect(hadithLinks.internalHref).toBe("#/books/bukhari/1");
    expect(hadithLinks.externalHref).toBe("https://sunnah.com/bukhari:1");

    const linkPin = resolvePinLinks({
      id: "l1",
      kind: "link",
      title: "GitHub",
      body: "https://github.com/example",
      x: 0,
      y: 0,
      externalUrl: "https://github.com/example",
    });
    expect(linkPin.externalHref).toBe("https://github.com/example");

    const badLink = resolvePinLinks({
      id: "l2",
      kind: "link",
      title: "Bad",
      body: "javascript:alert(1)",
      x: 0,
      y: 0,
      externalUrl: "javascript:alert(1)",
    });
    expect(badLink.externalHref).toBeUndefined();
  });

  it("dropdownScrollAndZOrder shows explicit pin count and scrollable CSS rules", () => {
    saveCaseBoards([makeSampleBoard()]);
    const html = renderToStaticMarkup(React.createElement(CaseBoardView, { lang: "en", caseId: "board-alpha" }));
    expect(html).toContain("Black Holes &amp; Cosmic Collapses · 2 pins");
    expect(html).toContain('href="https://quran.com/81/15"');
    expect(html).toContain('href="#/books/bukhari/1"');
    expect(html).toContain('href="https://sunnah.com/bukhari:1"');

    const css = readFileSync(resolve(ROOT, "src/styles/components.css"), "utf8");
    expect(css).toContain(".cb-board-switcher__menu");
    expect(css).toContain("overscroll-behavior: contain");
    expect(css).toContain("touch-action: pan-y");
  });

  it("contextualDeleteWithoutUndo, FAB, and no Evidence Drawer wall are wired in CaseBoardView", () => {
    saveCaseBoards([makeSampleBoard()]);
    const html = renderToStaticMarkup(React.createElement(CaseBoardView, { lang: "en", caseId: "board-alpha" }));
    expect(html).not.toContain("Evidence Drawer");
    expect(html).toContain("cb-fab");
    expect(html).toContain("Actions for Surah At-Takwir 81:15-16");

    const cb = readFileSync(resolve(ROOT, "src/components/CaseBoardView.tsx"), "utf8");
    expect(cb).toContain("Delete Pin");
    expect(cb).toContain("Duplicate");
    expect(cb).toContain("Bring to Front");
    expect(cb).toContain("ActionToast");
  });

  it("wireLabelVisibilityAndElevation hides empty wire labels and uses 5-layer z-order", () => {
    saveCaseBoards([makeSampleBoard()]);
    const html = renderToStaticMarkup(React.createElement(CaseBoardView, { lang: "en", caseId: "board-alpha" }));
    expect(html).toContain("Thematic Link");
    expect(html).not.toContain("[User]");
    expect(html).not.toContain("is-overlay");
  });

  it("frameTitleNotOccluded renders frame title and pointer-events: none frame body", () => {
    saveCaseBoards([makeSampleBoard()]);
    const html = renderToStaticMarkup(React.createElement(CaseBoardView, { lang: "en", caseId: "board-alpha" }));
    expect(html).toContain("81:15-16 Verses");
    const css = readFileSync(resolve(ROOT, "src/styles/components.css"), "utf8");
    expect(css).toContain(".cb-frame {\n  z-index: 1;\n  pointer-events: none;");
  });

  it("keyboardNavigation supports Arrow keys, Delete/Backspace, and Escape", () => {
    const cb = readFileSync(resolve(ROOT, "src/components/CaseBoardView.tsx"), "utf8");
    expect(cb).toContain('e.key === "Escape"');
    expect(cb).toContain('e.key === "Delete" || e.key === "Backspace"');
    expect(cb).toContain('["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]');
  });

  it("BoardPickerPopover renders Last Used, explicit counts, and New Board form", () => {
    const b1 = makeSampleBoard({ id: "b1", title: "Board One" });
    const b2 = makeSampleBoard({ id: "b2", title: "Board Two", pins: [], wires: [] });
    const html = renderToStaticMarkup(
      React.createElement(BoardPickerPopover, {
        boards: [b1, b2],
        lastUsedBoardId: "b1",
        onSelectBoard: () => {},
        onCreateBoard: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain("Pin to Last Used:");
    expect(html).toContain("Board One");
    expect(html).toContain("Board Two");
    expect(html).toContain("0 pins, 0 wires");
    expect(html).toContain("+ Create &amp; Pin");
  });
});
