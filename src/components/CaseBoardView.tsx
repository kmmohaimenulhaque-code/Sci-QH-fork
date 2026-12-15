import React, { useEffect, useMemo, useRef, useState } from "react";
import type { LangCode } from "../lib/i18n";
import { tV08 } from "../lib/i18n-v08";
import {
  addPinsWithDedupe,
  buildBoardSpatialGrid,
  computePinPerimeterAnchor,
  exportCaseMarkdown,
  exportCaseZip,
  exportToObsidianCanvas,
  importAndVerifyCaseZip,
  importFromObsidianCanvas,
  loadCaseBoards,
  LOD_COLLAPSE_ZOOM,
  needsWireHalo,
  normalizeHex,
  pushBoardUndoSnapshot,
  redoBoard,
  safeMergeCaseBoards,
  sanitizePinExternalUrl,
  saveCaseBoards,
  shouldUseStraightWireFastPath,
  sniffAllowedMediaMime,
  suggestLocalWireConnections,
  undoBoard,
  validateAttachmentBudget,
  ZOOM_MAX,
  ZOOM_MIN,
  type BoardDeltaStack,
  type CaseBoard,
  type CasePin,
  type CaseString,
  type WireProvenance,
} from "../lib/case-board";
import { STARTER_TEMPLATES } from "../lib/case-templates";
import { boardToAtlasGraph, MAX_ACTIVE_ATLAS_NODES, probeGpuFullRenderCapability } from "../lib/neural-40k";
import { loadPersistedSettings, updatePersistedSettings } from "../lib/persistence";
import { navigate } from "../lib/router";

interface Props {
  lang: LangCode;
  caseId?: string;
  initialView?: "board" | "map" | "list";
  focusPinId?: string;
}

