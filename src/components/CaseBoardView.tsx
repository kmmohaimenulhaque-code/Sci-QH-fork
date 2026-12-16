import React, { useEffect, useMemo, useRef, useState } from "react";
import type { LangCode } from "../lib/i18n";
import { tV08 } from "../lib/i18n-v08";
import {
  DEFAULT_WIRE_COLOR,
  updateWireColor,
  renameWire,
  truncateWireLabel,
  addPinsWithDedupe,
  buildBoardSpatialGrid,
  computeParallelWireOffsets,
  computePinPortAnchor,
  deletePinAtomic,
  deleteWireAtomic,
  duplicatePin,
  exportCaseMarkdown,
  exportCaseZip,
  exportToObsidianCanvas,
  importAndVerifyCaseZip,
  importFromObsidianCanvas,
  loadCaseBoards,
  LOD_COLLAPSE_ZOOM,
  needsWireHalo,
  normalizeHex,
  peekRedoLabel,
  peekUndoLabel,
  pushBoardUndoSnapshot,
  redoBoard,
  resolvePinLinks,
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
  type CaseFrame,
  type CasePin,
  type CaseString,
  type PortSide,
  type WireProvenance,
} from "../lib/case-board";
import { STARTER_TEMPLATES } from "../lib/case-templates";
import { boardToAtlasGraph, MAX_ACTIVE_ATLAS_NODES, probeGpuFullRenderCapability } from "../lib/neural-40k";
import { loadPersistedSettings, updatePersistedSettings } from "../lib/persistence";
import { navigate } from "../lib/router";
import { ActionToast } from "./BoardPickerPopover";

interface Props {
  lang: LangCode;
  caseId?: string;
  initialView?: "board" | "map" | "list";
  focusPinId?: string;
}

type CreateKind = "note" | "frame" | "link" | "media";

export function CaseBoardView({ lang, caseId, initialView = "board" }: Props) {
  const settings = useMemo(() => loadPersistedSettings(), []);
  const starterDefaults = useMemo(() => STARTER_TEMPLATES.map((tpl) => tpl.build()), []);
  const [boards, setBoards] = useState<CaseBoard[]>(() => loadCaseBoards(starterDefaults));
  const [viewMode, setViewMode] = useState<"board" | "map" | "list">(initialView);
  const [fullscreen, setFullscreen] = useState(false);
  const [cssFullscreen, setCssFullscreen] = useState(false);
  const sheetBodyRef = useRef<HTMLDivElement | null>(null);
  const [undoStack, setUndoStack] = useState<BoardDeltaStack>({ past: [], future: [] });
  const [searchBoard, setSearchBoard] = useState("");
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const wireNameInputRef = useRef<HTMLInputElement | null>(null);
  const [wireEditSession, setWireEditSession] = useState<{
    wireId: string;
    origColor: string;
    origLabel?: string;
    hexInput: string;
    hexError: string | null;
    snapshot: CaseBoard;
    dirty: boolean;
  } | null>(null);
  const [showMinimap, setShowMinimap] = useState(false);
  const [gridSnap, setGridSnap] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [boardSwitcherOpen, setBoardSwitcherOpen] = useState(false);
  const [newBoardName, setNewBoardName] = useState("");
  const [includeGroundedInMap, setIncludeGroundedInMap] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Bottom-right FAB Sheet state
  const [fabOpen, setFabOpen] = useState(false);
  const [fabTab, setFabTab] = useState<"create" | "settings">("create");
  const [createKind, setCreateKind] = useState<CreateKind>("note");
  const [spawnPos, setSpawnPos] = useState<{ x: number; y: number } | null>(null);

  // Create form fields
  const [quickTitle, setQuickTitle] = useState("");
  const [quickBody, setQuickBody] = useState("");
  const [frameTitle, setFrameTitle] = useState("");
  const [frameColor, setFrameColor] = useState("#d4af37");
  const [linkUrl, setLinkUrl] = useState("");
  const [uploadAlt, setUploadAlt] = useState("");

  // Pin context menu & edit modal
  const [contextMenu, setContextMenu] = useState<{ pinId: string; x: number; y: number } | null>(null);
  const [editingPin, setEditingPin] = useState<{ id: string; title: string; subtitle: string; body: string } | null>(null);
  const [connectSourcePinId, setConnectSourcePinId] = useState<string | null>(null);

  // Wire defaults
  const [wireHex, setWireHex] = useState(settings.lastWireStyle.color);
  const [wireAlpha, setWireAlpha] = useState(settings.lastWireStyle.alpha);
  const [wireThick, setWireThick] = useState(settings.lastWireStyle.thickness);
  const [wireCurve, setWireCurve] = useState<"curved" | "straight">(settings.lastWireStyle.curve);
  const [wireArrow, setWireArrow] = useState(settings.lastWireStyle.arrow);
  const [wireProv, setWireProv] = useState<WireProvenance>("personal");
  const [aiOptIn, setAiOptIn] = useState(settings.aiSuggestionsOptIn);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === caseId) ?? boards[0] ?? starterDefaults[0],
    [boards, caseId, starterDefaults],
  );

  useEffect(() => {
    const res = saveCaseBoards(boards);
    if (!res.ok) setStatusMsg(res.error);
  }, [boards]);

  useEffect(() => {
    if (activeBoard?.id) {
      updatePersistedSettings({ activeCaseBoardId: activeBoard.id });
    }
  }, [activeBoard?.id]);

  // Structural edit: pushes labelled snapshot onto undo stack
  const commitBoardUpdate = (updater: (cur: CaseBoard) => CaseBoard, label = "Edit") => {
    setUndoStack((prev) => pushBoardUndoSnapshot(prev, activeBoard, label));
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? updater(b) : b)));
  };

  // Camera / live drag update: does NOT pollute undo stack
  const mutateBoardLive = (updater: (cur: CaseBoard) => CaseBoard) => {
    setBoards((prev) => prev.map((b) => (b.id === activeBoard.id ? updater(b) : b)));
  };

  const handleUndo = () => {
    const res = undoBoard(undoStack, activeBoard);
    if (!res) return;
    setUndoStack(res.stack);
    setBoards((p) => p.map((b) => (b.id === activeBoard.id ? res.board : b)));
    setStatusMsg(`Undid: ${res.label}`);
  };

  const handleRedo = () => {
    const res = redoBoard(undoStack, activeBoard);
    if (!res) return;
    setUndoStack(res.stack);
    setBoards((p) => p.map((b) => (b.id === activeBoard.id ? res.board : b)));
    setStatusMsg(`Redid: ${res.label}`);
  };

  const handleZoom = (delta: number) => {
    mutateBoardLive((b) => ({
      ...b,
      camera: {
        ...b.camera,
        zoom: Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number((b.camera.zoom + delta).toFixed(2)))),
      },
    }));
  };

  const handleFitAll = () => {
    mutateBoardLive((b) => ({ ...b, camera: { x: 0, y: 0, zoom: 0.75 } }));
  };

  type DragSession =
    | { kind: "pin"; pinId: string; startClientX: number; startClientY: number; origX: number; origY: number; moved: boolean; snapshot: CaseBoard }
    | { kind: "resize"; pinId: string; startClientX: number; startClientY: number; origW: number; origH: number; moved: boolean; snapshot: CaseBoard }
    | { kind: "frame"; frameId: string; startClientX: number; startClientY: number; origX: number; origY: number; moved: boolean; snapshot: CaseBoard }
    | { kind: "frame-resize"; frameId: string; startClientX: number; startClientY: number; origW: number; origH: number; moved: boolean; snapshot: CaseBoard }
    | { kind: "pan"; startClientX: number; startClientY: number; origCamX: number; origCamY: number }
    | { kind: "wire-port"; fromPinId: string; fromSide: PortSide; startX: number; startY: number; curX: number; curY: number }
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

  const snapCoord = (v: number) => (gridSnap ? Math.round(v / 20) * 20 : Math.round(v));

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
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
          pin.id === d.pinId ? { ...pin, x: snapCoord(d.origX + dx), y: snapCoord(d.origY + dy) } : pin,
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
    } else if (d.kind === "frame") {
      const dx = (e.clientX - d.startClientX) / z;
      const dy = (e.clientY - d.startClientY) / z;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
      mutateBoardLive((b) => ({
        ...b,
        frames: b.frames.map((f) =>
          f.id === d.frameId ? { ...f, x: snapCoord(d.origX + dx), y: snapCoord(d.origY + dy) } : f,
        ),
      }));
    } else if (d.kind === "frame-resize") {
      const dx = (e.clientX - d.startClientX) / z;
      const dy = (e.clientY - d.startClientY) / z;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
      mutateBoardLive((b) => ({
        ...b,
        frames: b.frames.map((f) =>
          f.id === d.frameId
            ? { ...f, width: Math.max(200, Math.round(d.origW + dx)), height: Math.max(140, Math.round(d.origH + dy)) }
            : f,
        ),
      }));
    } else if (d.kind === "pan") {
      const dx = e.clientX - d.startClientX;
      const dy = e.clientY - d.startClientY;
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

  const inferClosestSide = (pin: CasePin, wpt: { x: number; y: number }): PortSide => {
    const pw = pin.width ?? 220;
    const ph = pin.height ?? 116;
    const dists: Array<[PortSide, number]> = [
      ["top", Math.abs(wpt.y - pin.y)],
      ["bottom", Math.abs(wpt.y - (pin.y + ph))],
      ["left", Math.abs(wpt.x - pin.x)],
      ["right", Math.abs(wpt.x - (pin.x + pw))],
    ];
    dists.sort((a, b) => a[1] - b[1]);
    return dists[0][0];
  };

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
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
        return wpt.x >= pin.x - 16 && wpt.x <= pin.x + pw + 16 && wpt.y >= pin.y - 16 && wpt.y <= pin.y + ph + 16;
      });
      if (hit) {
        const toSide = inferClosestSide(hit, wpt);
        const safeHex = normalizeHex(wireHex) ?? "#d4af37";
        commitBoardUpdate(
          (b) => ({
            ...b,
            wires: [
              ...b.wires,
              {
                id: `w-${Date.now()}`,
                fromPinId: d.fromPinId,
                toPinId: hit.id,
                fromSide: d.fromSide,
                toSide,
                provenance: wireProv,
                color: safeHex,
                alpha: wireAlpha,
                thickness: wireThick,
                curve: wireCurve,
                arrow: wireArrow,
              },
            ],
            updatedAt: new Date().toISOString(),
          }),
          "Connect wire",
        );
        setStatusMsg("Wire connected.");
      }
      return;
    }
    if ("moved" in d && d.moved) {
      const label =
        d.kind === "pin"
          ? "Move pin"
          : d.kind === "resize"
            ? "Resize pin"
            : d.kind === "frame"
              ? "Move frame"
              : d.kind === "frame-resize"
                ? "Resize frame"
                : "Bend wire";
      setUndoStack((prev) => pushBoardUndoSnapshot(prev, d.snapshot, label));
    }
  };

  const handleDeletePin = (pinId: string) => {
    const victim = activeBoard.pins.find((p) => p.id === pinId);
    if (!victim) return;
    commitBoardUpdate((b) => deletePinAtomic(b, pinId), `Delete "${victim.title}"`);
    if (selectedPinId === pinId) setSelectedPinId(null);
    setContextMenu(null);
    setToastMsg(`Deleted "${victim.title}".`);
  };

  const handleDuplicatePin = (pinId: string) => {
    let createdId: string | null = null;
    commitBoardUpdate((b) => {
      const res = duplicatePin(b, pinId);
      createdId = res.newPin?.id ?? null;
      return res.board;
    }, "Duplicate pin");
    if (createdId) setSelectedPinId(createdId);
    setContextMenu(null);
    setStatusMsg("Pin duplicated.");
  };

  const handleToggleLockPin = (pinId: string) => {
    commitBoardUpdate(
      (b) => ({
        ...b,
        pins: b.pins.map((p) => (p.id === pinId ? { ...p, locked: !p.locked } : p)),
        updatedAt: new Date().toISOString(),
      }),
      "Toggle pin lock",
    );
    setContextMenu(null);
  };

  const handleBringToFront = (pinId: string) => {
    const maxZ = activeBoard.pins.reduce((m, p) => Math.max(m, p.zIndex ?? 0), 0);
    commitBoardUpdate(
      (b) => ({
        ...b,
        pins: b.pins.map((p) => (p.id === pinId ? { ...p, zIndex: Math.min(10, maxZ + 1) } : p)),
      }),
      "Bring to front",
    );
    setContextMenu(null);
  };

  const handleSendToBack = (pinId: string) => {
    commitBoardUpdate(
      (b) => ({
        ...b,
        pins: b.pins.map((p) => (p.id === pinId ? { ...p, zIndex: 0 } : p)),
      }),
      "Send to back",
    );
    setContextMenu(null);
  };

  const selectWire = (wire: CaseString) => {
    if (wireEditSession && wireEditSession.wireId !== wire.id && wireEditSession.dirty) {
      setUndoStack((st) => pushBoardUndoSnapshot(st, wireEditSession.snapshot, "Edit wire"));
    }
    setSelectedWireId(wire.id);
    setSelectedPinId(null);
    setWireEditSession({
      wireId: wire.id,
      origColor: wire.color,
      origLabel: wire.label,
      hexInput: normalizeHex(wire.color) ?? DEFAULT_WIRE_COLOR,
      hexError: null,
      snapshot: activeBoard,
      dirty: false,
    });
  };

  const commitWireEditSession = (closeAfter = false) => {
    if (wireEditSession?.dirty) {
      setUndoStack((st) => pushBoardUndoSnapshot(st, wireEditSession.snapshot, "Edit wire"));
      setWireEditSession((cur) => (cur ? { ...cur, dirty: false, snapshot: activeBoard } : null));
    }
    if (closeAfter) {
      setSelectedWireId(null);
      setWireEditSession(null);
    }
  };

  const cancelWireEditSession = () => {
    if (wireEditSession?.dirty) {
      const snap = wireEditSession.snapshot;
      mutateBoardLive(() => snap);
    }
    setSelectedWireId(null);
    setWireEditSession(null);
  };

  const handleDeleteWire = (wireId: string) => {
    commitBoardUpdate((b) => deleteWireAtomic(b, wireId), "Delete wire");
    if (selectedWireId === wireId) {
      setSelectedWireId(null);
      setWireEditSession(null);
    }
    setToastMsg("Wire deleted.");
  };

  // Global keyboard shortcuts (Escape, Delete/Backspace, Arrows)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "Escape") {
        if (editingPin) { setEditingPin(null); return; }
        if (contextMenu) { setContextMenu(null); return; }
        if (boardSwitcherOpen) { setBoardSwitcherOpen(false); return; }
        if (fabOpen) { setFabOpen(false); return; }
        if (connectSourcePinId) { setConnectSourcePinId(null); return; }
        if (selectedWireId) { cancelWireEditSession(); return; }
        if (selectedPinId) { setSelectedPinId(null); return; }
        if (fullscreen || cssFullscreen || document.fullscreenElement) {
          void exitFullscreenNow();
        }
        return;
      }
      const targetEl = e.target as HTMLElement | null;
      if (inInput || targetEl?.isContentEditable) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        void toggleFullscreen();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedPinId) {
        e.preventDefault();
        handleDeletePin(selectedPinId);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedWireId) {
        e.preventDefault();
        handleDeleteWire(selectedWireId);
        return;
      }
      if (selectedPinId && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        const pin = activeBoard.pins.find((p) => p.id === selectedPinId);
        if (!pin || pin.locked) return;
        e.preventDefault();
        const step = e.shiftKey ? 40 : 10;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        commitBoardUpdate(
          (b) => ({
            ...b,
            pins: b.pins.map((p) => (p.id === selectedPinId ? { ...p, x: p.x + dx, y: p.y + dy } : p)),
          }),
          "Nudge pin",
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const exitFullscreenNow = async () => {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      try {
        await document.exitFullscreen();
      } catch {
        /* ignore */
      }
    }
    setCssFullscreen(false);
    setFullscreen(false);
  };

  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      if (active) {
        setCssFullscreen(false);
        setFullscreen(true);
      } else if (!cssFullscreen) {
        setFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [cssFullscreen]);

  const toggleFullscreen = async () => {
    if (!fullscreen) {
      const el = shellRef.current;
      if (el && typeof el.requestFullscreen === "function") {
        try {
          await el.requestFullscreen();
          setCssFullscreen(false);
          setFullscreen(true);
          return;
        } catch {
          /* Fallback to CSS pseudo-fullscreen when Fullscreen API rejects */
        }
      }
      setCssFullscreen(true);
      setFullscreen(true);
    } else {
      await exitFullscreenNow();
    }
  };

  const handleCreateNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTitle.trim()) return;
    commitBoardUpdate((b) => {
      const res = addPinsWithDedupe(b, [
        {
          kind: "personal-note",
          title: quickTitle.trim(),
          body: quickBody.trim() || "Personal study note",
        },
      ]);
      if (spawnPos && res.addedCount > 0) {
        const lastIdx = res.board.pins.length - 1;
        res.board = {
          ...res.board,
          pins: res.board.pins.map((p, idx) => (idx === lastIdx ? { ...p, x: Math.round(spawnPos.x), y: Math.round(spawnPos.y) } : p)),
        };
      }
      return res.board;
    }, `Add "${quickTitle.trim()}"`);
    setQuickTitle("");
    setQuickBody("");
    setSpawnPos(null);
    setFabOpen(false);
    setStatusMsg("Custom card added.");
  };

  const handleCreateFrame = (e: React.FormEvent) => {
    e.preventDefault();
    const title = frameTitle.trim() || "New Group";
    const newFrame: CaseFrame = {
      id: `frame-${Date.now()}`,
      title,
      x: Math.round(spawnPos?.x ?? 80 - activeBoard.camera.x),
      y: Math.round(spawnPos?.y ?? 80 - activeBoard.camera.y),
      width: 360,
      height: 240,
      color: normalizeHex(frameColor) ?? "#d4af37",
    };
    commitBoardUpdate(
      (b) => ({ ...b, frames: [...b.frames, newFrame], updatedAt: new Date().toISOString() }),
      `Add frame "${title}"`,
    );
    setFrameTitle("");
    setSpawnPos(null);
    setFabOpen(false);
    setStatusMsg(`Frame "${title}" created.`);
  };

  const handleAddLink = (e: React.FormEvent) => {
    e.preventDefault();
    const check = sanitizePinExternalUrl(linkUrl);
    if (!check.ok) {
      setStatusMsg(check.reason);
      return;
    }
    commitBoardUpdate((b) => {
      const res = addPinsWithDedupe(b, [
        {
          kind: "link",
          title: new URL(check.url).hostname.replace(/^www\./, ""),
          subtitle: check.trusted ? "Trusted scholarly domain" : "External link (verify source)",
          body: check.url,
          externalUrl: check.url,
        },
      ]);
      return res.board;
    }, "Add link pin");
    setLinkUrl("");
    setFabOpen(false);
    setStatusMsg(check.trusted ? "Trusted link pinned." : "External link pinned.");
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
    }, `Upload ${file.name}`);
    setUploadAlt("");
    setFabOpen(false);
    setStatusMsg(`${kind.toUpperCase()} pinned safely.`);
  };

  const handleCreateNewBoard = () => {
    const t = newBoardName.trim();
    if (!t) return;
    const fresh: CaseBoard = {
      id: `case-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: t,
      spaceId: settings.activeSpace,
      isTemplateFork: false,
      camera: { x: 0, y: 0, zoom: 1 },
      frames: [],
      pins: [],
      wires: [],
      updatedAt: new Date().toISOString(),
    };
    setBoards((prev) => [...prev, fresh]);
    setNewBoardName("");
    setBoardSwitcherOpen(false);
    navigate(`#/case/${encodeURIComponent(fresh.id)}`);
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
      commitBoardUpdate((b) => safeMergeCaseBoards(b, parsed.board), "Import .qcase.zip");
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
      commitBoardUpdate((b) => safeMergeCaseBoards(b, imported), "Import .qcase.json");
      setStatusMsg("Merged .qcase.json safely.");
    }
    setFabOpen(false);
  };

  const visiblePinIds = useMemo(() => {
    const rect = canvasWrapRef.current?.getBoundingClientRect();
    const z = activeBoard.camera.zoom || 1;
    const vw = (rect?.width ?? 1400) / z + 1600;
    const vh = (rect?.height ?? 900) / z + 1600;
    const vx = -activeBoard.camera.x / z - 800;
    const vy = -activeBoard.camera.y / z - 800;
    const grid = buildBoardSpatialGrid(activeBoard);
    return grid.query(vx, vy, vw, vh);
  }, [activeBoard]);

  const filteredPins = useMemo(() => {
    const q = searchBoard.trim().toLowerCase();
    return activeBoard.pins.filter((p) => {
      if (!visiblePinIds.has(p.id)) return false;
      if (!q) return true;
      return `${p.title} ${p.subtitle || ""} ${p.body}`.toLowerCase().includes(q);
    });
  }, [activeBoard.pins, visiblePinIds, searchBoard]);

  const parallelOffsets = useMemo(() => computeParallelWireOffsets(activeBoard.wires), [activeBoard.wires]);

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
  const straightFastPath = shouldUseStraightWireFastPath(activeBoard.wires.length, activeBoard.camera.zoom);
  const contrastWarning = needsWireHalo(wireHex, "#111827");

  const activeWireId = selectedWireId || hoveredWireId;
  const inactiveWires = activeBoard.wires.filter((w) => w.id !== activeWireId);
  const overlayWire = activeBoard.wires.find((w) => w.id === activeWireId) ?? null;
  const selectedPin = activeBoard.pins.find((p) => p.id === selectedPinId) ?? null;
  const selectedWire = activeBoard.wires.find((w) => w.id === selectedWireId) ?? null;
  const undoLabel = peekUndoLabel(undoStack);
  const redoLabel = peekRedoLabel(undoStack);

  const renderWireGroup = (w: CaseString, isOverlay: boolean) => {
    const a = activeBoard.pins.find((p) => p.id === w.fromPinId);
    const b = activeBoard.pins.find((p) => p.id === w.toPinId);
    if (!a || !b) return null;
    const { x1, y1, x2, y2 } = computePinPortAnchor(a, b, w.fromSide, w.toSide);
    const fan = parallelOffsets.get(w.id) ?? { ox: 0, oy: -28 };
    const ox = w.controlOffset?.x ?? fan.ox;
    const oy = w.controlOffset?.y ?? fan.oy;
    const cx = (x1 + x2) / 2 + ox;
    const cy = (y1 + y2) / 2 + oy;
    const useStraight = straightFastPath || w.curve === "straight";
    const d = useStraight ? `M ${x1} ${y1} L ${x2} ${y2}` : `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
    const trimmedLabel = w.label?.trim() || "";
    const shortLabel = truncateWireLabel(trimmedLabel, 22);
    const isSelected = selectedWireId === w.id;
    const hitStrokeWidth = Math.max(28, Math.round(28 / Math.max(0.5, activeBoard.camera.zoom)));
    const showLabelText =
      activeBoard.camera.zoom >= LOD_COLLAPSE_ZOOM &&
      (shortLabel.length > 0 || (isOverlay && w.provenance === "personal"));
    const displayLabel = isOverlay && w.provenance === "personal"
      ? `${shortLabel ? `${shortLabel} · ` : ""}${tV08(lang, "userWireBadge")}`
      : shortLabel;

    return (
      <g
        key={w.id}
        className={`cb-wire-group${isSelected ? " is-selected" : ""}`}
        opacity={w.alpha}
        tabIndex={0}
        role="button"
        aria-label={trimmedLabel ? `Wire: ${trimmedLabel}` : `Wire between ${a.title} and ${b.title}`}
        aria-pressed={isSelected}
        onPointerEnter={() => setHoveredWireId(w.id)}
        onPointerLeave={() => setHoveredWireId((cur) => (cur === w.id ? null : cur))}
        onClick={(e) => {
          e.stopPropagation();
          selectWire(w);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            selectWire(w);
            window.setTimeout(() => wireNameInputRef.current?.focus(), 0);
          }
        }}
        style={{ cursor: "pointer" }}
      >
        {/* >=28px transparent finger-friendly hit-path */}
        <path d={d} className="cb-wire-hit" stroke="transparent" strokeWidth={hitStrokeWidth} fill="none" style={{ pointerEvents: "stroke" }} />
        {isSelected && (
          <path d={d} className="cb-wire-selected-halo" stroke="var(--gold-champagne)" strokeWidth={w.thickness + 6} opacity={0.45} fill="none" />
        )}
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
          r={isOverlay ? 8 : 6}
          fill={w.color}
          stroke="var(--bg-obsidian)"
          strokeWidth={2}
          className="cb-wire-midpoint"
          style={{ pointerEvents: "auto" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            selectWire(w);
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
        {showLabelText && displayLabel && (
          <g transform={`translate(${cx}, ${cy - 16})`} style={{ pointerEvents: "none" }}>
            <rect
              x={-Math.max(36, displayLabel.length * 3.8 + 10)}
              y={-12}
              width={Math.max(72, displayLabel.length * 7.6 + 20)}
              height={20}
              rx={6}
              stroke={w.color}
              strokeWidth={1.2}
              className="cb-wire-pill"
            />
            <text x={0} y={2} fontSize={11} className="cb-wire-label" textAnchor="middle">
              {displayLabel}
            </text>
          </g>
        )}
      </g>
    );
  };

  return (
    <div ref={shellRef} className={`cb-shell${fullscreen ? " is-fullscreen" : ""}`}>
      <header className="cb-toolbar">
        <div className="cb-toolbar__primary">
          <strong className="cb-toolbar__title">{tV08(lang, "caseBoardTitle")}: {activeBoard.title}</strong>

          {/* Scrollable Custom Board Switcher */}
          <div className="cb-board-switcher" style={{ position: "relative" }}>
            <button
              type="button"
              className="cb-select cb-board-switcher__btn"
              aria-haspopup="listbox"
              aria-expanded={boardSwitcherOpen}
              aria-label="Select Case Board"
              onClick={() => setBoardSwitcherOpen((o) => !o)}
            >
              <span>{activeBoard.title} · {activeBoard.pins.length} pins</span>
              <span aria-hidden="true">▾</span>
            </button>
            {boardSwitcherOpen && (
              <div
                className="cb-board-switcher__menu"
                role="listbox"
                aria-label="Case Boards List"
                onPointerDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
              >
                <div className="cb-board-switcher__list">
                  {boards.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      role="option"
                      aria-selected={b.id === activeBoard.id}
                      className={`cb-board-switcher__option${b.id === activeBoard.id ? " is-active" : ""}`}
                      onClick={() => {
                        setBoardSwitcherOpen(false);
                        navigate(`#/case/${encodeURIComponent(b.id)}`);
                      }}
                    >
                      <span>{b.title}</span>
                      <small>{b.pins.length} pins, {b.wires.length} wires</small>
                    </button>
                  ))}
                </div>
                <div className="cb-board-switcher__new">
                  <input
                    type="text"
                    placeholder="New board title..."
                    aria-label="New board title"
                    value={newBoardName}
                    onChange={(e) => setNewBoardName(e.target.value)}
                  />
                  <button type="button" className="cb-btn" onClick={handleCreateNewBoard} disabled={!newBoardName.trim()}>
                    + New
                  </button>
                </div>
              </div>
            )}
          </div>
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
          <button
            type="button"
            className="cb-btn"
            title={undoLabel ? `Undo: ${undoLabel}` : "Nothing to undo"}
            onClick={handleUndo}
            disabled={undoStack.past.length === 0}
          >
            Undo{undoLabel ? ` (${undoLabel})` : ""}
          </button>
          <button
            type="button"
            className="cb-btn"
            title={redoLabel ? `Redo: ${redoLabel}` : "Nothing to redo"}
            onClick={handleRedo}
            disabled={undoStack.future.length === 0}
          >
            Redo
          </button>
        </div>
      </header>

      {activeBoard.honestyBanner && (
        <div role="note" className="cb-honesty-banner">
          <strong>{tV08(lang, "modernReflection")}:</strong> {activeBoard.honestyBanner}
        </div>
      )}

      {connectSourcePinId && (
        <p className="cb-status-msg" role="status">
          Click another pin to connect wire (Esc to cancel)
        </p>
      )}

      {statusMsg && <p role="status" className="cb-status-msg">{statusMsg}</p>}

      {viewMode === "board" && (
        <div
          ref={canvasWrapRef}
          className="cb-canvas-wrap"
          aria-label="Case Board 2D Pinboard"
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest(".cb-pin, .cb-frame-title, .cb-fab, .cb-fab-sheet, .cb-hud-pill")) return;
            setSpawnPos(clientToWorld(e.clientX, e.clientY));
            setFabTab("create");
            setCreateKind("note");
            setFabOpen(true);
          }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest(".cb-pin, .cb-wire-midpoint, .cb-minimap, .cb-frame-title, .cb-frame__resize, .cb-fab, .cb-fab-sheet, .cb-hud-pill, .cb-context-menu, .cb-wire-inspector")) return;
            setContextMenu(null);
            setBoardSwitcherOpen(false);
            setSelectedPinId(null);
            if (selectedWireId) commitWireEditSession(true);
            try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
            dragRef.current = {
              kind: "pan",
              startClientX: e.clientX,
              startClientY: e.clientY,
              origCamX: activeBoard.camera.x,
              origCamY: activeBoard.camera.y,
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
            {/* Layer 1: Frames (body pointer-events: none; title & resize handle interactive) */}
            {activeBoard.frames.map((f) => (
              <div
                key={f.id}
                className="cb-frame"
                style={{ left: f.x, top: f.y, width: f.width, height: f.height, borderColor: f.color }}
              >
                <div
                  className="cb-frame-title"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest("button")) return;
                    e.stopPropagation();
                    try { canvasWrapRef.current?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                    dragRef.current = {
                      kind: "frame",
                      frameId: f.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: f.x,
                      origY: f.y,
                      moved: false,
                      snapshot: activeBoard,
                    };
                  }}
                >
                  <span className="cb-swatch" style={{ background: f.color }} />
                  <span>{f.title}</span>
                  <button
                    type="button"
                    className="cb-frame-del"
                    aria-label={`Delete frame ${f.title}`}
                    onClick={() => commitBoardUpdate((b) => ({ ...b, frames: b.frames.filter((x) => x.id !== f.id) }), `Delete frame "${f.title}"`)}
                  >
                    ✕
                  </button>
                </div>
                <div
                  role="separator"
                  aria-label={`Resize frame ${f.title}`}
                  className="cb-frame__resize"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    try { canvasWrapRef.current?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                    dragRef.current = {
                      kind: "frame-resize",
                      frameId: f.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origW: f.width,
                      origH: f.height,
                      moved: false,
                      snapshot: activeBoard,
                    };
                  }}
                />
              </div>
            ))}

            {/* Layer 2: Inactive Wires SVG (overflow: visible; never clips) */}
            <svg width={1} height={1} className="cb-wires-svg" aria-hidden="true">
              {inactiveWires.map((w) => renderWireGroup(w, false))}
            </svg>

            {/* Layer 3 & 4: Pins */}
            {filteredPins.map((pin: CasePin) => {
              const pw = pin.width ?? 220;
              const ph = pin.height ?? 116;
              const isSelected = selectedPinId === pin.id;
              const links = resolvePinLinks(pin);
              const pinZ = isSelected ? 15 : 3 + Math.max(0, Math.min(10, pin.zIndex ?? 0));
              return (
                <article
                  key={pin.id}
                  tabIndex={0}
                  aria-label={pin.title}
                  className={`cb-pin${pin.grade === "Da'if" ? " is-daif" : ""}${pin.kind === "classical-anchor" ? " is-anchor" : ""}${isSelected ? " is-selected" : ""}${pin.locked ? " is-locked" : ""}`}
                  style={{ left: pin.x, top: pin.y, width: pw, minHeight: ph, zIndex: pinZ }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setSelectedPinId(pin.id);
                    setContextMenu({ pinId: pin.id, x: e.clientX, y: e.clientY });
                  }}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest("button, a, input, select, .cb-pin__port, .cb-pin__resize")) return;
                    e.stopPropagation();
                    if (connectSourcePinId && connectSourcePinId !== pin.id) {
                      const safeHex = normalizeHex(wireHex) ?? "#d4af37";
                      commitBoardUpdate((b) => ({
                        ...b,
                        wires: [
                          ...b.wires,
                          {
                            id: `w-${Date.now()}`,
                            fromPinId: connectSourcePinId,
                            toPinId: pin.id,
                            provenance: wireProv,
                            color: safeHex,
                            alpha: wireAlpha,
                            thickness: wireThick,
                            curve: wireCurve,
                            arrow: wireArrow,
                          },
                        ],
                        updatedAt: new Date().toISOString(),
                      }), "Connect wire");
                      setConnectSourcePinId(null);
                      setStatusMsg("Wire connected.");
                      return;
                    }
                    setSelectedPinId(pin.id);
                    setSelectedWireId(null);
                    setContextMenu(null);
                    longPressTimerRef.current = window.setTimeout(() => {
                      setContextMenu({ pinId: pin.id, x: e.clientX, y: e.clientY });
                    }, 450);
                    if (pin.locked) return;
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
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedPinId(pin.id);
                  }}
                >
                  <header className="cb-pin__head">
                    <strong dir="auto">{pin.title}</strong>
                    <div className="cb-pin__head-actions">
                      {pin.locked && <span className="cb-lock-badge" title="Locked">🔒</span>}
                      {pin.grade === "Da'if" && (
                        <span className="cb-daif-badge">! {tV08(lang, "gradeDaifStudy")}</span>
                      )}
                      <button
                        type="button"
                        className="cb-pin__menu-btn"
                        aria-label={`Actions for ${pin.title}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          setSelectedPinId(pin.id);
                          setContextMenu({ pinId: pin.id, x: rect.left, y: rect.bottom + 4 });
                        }}
                      >
                        ⋯
                      </button>
                    </div>
                  </header>
                  {!lodCollapsed && (
                    <>
                      {pin.subtitle && <small dir="auto" className="cb-pin__sub">{pin.subtitle}</small>}
                      {pin.kind === "image" && pin.attachment?.dataUrl && (
                        <img className="cb-pin__img" src={pin.attachment.dataUrl} alt={pin.altText || pin.title} />
                      )}
                      <p dir="auto" className="cb-pin__body">{pin.body}</p>
                      {(links.internalHref || links.externalHref) && (
                        <div className="cb-pin__links" onPointerDown={(e) => e.stopPropagation()}>
                          {links.internalHref && (
                            <a className="cb-pin__link-chip" href={links.internalHref}>
                              {links.internalLabel || "Open"}
                            </a>
                          )}
                          {links.externalHref && (
                            <a
                              className="cb-pin__link-chip"
                              href={links.externalHref}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {links.externalLabel || "Link ↗"}
                            </a>
                          )}
                        </div>
                      )}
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
                        dragRef.current = { kind: "wire-port", fromPinId: pin.id, fromSide: side, startX: sx, startY: sy, curX: sx, curY: sy };
                        setDraftWire({ x1: sx, y1: sy, x2: sx, y2: sy });
                      }}
                    />
                  ))}
                  {!pin.locked && (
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
                  )}
                </article>
              );
            })}

            {/* Layer 5: Single Active/Hovered/Draft Wire Overlay */}
            {(overlayWire || draftWire) && (
              <svg width={1} height={1} className="cb-wires-svg is-overlay" aria-hidden="true">
                {overlayWire && renderWireGroup(overlayWire, true)}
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
            )}
          </div>

          {showMinimap && (
            <aside aria-label="Board Minimap" className="cb-minimap">
              <small>Minimap · {activeBoard.pins.length} pins · {Math.round(activeBoard.camera.zoom * 100)}%</small>
            </aside>
          )}

          {/* Selected Wire Inspector (Full Color Picker + Hex + Individual Naming) */}
          {selectedWire && (
            <div
              className="cb-wire-inspector"
              role="region"
              aria-label="Wire Inspector"
              onPointerDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
            >
              <input
                ref={wireNameInputRef}
                type="text"
                className="cb-wire-inspector__name"
                aria-label="Wire name"
                placeholder="Name this wire..."
                value={selectedWire.label || ""}
                onChange={(e) => {
                  const val = e.target.value;
                  setWireEditSession((cur) =>
                    cur && cur.wireId === selectedWire.id ? { ...cur, dirty: true } : cur,
                  );
                  mutateBoardLive((b) => ({
                    ...b,
                    wires: b.wires.map((w) => (w.id === selectedWire.id ? { ...w, label: val || undefined } : w)),
                  }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    mutateBoardLive((b) => renameWire(b, selectedWire.id, selectedWire.label || ""));
                    commitWireEditSession(true);
                  }
                }}
                onBlur={() => {
                  mutateBoardLive((b) => renameWire(b, selectedWire.id, selectedWire.label || ""));
                  commitWireEditSession(false);
                }}
              />
              <label className="cb-wire-inspector__color-group">
                <input
                  type="color"
                  className="cb-wire-inspector__picker"
                  aria-label="Wire color picker"
                  value={normalizeHex(selectedWire.color) ?? DEFAULT_WIRE_COLOR}
                  onChange={(e) => {
                    const nextHex = normalizeHex(e.target.value) ?? DEFAULT_WIRE_COLOR;
                    setWireEditSession((cur) =>
                      cur && cur.wireId === selectedWire.id ? { ...cur, hexInput: nextHex, hexError: null, dirty: true } : cur,
                    );
                    mutateBoardLive((b) => updateWireColor(b, selectedWire.id, nextHex));
                  }}
                  onBlur={() => commitWireEditSession(false)}
                />
                <input
                  type="text"
                  className="cb-wire-inspector__hex"
                  aria-label="Wire hex color"
                  placeholder="#d4af37"
                  value={
                    wireEditSession?.wireId === selectedWire.id
                      ? wireEditSession.hexInput
                      : (normalizeHex(selectedWire.color) ?? DEFAULT_WIRE_COLOR)
                  }
                  onChange={(e) => {
                    const raw = e.target.value;
                    const parsed = normalizeHex(raw);
                    setWireEditSession((cur) =>
                      cur && cur.wireId === selectedWire.id
                        ? { ...cur, hexInput: raw, hexError: parsed ? null : "Use #RRGGBB hex", dirty: cur.dirty || Boolean(parsed) }
                        : cur,
                    );
                    if (parsed) {
                      mutateBoardLive((b) => updateWireColor(b, selectedWire.id, parsed));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitWireEditSession(false);
                    }
                  }}
                  onBlur={() => commitWireEditSession(false)}
                />
              </label>
              {wireEditSession?.wireId === selectedWire.id && wireEditSession.hexError && (
                <small role="alert" className="cb-wire-inspector__error">{wireEditSession.hexError}</small>
              )}
              <button
                type="button"
                className="cb-btn"
                onClick={() => {
                  setWireEditSession((cur) =>
                    cur && cur.wireId === selectedWire.id
                      ? { ...cur, hexInput: DEFAULT_WIRE_COLOR, hexError: null, dirty: true }
                      : cur,
                  );
                  mutateBoardLive((b) => updateWireColor(b, selectedWire.id, DEFAULT_WIRE_COLOR));
                  commitWireEditSession(false);
                }}
              >
                Reset Color
              </button>
              <button
                type="button"
                className="cb-btn"
                onClick={() =>
                  commitBoardUpdate(
                    (b) => ({
                      ...b,
                      wires: b.wires.map((w) =>
                        w.id === selectedWire.id ? { ...w, curve: w.curve === "curved" ? "straight" : "curved" } : w,
                      ),
                    }),
                    "Toggle wire style",
                  )
                }
              >
                {selectedWire.curve === "curved" ? "Curved" : "Straight"}
              </button>
              <button type="button" className="cb-btn" onClick={() => commitWireEditSession(true)}>
                Done
              </button>
              <button type="button" className="cb-btn" onClick={cancelWireEditSession}>
                Cancel
              </button>
              <button type="button" className="cb-btn cb-btn--danger" onClick={() => handleDeleteWire(selectedWire.id)}>
                Delete Wire
              </button>
            </div>
          )}

          {/* Minimal Bottom-Left Zoom HUD */}
          <div className="cb-hud-pill" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" aria-label="Zoom out" onClick={() => handleZoom(-0.15)}>−</button>
            <span>{Math.round(activeBoard.camera.zoom * 100)}%</span>
            <button type="button" aria-label="Zoom in" onClick={() => handleZoom(0.15)}>+</button>
            <button type="button" onClick={handleFitAll}>{tV08(lang, "fitAll")}</button>
            <button
              type="button"
              className="cb-hud-fullscreen-btn"
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              aria-pressed={fullscreen}
              onClick={() => void toggleFullscreen()}
            >
              <span aria-hidden="true">{fullscreen ? "✕" : "⛶"}</span>
            </button>
          </div>

          {/* Bottom-Right ➕ FAB */}
          <button
            type="button"
            className="cb-fab"
            aria-label={fabOpen ? "Close board actions" : "Open board actions and settings"}
            aria-expanded={fabOpen}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setFabOpen((o) => !o)}
          >
            {fabOpen ? "✕" : "+"}
          </button>

          {/* 2-Tab FAB Sheet (Create | Settings & Tools) */}
          {fabOpen && (
            <aside
              className="cb-fab-sheet"
              role="dialog"
              aria-label="Board Actions and Settings"
              onPointerDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
            >
              <div className="cb-fab-sheet__tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={fabTab === "create"}
                  className={`cb-btn${fabTab === "create" ? " is-active" : ""}`}
                  onClick={() => {
                    setFabTab("create");
                    if (sheetBodyRef.current) sheetBodyRef.current.scrollTop = 0;
                  }}
                >
                  Create
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={fabTab === "settings"}
                  className={`cb-btn${fabTab === "settings" ? " is-active" : ""}`}
                  onClick={() => {
                    setFabTab("settings");
                    if (sheetBodyRef.current) sheetBodyRef.current.scrollTop = 0;
                  }}
                >
                  Settings &amp; Tools
                </button>
              </div>

              {fabTab === "create" && (
                <div ref={sheetBodyRef} className="cb-fab-sheet__body" onFocus={(e) => { (e.target as HTMLElement)?.scrollIntoView?.({ block: "nearest" }); }}>
                  <div className="cb-fab-sheet__kinds" role="group" aria-label="Card Type">
                    {([
                      ["note", "Custom Note"],
                      ["frame", "Frame / Group"],
                      ["link", "External Link"],
                      ["media", "Image / PDF"],
                    ] as const).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        className="cb-chip"
                        aria-pressed={createKind === k}
                        onClick={() => setCreateKind(k)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  {createKind === "note" && (
                    <form onSubmit={handleCreateNote} className="cb-fab-form">
                      <label>
                        Title <span aria-hidden="true">*</span>
                        <input
                          required
                          placeholder="Card title..."
                          value={quickTitle}
                          onChange={(e) => setQuickTitle(e.target.value)}
                        />
                      </label>
                      <label>
                        Note (optional)
                        <textarea
                          rows={3}
                          placeholder="Reflection or study note..."
                          value={quickBody}
                          onChange={(e) => setQuickBody(e.target.value)}
                        />
                      </label>
                      <div className="cb-pin-preview" aria-label="Card Preview">
                        <strong>{quickTitle.trim() || "Card Title Preview"}</strong>
                        <p>{quickBody.trim() || "Personal study note"}</p>
                      </div>
                      <button type="submit" className="cb-btn" disabled={!quickTitle.trim()}>
                        + Add Custom Card
                      </button>
                    </form>
                  )}

                  {createKind === "frame" && (
                    <form onSubmit={handleCreateFrame} className="cb-fab-form">
                      <label>
                        Group Title <span aria-hidden="true">*</span>
                        <input
                          required
                          placeholder="e.g. Classical Tafsir Sources"
                          value={frameTitle}
                          onChange={(e) => setFrameTitle(e.target.value)}
                        />
                      </label>
                      <label>
                        Border Colour
                        <input type="color" value={normalizeHex(frameColor) ?? "#d4af37"} onChange={(e) => setFrameColor(e.target.value)} />
                      </label>
                      <button type="submit" className="cb-btn">+ Add Frame</button>
                    </form>
                  )}

                  {createKind === "link" && (
                    <form onSubmit={handleAddLink} className="cb-fab-form">
                      <label>
                        URL (https://) <span aria-hidden="true">*</span>
                        <input
                          required
                          placeholder="https://quran.com/..."
                          value={linkUrl}
                          onChange={(e) => setLinkUrl(e.target.value)}
                        />
                      </label>
                      <button type="submit" className="cb-btn" disabled={!linkUrl.trim()}>+ Pin Link</button>
                    </form>
                  )}

                  {createKind === "media" && (
                    <div className="cb-fab-form">
                      <label>
                        Alt text (optional)
                        <input
                          placeholder="Describe image or PDF..."
                          value={uploadAlt}
                          onChange={(e) => setUploadAlt(e.target.value)}
                        />
                      </label>
                      <input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={handleFileUpload} />
                    </div>
                  )}
                </div>
              )}

              {fabTab === "settings" && (
                <div ref={sheetBodyRef} className="cb-fab-sheet__body" onFocus={(e) => { (e.target as HTMLElement)?.scrollIntoView?.({ block: "nearest" }); }}>
                  <div className="cb-fab-section cb-fab-section--top">
                    <div className="cb-fab-row cb-fab-row--between">
                      <strong>Board View &amp; Fullscreen</strong>
                      <button
                        type="button"
                        className={`cb-btn cb-fab-fullscreen-btn${fullscreen ? " is-active" : ""}`}
                        aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                        aria-pressed={fullscreen}
                        onClick={() => void toggleFullscreen()}
                      >
                        {fullscreen ? tV08(lang, "exitFullscreen") : tV08(lang, "fullscreen")}
                      </button>
                    </div>
                    <div className="cb-fab-row">
                      <label><input type="checkbox" checked={gridSnap} onChange={(e) => setGridSnap(e.target.checked)} /> Snap to 20px grid</label>
                      <label><input type="checkbox" checked={showMinimap} onChange={(e) => setShowMinimap(e.target.checked)} /> Minimap</label>
                    </div>
                  </div>

                  <div className="cb-fab-section">
                    <strong>Default Wire Style (Drag from Pin Ports)</strong>
                    <div className="cb-fab-row">
                      <input
                        type="color"
                        aria-label={tV08(lang, "wireColor")}
                        value={normalizeHex(wireHex) ?? "#d4af37"}
                        onChange={(e) => {
                          setWireHex(e.target.value);
                          updatePersistedSettings({ lastWireStyle: { color: e.target.value, alpha: wireAlpha, thickness: wireThick, curve: wireCurve, arrow: wireArrow } });
                        }}
                      />
                      <select value={wireProv} aria-label="Wire provenance" onChange={(e) => setWireProv(e.target.value as WireProvenance)}>
                        <option value="personal">{tV08(lang, "provPersonal")}</option>
                        <option value="suggested">{tV08(lang, "provSuggested")}</option>
                        <option value="fact">{tV08(lang, "provFact")}</option>
                      </select>
                      <select value={wireCurve} aria-label="Wire curve" onChange={(e) => setWireCurve(e.target.value as "curved" | "straight")}>
                        <option value="curved">Curved</option>
                        <option value="straight">Straight</option>
                      </select>
                    </div>
                    <div className="cb-fab-row">
                      <label>Alpha <input type="range" min={0.2} max={1} step={0.1} value={wireAlpha} onChange={(e) => setWireAlpha(Number(e.target.value))} /></label>
                      <label>Width <input type="range" min={1} max={6} step={0.5} value={wireThick} onChange={(e) => setWireThick(Number(e.target.value))} /></label>
                      <label><input type="checkbox" checked={wireArrow} onChange={(e) => setWireArrow(e.target.checked)} /> Arrow</label>
                    </div>
                    {contrastWarning && <small style={{ color: "#fbbf24" }}>{tV08(lang, "contrastWarn")}</small>}
                  </div>

                  <div className="cb-fab-section">
                    <strong>Suggestions &amp; Backup</strong>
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
                      <small>Matches: {aiSuggestions.map((s) => s.sharedKeyword).join(", ")}</small>
                    )}
                    <details
                      className="cb-fab-see-more"
                      onToggle={(e) => {
                        if ((e.currentTarget as HTMLDetailsElement).open) {
                          e.currentTarget.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
                        }
                      }}
                    >
                      <summary>See more export &amp; backup tools</summary>
                      <div className="cb-fab-see-more__content">
                        <div className="cb-fab-row">
                          <button type="button" className="cb-btn" onClick={() => setStatusMsg(`Prepared .qcase.zip (${exportCaseZip(activeBoard).byteLength} bytes).`)}>Export .qcase.zip</button>
                          <button type="button" className="cb-btn" onClick={() => setStatusMsg(`Prepared .canvas (${exportToObsidianCanvas(activeBoard).nodes.length} nodes).`)}>Export .canvas</button>
                          <button type="button" className="cb-btn" onClick={() => setStatusMsg(`Prepared Markdown (${exportCaseMarkdown(activeBoard).length} chars).`)}>Export .md</button>
                          <button type="button" className="cb-btn" onClick={() => window.print?.()}>Print</button>
                        </div>
                        <label>
                          Import (.qcase.zip / .canvas / .json):
                          <input type="file" accept=".zip,.json,.canvas" onChange={handleImportFile} />
                        </label>
                      </div>
                    </details>
                  </div>
                </div>
              )}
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
          <h3>Wires ({activeBoard.wires.length})</h3>
          <ul>
            {activeBoard.wires.map((w) => {
              const fromTitle = activeBoard.pins.find((p) => p.id === w.fromPinId)?.title ?? "Pin";
              const toTitle = activeBoard.pins.find((p) => p.id === w.toPinId)?.title ?? "Pin";
              return (
                <li key={w.id}>
                  {w.provenance} ({w.color}) {fromTitle} → {toTitle} {w.label || ""}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Pin Context Menu */}
      {contextMenu && (() => {
        const pin = activeBoard.pins.find((p) => p.id === contextMenu.pinId);
        if (!pin) return null;
        const links = resolvePinLinks(pin);
        return (
          <div
            className="cb-context-menu"
            role="menu"
            aria-label={`Actions for ${pin.title}`}
            style={{ left: Math.min(contextMenu.x, window.innerWidth - 210), top: Math.min(contextMenu.y, window.innerHeight - 300) }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button type="button" role="menuitem" onClick={() => {
              setEditingPin({ id: pin.id, title: pin.title, subtitle: pin.subtitle || "", body: pin.body });
              setContextMenu(null);
            }}>Edit Card</button>
            <button type="button" role="menuitem" onClick={() => {
              setConnectSourcePinId(pin.id);
              setContextMenu(null);
            }}>Connect Wire</button>
            <button type="button" role="menuitem" onClick={() => handleDuplicatePin(pin.id)}>Duplicate</button>
            <button type="button" role="menuitem" onClick={() => handleToggleLockPin(pin.id)}>
              {pin.locked ? "Unlock" : "Lock"}
            </button>
            <button type="button" role="menuitem" onClick={() => handleBringToFront(pin.id)}>Bring to Front</button>
            <button type="button" role="menuitem" onClick={() => handleSendToBack(pin.id)}>Send to Back</button>
            {(links.internalHref || links.externalHref) && (
              <a
                role="menuitem"
                href={links.internalHref || links.externalHref}
                target={links.internalHref ? undefined : "_blank"}
                rel={links.internalHref ? undefined : "noopener noreferrer"}
                onClick={() => setContextMenu(null)}
              >
                Open Source
              </a>
            )}
            <button type="button" role="menuitem" className="is-danger" onClick={() => handleDeletePin(pin.id)}>
              Delete Pin
            </button>
          </div>
        );
      })()}

      {/* Pin Edit Modal */}
      {editingPin && (
        <div className="cb-edit-backdrop" onClick={() => setEditingPin(null)}>
          <form
            className="cb-edit-modal"
            role="dialog"
            aria-label="Edit Pin"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              commitBoardUpdate(
                (b) => ({
                  ...b,
                  pins: b.pins.map((p) =>
                    p.id === editingPin.id
                      ? { ...p, title: editingPin.title.trim() || p.title, subtitle: editingPin.subtitle.trim() || undefined, body: editingPin.body }
                      : p,
                  ),
                }),
                `Edit "${editingPin.title}"`,
              );
              setEditingPin(null);
            }}
          >
            <h3>Edit Card</h3>
            <label>Title <input value={editingPin.title} onChange={(e) => setEditingPin({ ...editingPin, title: e.target.value })} required /></label>
            <label>Subtitle <input value={editingPin.subtitle} onChange={(e) => setEditingPin({ ...editingPin, subtitle: e.target.value })} /></label>
            <label>Note <textarea rows={4} value={editingPin.body} onChange={(e) => setEditingPin({ ...editingPin, body: e.target.value })} /></label>
            <div className="cb-fab-row">
              <button type="submit" className="cb-btn">Save</button>
              <button type="button" className="cb-btn" onClick={() => setEditingPin(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {/* Human-Readable Selection Status (zero raw IDs) */}
      {(selectedPin || selectedWire) && (
        <small className="cb-selection-status">
          {selectedPin
            ? `Selected: ${selectedPin.title}${selectedPin.locked ? " (Locked)" : ""}`
            : selectedWire
              ? `Selected Wire: ${selectedWire.label || selectedWire.provenance}`
              : ""}
        </small>
      )}

      {toastMsg && (
        <ActionToast
          message={toastMsg}
          onUndo={() => {
            handleUndo();
            setToastMsg(null);
          }}
          onDismiss={() => setToastMsg(null)}
        />
      )}

      <footer style={{ fontSize: 12, opacity: 0.8 }}>{tV08(lang, "notAFatwa")} · Session undo history</footer>
    </div>
  );
}