export function CaseBoardView({ lang, caseId, initialView = "board" }: Props) {
  const settings = useMemo(() => loadPersistedSettings(), []);
  const starterDefaults = useMemo(() => STARTER_TEMPLATES.map((tpl) => tpl.build()), []);
  const [boards, setBoards] = useState<CaseBoard[]>(() => loadCaseBoards(starterDefaults));
  const [viewMode, setViewMode] = useState<"board" | "map" | "list">(initialView);
  const [fullscreen, setFullscreen] = useState(false);
  const [undoStack, setUndoStack] = useState<BoardDeltaStack>({ past: [], future: [] });
  const [searchBoard, setSearchBoard] = useState("");
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const [wireColorFilter, setWireColorFilter] = useState<string | null>(null);
  const [showMinimap, setShowMinimap] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [includeGroundedInMap, setIncludeGroundedInMap] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>("");

  // Quick Pin / Evidence state
  const [quickTitle, setQuickTitle] = useState("");
  const [quickBody, setQuickBody] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [uploadAlt, setUploadAlt] = useState("");

  // Wire builder state
  const [wireFrom, setWireFrom] = useState("");
  const [wireTo, setWireTo] = useState("");
  const [wireHex, setWireHex] = useState(settings.lastWireStyle.color);
  const [wireAlpha, setWireAlpha] = useState(settings.lastWireStyle.alpha);
  const [wireThick, setWireThick] = useState(settings.lastWireStyle.thickness);
  const [wireCurve, setWireCurve] = useState<"curved" | "straight">(settings.lastWireStyle.curve);
  const [wireArrow, setWireArrow] = useState(settings.lastWireStyle.arrow);
  const [wireProv, setWireProv] = useState<WireProvenance>("personal");
  const [wireLabel, setWireLabel] = useState("");
  const [aiOptIn, setAiOptIn] = useState(settings.aiSuggestionsOptIn);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const activeBoard = useMemo(
    () => boards.find((b) => b.id === caseId) ?? boards[0] ?? starterDefaults[0],
    [boards, caseId, starterDefaults],
  );

  useEffect(() => {
    saveCaseBoards(boards);
  }, [boards]);

  useEffect(() => {
    if (activeBoard?.id) {
      updatePersistedSettings({ activeCaseBoardId: activeBoard.id });
    }
  }, [activeBoard?.id]);

  const commitBoardUpdate = (updater: (cur: CaseBoard) => CaseBoard) => {
    setUndoStack((prev) => pushBoardUndoSnapshot(prev, activeBoard));
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? updater(b) : b)));
  };

  const handleZoom = (delta: number) => {
    commitBoardUpdate((b) => ({
      ...b,
      camera: {
        ...b.camera,
        zoom: Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number((b.camera.zoom + delta).toFixed(2)))),
      },
    }));
  };

  const handleFitAll = () => {
    commitBoardUpdate((b) => ({ ...b, camera: { x: 0, y: 0, zoom: 0.75 } }));
  };

  type DragSession =
    | { kind: "pin"; pinId: string; startClientX: number; startClientY: number; origX: number; origY: number; moved: boolean; snapshot: CaseBoard }
    | { kind: "resize"; pinId: string; startClientX: number; startClientY: number; origW: number; origH: number; moved: boolean; snapshot: CaseBoard }
    | { kind: "pan"; startClientX: number; startClientY: number; origCamX: number; origCamY: number; moved: boolean; snapshot: CaseBoard }
    | { kind: "wire-port"; fromPinId: string; startX: number; startY: number; curX: number; curY: number }
    | { kind: "midpoint"; wireId: string; startClientX: number; startClientY: number; origOx: number; origOy: number; moved: boolean; snapshot: CaseBoard };

  const dragRef = useRef<DragSession | null>(null);
  const [draftWire, setDraftWire] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [hoveredWireId, setHoveredWireId] = useState<string | null>(null);

  const clientToWorld = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = canvasWrapRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    const z = activeBoard.camera.zoom || 1;
    return {
      x: (clientX - rect.left - 12 - activeBoard.camera.x) / z,
      y: (clientY - rect.top - 12 - activeBoard.camera.y) / z,
    };
  };

  const canvasWrapRef = useRef<HTMLDivElement | null>(null);

  const mutateBoardLive = (updater: (cur: CaseBoard) => CaseBoard) => {
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? updater(b) : b)));
  };

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const z = activeBoard.camera.zoom || 1;
    if (d.kind === "pin") {
      const dx = (e.clientX - d.startClientX) / z;
      const dy = (e.clientY - d.startClientY) / z;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
      mutateBoardLive((b) => ({
        ...b,
        pins: b.pins.map((pin) =>
          pin.id === d.pinId ? { ...pin, x: Math.round(d.origX + dx), y: Math.round(d.origY + dy) } : pin,
        ),
      }));
    } else if (d.kind === "resize") {
      const dx = (e.clientX - d.startClientX) / z;
      const dy = (e.clientY - d.startClientY) / z;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
      mutateBoardLive((b) => ({
        ...b,
        pins: b.pins.map((pin) =>
          pin.id === d.pinId
            ? { ...pin, width: Math.max(160, Math.round(d.origW + dx)), height: Math.max(80, Math.round(d.origH + dy)) }
            : pin,
        ),
      }));
    } else if (d.kind === "pan") {
      const dx = e.clientX - d.startClientX;
      const dy = e.clientY - d.startClientY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
      mutateBoardLive((b) => ({
        ...b,
        camera: { ...b.camera, x: Math.round(d.origCamX + dx), y: Math.round(d.origCamY + dy) },
      }));
    } else if (d.kind === "wire-port") {
      const wpt = clientToWorld(e.clientX, e.clientY);
      d.curX = wpt.x;
      d.curY = wpt.y;
      setDraftWire({ x1: d.startX, y1: d.startY, x2: wpt.x, y2: wpt.y });
    } else if (d.kind === "midpoint") {
      const dx = (e.clientX - d.startClientX) / z;
      const dy = (e.clientY - d.startClientY) / z;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
      mutateBoardLive((b) => ({
        ...b,
        wires: b.wires.map((w) =>
          w.id === d.wireId
            ? { ...w, controlOffset: { x: Math.round(d.origOx + dx), y: Math.round(d.origOy + dy) } }
            : w,
        ),
      }));
    }
  };

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
    if (d.kind === "wire-port") {
      setDraftWire(null);
      const wpt = clientToWorld(e.clientX, e.clientY);
      const hit = activeBoard.pins.find((pin) => {
        if (pin.id === d.fromPinId) return false;
        const pw = pin.width ?? 220;
        const ph = pin.height ?? 116;
        return wpt.x >= pin.x - 12 && wpt.x <= pin.x + pw + 12 && wpt.y >= pin.y - 12 && wpt.y <= pin.y + ph + 12;
      });
      if (hit) {
        const safeHex = normalizeHex(wireHex) ?? "#d4af37";
        commitBoardUpdate((b) => ({
          ...b,
          wires: [
            ...b.wires,
            {
              id: `w-${Date.now()}`,
              fromPinId: d.fromPinId,
              toPinId: hit.id,
              provenance: wireProv,
              color: safeHex,
              alpha: wireAlpha,
              thickness: wireThick,
              curve: wireCurve,
              arrow: wireArrow,
              label: wireLabel.trim() || undefined,
            },
          ],
          updatedAt: new Date().toISOString(),
        }));
        setStatusMsg("Wire connected.");
      }
      return;
    }
    if (d.moved) {
      setUndoStack((prev) => pushBoardUndoSnapshot(prev, d.snapshot));
    }
  };

  const toggleFullscreen = async () => {
    if (!fullscreen) {
      try {
        if (shellRef.current?.requestFullscreen) {
          await shellRef.current.requestFullscreen();
        }
      } catch {
        /* iOS Safari fallback: CSS .is-fullscreen handles simulated viewport fullscreen */
      }
      setFullscreen(true);
    } else {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
      } catch {
        /* ignore */
      }
      setFullscreen(false);
    }
  };

  const handleQuickPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTitle.trim()) return;
    commitBoardUpdate((b) => {
      const res = addPinsWithDedupe(b, [
        {
          kind: "personal-note",
          title: quickTitle.trim(),
          body: quickBody.trim() || "Study note",
          altText: uploadAlt.trim() || undefined,
        },
      ]);
      return res.board;
    });
    setQuickTitle("");
    setQuickBody("");
    setStatusMsg("Pinned to board.");
  };

  const handleAddLink = () => {
    const check = sanitizePinExternalUrl(linkUrl);
    if (!check.ok) {
      setStatusMsg(check.reason);
      return;
    }
    commitBoardUpdate((b) => {
      const res = addPinsWithDedupe(b, [
        {
          kind: "link",
          title: new URL(check.url).hostname,
          subtitle: check.trusted ? "Trusted scholarly domain" : "External link (verify source)",
          body: check.url,
          externalUrl: check.url,
        },
      ]);
      return res.board;
    });
    setLinkUrl("");
    setStatusMsg(check.trusted ? "Trusted link pinned." : "External link pinned (no auto-preview).");
  };

  const handleFileUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    const mime = sniffAllowedMediaMime(buf);
    if (!mime) {
      setStatusMsg("Rejected: only verified JPEG, PNG, WebP, or PDF allowed (SVG/HTML blocked).");
      return;
    }
    const kind = mime === "application/pdf" ? "pdf" : "image";
    const budget = validateAttachmentBudget(activeBoard, kind, buf.byteLength);
    if (!budget.ok) {
      setStatusMsg(budget.reason);
      return;
    }
    let bin = "";
    for (let i = 0; i < buf.length; i += 8192) {
      bin += String.fromCharCode(...buf.subarray(i, i + 8192));
    }
    const dataUrl = `data:${mime};base64,${btoa(bin)}`;
    commitBoardUpdate((b) => {
      const res = addPinsWithDedupe(b, [
        {
          kind,
          title: file.name,
          body: kind === "pdf" ? `PDF (${(buf.byteLength / 1024).toFixed(0)} KB)` : `Image (${(buf.byteLength / 1024).toFixed(0)} KB)`,
          altText: uploadAlt.trim() || file.name,
          attachment: {
            id: `att-${Date.now()}`,
            kind,
            name: file.name,
            mime,
            byteSize: buf.byteLength,
            dataUrl,
            altText: uploadAlt.trim() || file.name,
          },
        },
      ]);
      return res.board;
    });
    setUploadAlt("");
    setStatusMsg(`${kind.toUpperCase()} pinned safely.`);
  };

  const handleAddWire = () => {
    if (!wireFrom || !wireTo || wireFrom === wireTo) return;
    const safeHex = normalizeHex(wireHex) ?? "#d4af37";
    updatePersistedSettings({
      lastWireStyle: { color: safeHex, alpha: wireAlpha, thickness: wireThick, curve: wireCurve, arrow: wireArrow },
    });
    commitBoardUpdate((b) => ({
      ...b,
      wires: [
        ...b.wires,
        {
          id: `w-${Date.now()}`,
          fromPinId: wireFrom,
          toPinId: wireTo,
          provenance: wireProv,
          color: safeHex,
          alpha: wireAlpha,
          thickness: wireThick,
          curve: wireCurve,
          arrow: wireArrow,
          label: wireLabel.trim() || undefined,
        },
      ],
      updatedAt: new Date().toISOString(),
    }));
    setWireLabel("");
    setStatusMsg("Wire connected.");
  };

  const handleImportFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    if (file.name.endsWith(".zip") || file.name.endsWith(".qcase.zip")) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = importAndVerifyCaseZip(buf);
      if (!parsed.ok) {
        setStatusMsg(parsed.error);
        return;
      }
      commitBoardUpdate((b) => safeMergeCaseBoards(b, parsed.board));
      setStatusMsg("Safely merged .qcase.zip into active board.");
    } else if (file.name.endsWith(".canvas")) {
      const txt = await file.text();
      const imported = importFromObsidianCanvas(JSON.parse(txt), file.name);
      setBoards((prev) => [...prev, imported]);
      navigate(`#/case/${encodeURIComponent(imported.id)}`);
      setStatusMsg("Imported Obsidian .canvas as Personal Notes.");
    } else {
      const txt = await file.text();
      const imported = JSON.parse(txt) as CaseBoard;
      commitBoardUpdate((b) => safeMergeCaseBoards(b, imported));
      setStatusMsg("Merged .qcase.json safely.");
    }
  };

  const visiblePinIds = useMemo(() => {
    const grid = buildBoardSpatialGrid(activeBoard);
    return grid.query(-activeBoard.camera.x - 1000, -activeBoard.camera.y - 1000, 3200, 2400);
  }, [activeBoard]);

  const filteredPins = useMemo(() => {
    const q = searchBoard.trim().toLowerCase();
    return activeBoard.pins.filter((p) => {
      if (!visiblePinIds.has(p.id)) return false;
      if (!q) return true;
      return `${p.title} ${p.subtitle || ""} ${p.body}`.toLowerCase().includes(q);
    });
  }, [activeBoard.pins, visiblePinIds, searchBoard]);

  const filteredWires = useMemo(() => {
    return activeBoard.wires.filter((w) => (!wireColorFilter ? true : w.color === wireColorFilter));
  }, [activeBoard.wires, wireColorFilter]);

  const wireSwatches = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of activeBoard.wires) counts.set(w.color, (counts.get(w.color) ?? 0) + 1);
    return [...counts.entries()];
  }, [activeBoard.wires]);

  const aiSuggestions = useMemo(
    () => suggestLocalWireConnections(activeBoard, aiOptIn),
    [activeBoard, aiOptIn],
  );

  const mapData = useMemo(
    () => boardToAtlasGraph(activeBoard, includeGroundedInMap),
    [activeBoard, includeGroundedInMap],
  );

  const gpuProbe = useMemo(() => probeGpuFullRenderCapability(), []);
  const lodCollapsed = activeBoard.camera.zoom < LOD_COLLAPSE_ZOOM;
  const straightFastPath = shouldUseStraightWireFastPath(filteredWires.length, activeBoard.camera.zoom);
  const contrastWarning = needsWireHalo(wireHex, "#111827");

  return (
    <div ref={shellRef} className={`cb-shell${fullscreen ? " is-fullscreen" : ""}`}>
      <header className="cb-toolbar">
        <div className="cb-toolbar__primary">
          <strong className="cb-toolbar__title">{tV08(lang, "caseBoardTitle")}: {activeBoard.title}</strong>
          <select
            className="cb-select"
            aria-label="Select Case Board"
            value={activeBoard.id}
            onChange={(e) => navigate(`#/case/${encodeURIComponent(e.target.value)}`)}
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>{b.title} ({b.pins.length})</option>
            ))}
          </select>
        </div>

        <div className="cb-toolbar__controls">
          <div className="cb-view-toggle" role="group" aria-label="View Mode">
            <button type="button" className="cb-btn" onClick={() => setViewMode("board")} aria-pressed={viewMode === "board"}>
              {tV08(lang, "viewBoard")}
            </button>
            <button type="button" className="cb-btn" onClick={() => setViewMode("map")} aria-pressed={viewMode === "map"}>
              {tV08(lang, "viewMap")}
            </button>
            <button type="button" className="cb-btn" onClick={() => setViewMode("list")} aria-pressed={viewMode === "list"}>
              {tV08(lang, "viewList")}
            </button>
          </div>

          <button
            type="button"
            className="cb-btn cb-overflow-trigger"
            aria-expanded={overflowMenuOpen}
            aria-label="Board tools menu"
            onClick={() => setOverflowMenuOpen((o) => !o)}
          >
            ⋮
          </button>
        </div>

        <div className={`cb-toolbar__overflow${overflowMenuOpen ? " is-open" : ""}`}>
          <input
            type="search"
            className="cb-search"
            aria-label="Search on board"
            placeholder="Search board..."
            value={searchBoard}
            onChange={(e) => setSearchBoard(e.target.value)}
          />
          <button type="button" className="cb-btn" onClick={() => {
            const res = undoBoard(undoStack, activeBoard);
            if (res) { setUndoStack(res.stack); setBoards((p) => p.map((b) => b.id === activeBoard.id ? res.board : b)); }
          }} disabled={undoStack.past.length === 0}>Undo</button>
          <button type="button" className="cb-btn" onClick={() => {
            const res = redoBoard(undoStack, activeBoard);
            if (res) { setUndoStack(res.stack); setBoards((p) => p.map((b) => b.id === activeBoard.id ? res.board : b)); }
          }} disabled={undoStack.future.length === 0}>Redo</button>
        </div>
      </header>

      {activeBoard.honestyBanner && (
        <div role="note" className="cb-honesty-banner">
          <strong>{tV08(lang, "modernReflection")}:</strong> {activeBoard.honestyBanner}
        </div>
      )}

      <div className="filter-chips">
        <span>{tV08(lang, "wireColor")}:</span>
        <button type="button" className="cb-chip" onClick={() => setWireColorFilter(null)} aria-pressed={wireColorFilter === null}>
          All ({activeBoard.wires.length})
        </button>
        {wireSwatches.map(([hex, cnt]) => (
          <button key={hex} type="button" className="cb-chip" onClick={() => setWireColorFilter(hex === wireColorFilter ? null : hex)} aria-pressed={wireColorFilter === hex}>
            <span className="cb-swatch" style={{ background: hex }} />
            {hex} ({cnt})
          </button>
        ))}
      </div>

      {statusMsg && <p role="status" className="cb-status-msg">{statusMsg}</p>}

      {viewMode === "board" && (
        <div
          ref={canvasWrapRef}
          className="cb-canvas-wrap"
          aria-label="Case Board 2D Pinboard"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest(".cb-pin, .cb-wire-midpoint, .cb-minimap")) return;
            try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
            dragRef.current = {
              kind: "pan",
              startClientX: e.clientX,
              startClientY: e.clientY,
              origCamX: activeBoard.camera.x,
              origCamY: activeBoard.camera.y,
              moved: false,
              snapshot: activeBoard,
            };
          }}
          onPointerMove={onCanvasPointerMove}
          onPointerUp={onCanvasPointerUp}
          onPointerCancel={onCanvasPointerUp}
        >
          <div
            className="cb-world"
            style={{
              transform: `translate3d(${activeBoard.camera.x}px, ${activeBoard.camera.y}px, 0) scale(${activeBoard.camera.zoom})`,
            }}
          >
            {activeBoard.frames.map((f) => (
              <div
                key={f.id}
                className="cb-frame"
                style={{
                  left: f.x,
                  top: f.y,
                  width: f.width,
                  height: f.height,
                  borderColor: f.color,
                }}
              >
                <small className="cb-frame-title">
                  <span className="cb-swatch" style={{ background: f.color }} />
                  {f.title}
                </small>
              </div>
            ))}

            {filteredPins.map((pin: CasePin) => {
              const pw = pin.width ?? 220;
              const ph = pin.height ?? 116;
              return (
                <article
                  key={pin.id}
                  className={`cb-pin${pin.grade === "Da'if" ? " is-daif" : ""}${pin.kind === "classical-anchor" ? " is-anchor" : ""}${selectedPinId === pin.id ? " is-selected" : ""}`}
                  style={{ left: pin.x, top: pin.y, width: pw, minHeight: ph }}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest("button, a, input, select, .cb-pin__port, .cb-pin__resize")) return;
                    e.stopPropagation();
                    setSelectedPinId(pin.id);
                    try { canvasWrapRef.current?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                    dragRef.current = {
                      kind: "pin",
                      pinId: pin.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: pin.x,
                      origY: pin.y,
                      moved: false,
                      snapshot: activeBoard,
                    };
                  }}
                  onClick={() => setSelectedPinId(pin.id)}
                >
                  <header className="cb-pin__head">
                    <strong dir="auto">{pin.title}</strong>
                    {pin.grade === "Da'if" && (
                      <span className="cb-daif-badge">
                        ! {tV08(lang, "gradeDaifStudy")}
                      </span>
                    )}
                  </header>
                  {!lodCollapsed && (
                    <>
                      {pin.subtitle && <small dir="auto" className="cb-pin__sub">{pin.subtitle}</small>}
                      {pin.kind === "image" && pin.attachment?.dataUrl && (
                        <img
                          className="cb-pin__img"
                          src={pin.attachment.dataUrl}
                          alt={pin.altText || pin.title}
                        />
                      )}
                      <p dir="auto" className="cb-pin__body">{pin.body}</p>
                      {pin.isUnverifiedOffline && <small className="cb-offline-note">Offline preview · Tap to verify</small>}
                    </>
                  )}
                  {(["top", "right", "bottom", "left"] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      className={`cb-pin__port is-${side}`}
                      aria-label={`Drag wire from ${pin.title} (${side})`}
                      title="Drag to connect wire"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        try { canvasWrapRef.current?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                        const sx = side === "left" ? pin.x : side === "right" ? pin.x + pw : pin.x + pw / 2;
                        const sy = side === "top" ? pin.y : side === "bottom" ? pin.y + ph : pin.y + ph / 2;
                        dragRef.current = { kind: "wire-port", fromPinId: pin.id, startX: sx, startY: sy, curX: sx, curY: sy };
                        setDraftWire({ x1: sx, y1: sy, x2: sx, y2: sy });
                      }}
                    />
                  ))}
                  <div
                    role="separator"
                    aria-label={`Resize ${pin.title}`}
                    title="Drag to resize pin"
                    className="cb-pin__resize"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try { canvasWrapRef.current?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                      dragRef.current = {
                        kind: "resize",
                        pinId: pin.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origW: pw,
                        origH: ph,
                        moved: false,
                        snapshot: activeBoard,
                      };
                    }}
                  />
                </article>
              );
            })}

            <svg
              width={2400}
              height={1600}
              className={`cb-wires-svg${hoveredWireId || selectedWireId || draftWire ? " is-elevated" : ""}`}
              aria-hidden="true"
            >
              {filteredWires.map((w) => {
                const a = activeBoard.pins.find((p) => p.id === w.fromPinId);
                const b = activeBoard.pins.find((p) => p.id === w.toPinId);
                if (!a || !b) return null;
                const { x1, y1, x2, y2 } = computePinPerimeterAnchor(a, b);
                const ox = w.controlOffset?.x ?? 0;
                const oy = w.controlOffset?.y ?? -36;
                const cx = (x1 + x2) / 2 + ox;
                const cy = (y1 + y2) / 2 + oy;
                const useStraight = straightFastPath || w.curve === "straight";
                const d = useStraight ? `M ${x1} ${y1} L ${x2} ${y2}` : `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
                return (
                  <g
                    key={w.id}
                    opacity={w.alpha}
                    onPointerEnter={() => setHoveredWireId(w.id)}
                    onPointerLeave={() => setHoveredWireId(null)}
                    onClick={() => setSelectedWireId(w.id)}
                    style={{ pointerEvents: "auto", cursor: "pointer" }}
                  >
                    {needsWireHalo(w.color, "#111827") && (
                      <path d={d} stroke="rgba(255,255,255,0.65)" strokeWidth={w.thickness + 3} fill="none" />
                    )}
                    {w.provenance === "fact" ? (
                      <>
                        <path d={d} stroke={w.color} strokeWidth={w.thickness + 3} fill="none" />
                        <path d={d} stroke="var(--bg-obsidian)" strokeWidth={Math.max(1, w.thickness - 0.5)} fill="none" />
                      </>
                    ) : (
                      <path
                        d={d}
                        stroke={w.color}
                        strokeWidth={w.thickness}
                        strokeDasharray={w.provenance === "suggested" ? "8 5" : undefined}
                        fill="none"
                      />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={7}
                      fill={w.color}
                      stroke="var(--bg-obsidian)"
                      strokeWidth={2}
                      className="cb-wire-midpoint"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedWireId(w.id);
                        try { canvasWrapRef.current?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                        dragRef.current = {
                          kind: "midpoint",
                          wireId: w.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origOx: ox,
                          origOy: oy,
                          moved: false,
                          snapshot: activeBoard,
                        };
                      }}
                    />
                    {activeBoard.camera.zoom >= LOD_COLLAPSE_ZOOM && (
                      <text x={cx} y={cy - 12} fontSize={11} className="cb-wire-label" textAnchor="middle">
                        {w.provenance === "personal" ? `[${tV08(lang, "userWireBadge")}] ` : ""}
                        {w.label || ""}
                      </text>
                    )}
                  </g>
                );
              })}
              {draftWire && (
                <line
                  x1={draftWire.x1}
                  y1={draftWire.y1}
                  x2={draftWire.x2}
                  y2={draftWire.y2}
                  stroke={normalizeHex(wireHex) ?? "#d4af37"}
                  strokeWidth={2.5}
                  strokeDasharray="6 4"
                />
              )}
            </svg>
          </div>

          {showMinimap && (
            <aside aria-label="Board Minimap" className="cb-minimap">
              <small>Minimap · {activeBoard.pins.length} pins · {(activeBoard.camera.zoom * 100).toFixed(0)}%</small>
            </aside>
          )}
        </div>
      )}

      {viewMode === "map" && (
        <section aria-label="Board-to-Map View" className="cb-map-panel">
          <div className="cb-map-panel__head">
            <strong>{tV08(lang, "boardToMap")}</strong>
            <label>
              <input type="checkbox" checked={includeGroundedInMap} onChange={(e) => setIncludeGroundedInMap(e.target.checked)} />{" "}
              + Show Grounded Corpus Links (Unmodified)
            </label>
            <small>Nodes: {mapData.nodes.length}/{MAX_ACTIVE_ATLAS_NODES} · Edges: {mapData.edges.length} · GPU: {gpuProbe.capable ? "Ready" : gpuProbe.reason}</small>
          </div>
          <ul>
            {mapData.edges.map((e) => (
              <li key={e.id}>
                <code>{e.kind}</code> ({e.isUserOverlay ? tV08(lang, "userWireBadge") : "Corpus"}) — {e.from} → {e.to} {e.label ? `(${e.label})` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      {viewMode === "list" && (
        <section aria-label="Accessible Board List">
          <h3>Pins ({filteredPins.length})</h3>
          <ul>
            {filteredPins.map((p) => (
              <li key={p.id}>
                <strong>{p.title}</strong> {p.grade ? `[${p.grade}]` : ""} — {p.body}
              </li>
            ))}
          </ul>
          <h3>Wires ({filteredWires.length})</h3>
          <ul>
            {filteredWires.map((w) => (
              <li key={w.id}>
                {w.provenance} ({w.color}) {w.fromPinId} → {w.toPinId} {w.label || ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 44px Thumb-Zone Bottom Controls */}
      <div className="cb-bottom-bar">
        <button type="button" onClick={() => handleZoom(-0.15)}>Zoom −</button>
        <span>{Math.round(activeBoard.camera.zoom * 100)}%</span>
        <button type="button" onClick={() => handleZoom(0.15)}>Zoom +</button>
        <button type="button" onClick={handleFitAll}>{tV08(lang, "fitAll")}</button>
        <button type="button" onClick={() => setShowMinimap((m) => !m)}>Minimap</button>
        <button type="button" onClick={toggleFullscreen}>
          {fullscreen ? tV08(lang, "exitFullscreen") : tV08(lang, "fullscreen")}
        </button>
      </div>

      {/* Quick Pin, Wire Styling, Uploads, Import/Export & AI Opt-in Drawer */}
      <details>
        <summary>{tV08(lang, "evidenceDrawer")} &amp; Tools</summary>
        <form onSubmit={handleQuickPin} style={{ display: "grid", gap: 6, marginTop: 8 }}>
          <input placeholder="Quick Pin title..." value={quickTitle} onChange={(e) => setQuickTitle(e.target.value)} />
          <textarea placeholder="Study note..." value={quickBody} onChange={(e) => setQuickBody(e.target.value)} />
          <button type="submit">{tV08(lang, "quickPin")}</button>
        </form>

        <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
          <strong>Wire Customiser (Any #RRGGBB)</strong>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <select value={wireFrom} onChange={(e) => setWireFrom(e.target.value)}>
              <option value="">From pin...</option>
              {activeBoard.pins.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <select value={wireTo} onChange={(e) => setWireTo(e.target.value)}>
              <option value="">To pin...</option>
              {activeBoard.pins.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <input type="color" aria-label={tV08(lang, "wireColor")} value={normalizeHex(wireHex) ?? "#d4af37"} onChange={(e) => setWireHex(e.target.value)} />
            <input type="text" aria-label="Hex colour" value={wireHex} onChange={(e) => setWireHex(e.target.value)} style={{ width: 90 }} />
            <select value={wireProv} onChange={(e) => setWireProv(e.target.value as WireProvenance)}>
              <option value="personal">{tV08(lang, "provPersonal")}</option>
              <option value="suggested">{tV08(lang, "provSuggested")}</option>
              <option value="fact">{tV08(lang, "provFact")}</option>
            </select>
            <input placeholder="Wire label..." value={wireLabel} onChange={(e) => setWireLabel(e.target.value)} />
            <button type="button" onClick={handleAddWire}>Connect Wire</button>
          </div>
          {contrastWarning && <small style={{ color: "#fbbf24" }}>{tV08(lang, "contrastWarn")}</small>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <label>Alpha <input type="range" min={0.2} max={1} step={0.1} value={wireAlpha} onChange={(e) => setWireAlpha(Number(e.target.value))} /></label>
            <label>Thickness <input type="range" min={1} max={6} step={0.5} value={wireThick} onChange={(e) => setWireThick(Number(e.target.value))} /></label>
            <select value={wireCurve} onChange={(e) => setWireCurve(e.target.value as "curved" | "straight")}>
              <option value="curved">Curved</option>
              <option value="straight">Straight</option>
            </select>
            <label><input type="checkbox" checked={wireArrow} onChange={(e) => setWireArrow(e.target.checked)} /> Arrow</label>
          </div>
        </div>

        <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
          <strong>Local Uploads &amp; External Links</strong>
          <input placeholder="Alt text for image/PDF..." value={uploadAlt} onChange={(e) => setUploadAlt(e.target.value)} />
          <input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={handleFileUpload} />
          <div style={{ display: "flex", gap: 6 }}>
            <input placeholder="https://quran.com/..." value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
            <button type="button" onClick={handleAddLink}>Pin Link</button>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          <label>
            <input
              type="checkbox"
              checked={aiOptIn}
              onChange={(e) => {
                setAiOptIn(e.target.checked);
                updatePersistedSettings({ aiSuggestionsOptIn: e.target.checked });
              }}
            />{" "}
            {tV08(lang, "aiOptInLabel")}
          </label>
          {aiSuggestions.length > 0 && (
            <small>Local keyword matches: {aiSuggestions.map((s) => `${s.sharedKeyword}`).join(", ")}</small>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          <button type="button" onClick={() => {
            const bytes = exportCaseZip(activeBoard);
            setStatusMsg(`Prepared .qcase.zip (${bytes.byteLength} bytes).`);
          }}>Export .qcase.zip</button>
          <button type="button" onClick={() => {
            const canvas = exportToObsidianCanvas(activeBoard);
            setStatusMsg(`Prepared .canvas v1.0 (${canvas.nodes.length} nodes).`);
          }}>Export .canvas</button>
          <button type="button" onClick={() => {
            const md = exportCaseMarkdown(activeBoard);
            setStatusMsg(`Prepared Markdown (${md.length} chars).`);
          }}>Export .md</button>
          <button type="button" onClick={() => window.print?.()}>Print</button>
          <label>
            Import (.qcase.zip / .canvas / .json): <input type="file" accept=".zip,.json,.canvas" onChange={handleImportFile} />
          </label>
        </div>
      </details>

      {selectedPinId && (
        <small>Selected Pin: {selectedPinId} {selectedWireId ? `· Wire: ${selectedWireId}` : ""}</small>
      )}
      <footer style={{ fontSize: 12, opacity: 0.8 }}>{tV08(lang, "notAFatwa")}</footer>
    </div>
  );
}
