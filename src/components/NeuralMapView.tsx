import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "../lib/types";
import { fmtNum, isRtl, t, type LangCode } from "../lib/i18n";
import { href } from "../lib/router";
import { formatHadithGradeBadge, taxonomy } from "../lib/taxonomy";
import { UiIcon } from "./icons";
import { scienceName } from "../lib/i18n-taxonomy";
import { useLocaleContent } from "../lib/locale-content";
import { usePioneerLocale } from "../lib/pioneers";
import { loadKeepsakeItems } from "../lib/keepsake";
import { tonightThreePicks } from "../lib/engage";
import { tV08 } from "../lib/i18n-v08";
import {
  buildRoot40kAtlas,
  expandRadialBranch,
  expandReal40kBranch,
  boardToAtlasGraph,
  probeGpuFullRenderCapability,
  MAX_ACTIVE_ATLAS_NODES,
  GPU_WATCHDOG_MIN_FPS,
  type AtlasNode,
  type AtlasEdge,
} from "../lib/neural-40k";
import { addPinsWithDedupe, loadCaseBoards, pinToSelectedBoard, saveCaseBoards, type CaseBoard, type CasePin, type HadithGrade } from "../lib/case-board";
import { navigate } from "../lib/router";
import { ActionToast, BoardPickerPopover } from "./BoardPickerPopover";
import { STARTER_TEMPLATES } from "../lib/case-templates";
import { loadPersistedSettings, updatePersistedSettings } from "../lib/persistence";
import {
  MAX_PINS,
  applyNeuralImport,
  buildNeuralSharePackage,
  decodeNeuralQrToken,
  encodeNeuralQrPayload,
  generateNeuralQrDataUrl,
  hydrateUserNeuralStateFromIdb,
  loadNeuralMapPrefs,
  loadPinnedIds,
  loadUserNeuralState,
  makeUserNodeId,
  migrateLegacyNeuralStorage,
  parseNeuralPack,
  sanitizePlainText,
  saveNeuralMapPrefs,
  savePinnedIds,
  saveUserNeuralState,
  validateNodeTitle,
  type ConflictPolicy,
  type ImportMode,
  type NeuralImportPreview,
  type UserNeuralState,
} from "../lib/neural-user";
import {
  ExtendedCorpusManager,
  applyCenterZoom,
  applyWheelZoom,
  buildNeuralGraph,
  focusLabelSet,
  isLabelVisibleInFocus,
  clampPanToViewport,
  createDefaultCamera,
  createPointerGestureState,
  handleGesturePointerDown,
  handleGesturePointerMove,
  handleGesturePointerUp,
  hitTestProjected,
  isDoubleTapHit,
  matchesFilter,
  mergeExtendedShardsIntoGraph,
  projectAndCullFrame,
  type ExtendedShardPayload,
  type NeuralCamera,
  type NeuralFilter,
  type NeuralNode,
  type ProjectedNode,
  type ShardLoadProgress,
  type TapRecord,
} from "../lib/neural-graph";

export const MAP_SEEN_SESSION_KEY = "sci-qh-map-seen";
export const MAP_CAM_SESSION_KEY = "sci-qh-map-cam";

interface Props {
  entries: Entry[];
  lang: LangCode;
  focusParam?: string;
  initialAddTargetId?: string;
  readIds: string[];
  bookmarks: string[];
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  } catch {
    return false;
  }
}

function isTauriLinux(): boolean {
  try {
    const hasTauri = typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);
    return hasTauri && /Linux/i.test(navigator.userAgent);
  } catch {
    return false;
  }
}

function createGlowSprites(): Record<string, HTMLCanvasElement> {
  const palette: Record<string, [string, string]> = {
    science: ["#f5d97e", "rgba(212, 175, 55, 0)"],
    topic: ["#cfc5b4", "rgba(207, 197, 180, 0)"],
    ayah: ["#d4af37", "rgba(212, 175, 55, 0)"],
    hadith: ["#5fd3a6", "rgba(95, 211, 166, 0)"],
    gem: ["#ffb84d", "rgba(255, 184, 77, 0)"],
    pioneer: ["#5ec2d6", "rgba(94, 194, 214, 0)"],
    keepsake: ["#e69aa7", "rgba(230, 154, 167, 0)"],
    user: ["#c87fd8", "rgba(200, 127, 216, 0)"],
  };
  const out: Record<string, HTMLCanvasElement> = {};
  for (const [k, [inner, outer]] of Object.entries(palette)) {
    const c = document.createElement("canvas");
    c.width = 32;
    c.height = 32;
    const g = c.getContext("2d");
    if (g) {
      const grad = g.createRadialGradient(16, 16, 1, 16, 16, 16);
      grad.addColorStop(0, inner);
      grad.addColorStop(0.35, inner);
      grad.addColorStop(1, outer);
      g.fillStyle = grad;
      g.fillRect(0, 0, 32, 32);
    }
    out[k] = c;
  }
  return out;
}

function loadSavedCamera(reduced: boolean): NeuralCamera {
  try {
    const raw = sessionStorage.getItem(MAP_CAM_SESSION_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<NeuralCamera>;
      if (typeof p.zoom === "number") {
        return {
          yaw: p.yaw ?? 0.35,
          pitch: p.pitch ?? -0.18,
          zoom: Math.min(3.2, Math.max(0.45, p.zoom)),
          panX: p.panX ?? 0,
          panY: p.panY ?? 0,
          mode: reduced ? "2d" : p.mode === "2d" ? "2d" : "2.5d",
        };
      }
    }
  } catch { /* ignore */ }
  return { yaw: 0.35, pitch: -0.18, zoom: 0.9, panX: 0, panY: 0, mode: reduced ? "2d" : "2.5d" };
}

export function NeuralMapView({ entries, lang, focusParam, readIds, bookmarks }: Props) {
  const locale = useLocaleContent(lang);
  const pioneerLocale = usePioneerLocale(lang);
  const reduced = useMemo(() => prefersReducedMotion(), []);

  // Storage & User Graph state (migrates legacy keys once, corrupt-one-key safe)
  const [{ initUser, initPrefs, initResetNotice }] = useState(() => {
    migrateLegacyNeuralStorage();
    const u = loadUserNeuralState();
    const p = loadNeuralMapPrefs(reduced);
    return { initUser: u.state, initPrefs: p.prefs, initResetNotice: u.resetNotice || p.resetNotice };
  });
  const [userState, setUserState] = useState<UserNeuralState>(initUser);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => loadPinnedIds());
  const [storageNotice, setStorageNotice] = useState<boolean>(initResetNotice);
  const [quotaNotice, setQuotaNotice] = useState<boolean>(false);
  const [undoSnapshot, setUndoSnapshot] = useState<{ state: UserNeuralState; pins: string[] } | null>(null);

  const keepsakeIds = useMemo(() => new Set(loadKeepsakeItems().map((k) => k.id)), []);
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const [fullCorpusOn, setFullCorpusOn] = useState<boolean>(() => initPrefs.fullCorpusOn);
  const [fullCorpusLoading, setFullCorpusLoading] = useState(false);
  const [extendedShards, setExtendedShards] = useState<ExtendedShardPayload[]>([]);
  const [corpusProgress, setCorpusProgress] = useState<ShardLoadProgress | null>(null);
  const corpusMgrRef = useRef<ExtendedCorpusManager | null>(null);
  const corpusAbortRef = useRef<AbortController | null>(null);

  const baseGraph = useMemo(
    () =>
      buildNeuralGraph({
        entries,
        lang,
        locale,
        pioneerLocale,
        keepsakeIds,
        pinnedIds: pinnedSet,
        userState,
      }),
    [entries, lang, locale, pioneerLocale, keepsakeIds, pinnedSet, userState],
  );

  const initialPersisted = useMemo(() => loadPersistedSettings(), []);
  const [pipeline40kMode, setPipeline40kMode] = useState<boolean>(() => Boolean(initialPersisted.map.pipeline40kMode));
  const [myConnectionsOverlay, setMyConnectionsOverlay] = useState<boolean>(() => Boolean(initialPersisted.map.myConnectionsOverlay));
  const [fullRenderGpu, setFullRenderGpu] = useState<boolean>(() => Boolean(initialPersisted.map.fullRenderGpu));
  const [gpuStatusMsg, setGpuStatusMsg] = useState<string>("");
  const [selectedBoardForMap, setSelectedBoardForMap] = useState<string | null>(() => initialPersisted.map.selectedBoardForMap ?? null);
  const [caseBoards, setCaseBoards] = useState<CaseBoard[]>(() => loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build())));
  const [targetBoardId, setTargetBoardId] = useState<string>(() => initialPersisted.activeCaseBoardId || caseBoards[0]?.id || "");
  const [casePinNotice, setCasePinNotice] = useState<string>("");
  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const [pinToast, setPinToast] = useState<{
    message: string;
    boardId: string;
    prevBoards: CaseBoard[];
    item: Omit<CasePin, "id" | "x" | "y">;
  } | null>(null);
  const [atlasState, setAtlasState] = useState<{ nodes: AtlasNode[]; edges: AtlasEdge[] }>(() => buildRoot40kAtlas());

  useEffect(() => {
    updatePersistedSettings({
      map: {
        ...loadPersistedSettings().map,
        pipeline40kMode,
        myConnectionsOverlay,
        fullRenderGpu,
        selectedBoardForMap,
        focusId: selectedId ?? null,
        zoom: camera.zoom,
      },
    });
  }, [pipeline40kMode, myConnectionsOverlay, fullRenderGpu, selectedBoardForMap]);

  const toggleFullRenderGpu = useCallback(() => {
    if (fullRenderGpu) {
      setFullRenderGpu(false);
      setGpuStatusMsg("Safe Canvas2D hierarchical mode active.");
      return;
    }
    const probe = probeGpuFullRenderCapability();
    if (!probe.capable) {
      setFullRenderGpu(false);
      setGpuStatusMsg(`Safe Canvas2D mode: ${probe.reason}`);
      return;
    }
    setFullRenderGpu(true);
    setGpuStatusMsg(
      probe.lowCoreWarning
        ? `${probe.reason}`
        : `GPU Full Render active (${probe.backend}, watchdog >= ${GPU_WATCHDOG_MIN_FPS} fps).`,
    );
  }, [fullRenderGpu]);

  const handleExpand40kNode = useCallback((nodeId: string) => {
    const parent = atlasState.nodes.find((n) => n.id === nodeId);
    if (!parent) return;
    const realEntries = entries.map((e) => ({
      id: e.id,
      type: e.type,
      ref: e.ayah ? `${e.ayah.surah}:${e.ayah.ayahFrom}` : e.hadith?.references?.[0] ? `${e.hadith.references[0].book} ${e.hadith.references[0].number}` : e.id,
      title: e.title,
      scienceId: e.topicPath[0] || "astronomy",
      grade: e.hadith?.references?.[0]?.grade,
    }));
    setAtlasState((prev) => {
      const res = expandReal40kBranch(parent, realEntries, prev.nodes);
      return { nodes: res.nodes, edges: [...prev.edges, ...res.edges].slice(-1200) };
    });
  }, [atlasState.nodes, entries]);


  const addSelectedNodeToCaseBoard = useCallback((node: NeuralNode) => {
    const chosenId = targetBoardId || caseBoards[0]?.id;
    let updatedBoards = caseBoards;
    if (!chosenId || chosenId === "__new__") {
      const newBoard: CaseBoard = {
        ...STARTER_TEMPLATES[0].build(),
        id: `case-${Date.now()}`,
        title: `${node.label.slice(0, 32)} Study`,
        pins: [],
        wires: [],
        frames: [],
        updatedAt: new Date().toISOString(),
      };
      updatedBoards = [...caseBoards, newBoard];
      const added = addPinsWithDedupe(newBoard, [{
        kind: node.entryType === "hadith" ? "hadith" : node.kind === "entry" ? "ayah" : "personal-note",
        title: node.label,
        subtitle: node.subLabel,
        body: node.subLabel || node.label,
        grade: node.grade as HadithGrade | undefined,
        gradedBy: node.gradedBy,
        sourceRef: {
          kind: node.entryType === "hadith" ? "hadith" : "ayah",
          canonicalKey: node.id,
          grade: node.grade as HadithGrade | undefined,
          gradedBy: node.gradedBy,
        },
        externalUrl: `#/neural?focus=${encodeURIComponent(node.id)}`,
      }]);
      updatedBoards = updatedBoards.map((b) => (b.id === newBoard.id ? added.board : b));
      setTargetBoardId(newBoard.id);
    } else {
      updatedBoards = caseBoards.map((b) => {
        if (b.id !== chosenId) return b;
        return addPinsWithDedupe(b, [{
          kind: node.entryType === "hadith" ? "hadith" : node.kind === "entry" ? "ayah" : "personal-note",
          title: node.label,
          subtitle: node.subLabel,
          body: node.subLabel || node.label,
          grade: node.grade as HadithGrade | undefined,
          gradedBy: node.gradedBy,
          sourceRef: {
            kind: node.entryType === "hadith" ? "hadith" : "ayah",
            canonicalKey: node.id,
            grade: node.grade as HadithGrade | undefined,
            gradedBy: node.gradedBy,
          },
          externalUrl: `#/neural?focus=${encodeURIComponent(node.id)}`,
        }]).board;
      });
    }
    setCaseBoards(updatedBoards);
    saveCaseBoards(updatedBoards);
    setCasePinNotice(`Pinned "${node.label}" to Case Board.`);
  }, [caseBoards, targetBoardId]);

  const graph = useMemo(() => {
    let g = fullCorpusOn && extendedShards.length > 0 ? mergeExtendedShardsIntoGraph(baseGraph, extendedShards) : baseGraph;
    if (!pipeline40kMode && !myConnectionsOverlay && !selectedBoardForMap) return g;

    const nodes = [...g.nodes];
    const edges = [...g.edges];
    const nodeMap = new Map(g.nodeMap);
    const neighbors = new Map(g.neighbors);

    const pushAtlas = (atlasNodes: AtlasNode[], atlasEdges: AtlasEdge[]) => {
      for (const an of atlasNodes) {
        if (nodeMap.has(an.id)) continue;
        const nn: NeuralNode = {
          id: an.id,
          rawId: an.id,
          kind: an.tier === "user-pin" ? "user" : "entry",
          entryType: an.tier === "hadith" ? "hadith" : undefined,
          label: an.label,
          subLabel: an.tier.toUpperCase(),
          scienceId: "astronomy",
          x: an.x,
          y: an.y,
          z: 0,
          radius: an.tier === "book" || an.tier === "surah" ? 8 : 5,
          isPinned: Boolean(an.isUserOverlay),
          grade: an.grade,
        };
        nodes.push(nn);
        nodeMap.set(nn.id, nn);
        if (!neighbors.has(nn.id)) neighbors.set(nn.id, new Set());
      }
      for (const ae of atlasEdges) {
        if (!nodeMap.has(ae.from) || !nodeMap.has(ae.to)) continue;
        edges.push({ id: ae.id, from: ae.from, to: ae.to, kind: ae.kind === "personal" ? "user" : ae.kind === "fact" ? "taxonomy" : "related" });
        if (!neighbors.has(ae.from)) neighbors.set(ae.from, new Set());
        if (!neighbors.has(ae.to)) neighbors.set(ae.to, new Set());
        neighbors.get(ae.from)!.add(ae.to);
        neighbors.get(ae.to)!.add(ae.from);
      }
    };

    if (pipeline40kMode) {
      pushAtlas(atlasState.nodes.slice(0, MAX_ACTIVE_ATLAS_NODES), atlasState.edges);
    }
    if (selectedBoardForMap) {
      const board = caseBoards.find((b) => b.id === selectedBoardForMap);
      if (board) {
        const bg = boardToAtlasGraph(board, true);
        pushAtlas(bg.nodes, bg.edges);
      }
    } else if (myConnectionsOverlay) {
      for (const board of caseBoards) {
        const bg = boardToAtlasGraph(board, false);
        pushAtlas(bg.nodes, bg.edges);
      }
    }
    return { ...g, nodes, edges, nodeMap, neighbors };
  }, [baseGraph, fullCorpusOn, extendedShards, pipeline40kMode, myConnectionsOverlay, selectedBoardForMap, atlasState, caseBoards]);

  const startFullCorpusLoad = useCallback(() => {
    corpusAbortRef.current?.abort();
    const ac = new AbortController();
    corpusAbortRef.current = ac;
    if (!corpusMgrRef.current) corpusMgrRef.current = new ExtendedCorpusManager();
    const scienceIds = taxonomy.sciences.map((s) => s.id);
    setFullCorpusLoading(true);
    setCorpusProgress({ loaded: 0, attempted: 0, total: scienceIds.length, nodesLoaded: 0, failed: [], done: false });

    corpusMgrRef.current
      .loadShardsProgressively(scienceIds, {
        signal: ac.signal,
        onProgress: (p) => {
          setCorpusProgress(p);
        },
      })
      .then((res) => {
        if (ac.signal.aborted) return;
        setExtendedShards(res.shards);
        setFullCorpusLoading(false);
      })
      .catch(() => {
        if (!ac.signal.aborted) setFullCorpusLoading(false);
      });
  }, []);

  const stopFullCorpusLoad = useCallback(() => {
    corpusAbortRef.current?.abort();
    corpusAbortRef.current = null;
    setFullCorpusLoading(false);
  }, []);

  const toggleFullCorpus = useCallback(() => {
    if (fullCorpusOn) {
      stopFullCorpusLoad();
      setFullCorpusOn(false);
      setExtendedShards([]);
      setCorpusProgress(null);
    } else {
      setFullCorpusOn(true);
      startFullCorpusLoad();
    }
  }, [fullCorpusOn, startFullCorpusLoad, stopFullCorpusLoad]);

  useEffect(() => () => corpusAbortRef.current?.abort(), []);

  // Loading Screen state (2.0s floor / 3.0s ceiling, 0ms on repeat/reduced-motion)
  const [introDone, setIntroDone] = useState<boolean>(() => {
    if (reduced) return true;
    try { return sessionStorage.getItem(MAP_SEEN_SESSION_KEY) === "1"; } catch { return false; }
  });
  const [introStage, setIntroStage] = useState<0 | 1 | 2>(0);
  const [stillLoading, setStillLoading] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  // UI & Filter state (durable via localStorage sci-qh-neural-prefs)
  const [listView, setListView] = useState(false);
  const [filter, setFilter] = useState<NeuralFilter>(() => initPrefs.filter as NeuralFilter);
  const [scienceFilter, setScienceFilter] = useState(() => initPrefs.scienceFilter);
  const [query, setQuery] = useState("");
  const [focusMode, setFocusMode] = useState(() => initPrefs.focusMode);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const fsFilterBtnRef = useRef<HTMLButtonElement>(null);
  const [showLegend, setShowLegend] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    if (!pipeline40kMode || !selectedId) return;
    const isAtlas = atlasState.nodes.some((n) => n.id === selectedId);
    const hasChild = atlasState.nodes.some((n) => n.parentId === selectedId);
    if (isAtlas && !hasChild) {
      handleExpand40kNode(selectedId);
    }
  }, [pipeline40kMode, selectedId, atlasState.nodes, handleExpand40kNode]);
  const [camera, setCamera] = useState<NeuralCamera>(() => initPrefs.camera);

  // Modals: Add/Edit Node, Share Pack, Import Preview
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [nodeTitleInput, setNodeTitleInput] = useState("");
  const [nodeNoteInput, setNodeNoteInput] = useState("");
  const [nodeTargetId, setNodeTargetId] = useState<string>(() => graph.nodes.find((n) => n.kind === "entry")?.id ?? "");
  const [nodeTitleError, setNodeTitleError] = useState<string | null>(null);

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [includeBookmarks, setIncludeBookmarks] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrOverCap, setQrOverCap] = useState(false);

  const [importPreview, setImportPreview] = useState<NeuralImportPreview | null>(null);
  const [importMode, setImportMode] = useState<ImportMode>("merge");
  const [conflictPolicy, setConflictPolicy] = useState<ConflictPolicy>("keep-both");

  // Auto-degrade performance tier (0 = full glow, 1 = flat circles, 2 = 2D + taxonomy only)
  const [degradeLevel, setDegradeLevel] = useState<0 | 1 | 2>(0);
  const slowFramesRef = useRef(0);

  const [motionEnabled, setMotionEnabled] = useState<boolean>(() => initPrefs.motionEnabled);
  const [backdropEnabled, setBackdropEnabled] = useState<boolean>(() => initPrefs.backdropEnabled);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [cssFullscreen, setCssFullscreen] = useState<boolean>(false);
  const [stageVisible, setStageVisible] = useState<boolean>(true);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const introCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const projectedRef = useRef<ProjectedNode[]>([]);
  const spritesRef = useRef<Record<string, HTMLCanvasElement> | null>(null);
  const lowCompositing = useMemo(() => isTauriLinux(), []);
  const viewportSizeRef = useRef<{ width: number; height: number }>({ width: 800, height: 600 });
  const lastTapRef = useRef<TapRecord | null>(null);
  const gestureRef = useRef(createPointerGestureState());

  const markIntroComplete = useCallback(() => {
    try { sessionStorage.setItem(MAP_SEEN_SESSION_KEY, "1"); } catch { /* ignore */ }
    setIntroDone(true);
    setLiveAnnouncement(t(lang, "neuralMapReady"));
    setTimeout(() => searchInputRef.current?.focus(), 20);
  }, [lang]);

  // Intro animation timer (2.0s floor, 3.0s ceiling, pauses on visibilitychange)
  useEffect(() => {
    if (introDone) return;
    let elapsed = 0;
    let lastTs = performance.now();
    let raf = 0;
    let hidden = document.hidden;

    const onVis = () => {
      hidden = document.hidden;
      lastTs = performance.now();
    };
    document.addEventListener("visibilitychange", onVis);

    const tick = (now: number) => {
      if (!hidden) {
        elapsed += Math.min(100, now - lastTs);
      }
      lastTs = now;
      if (elapsed < 600) setIntroStage(0);
      else if (elapsed < 1350) setIntroStage(1);
      else setIntroStage(2);

      // Draw intro synapse growth
      const ic = introCanvasRef.current;
      if (ic) {
        const ctx = ic.getContext("2d");
        const w = ic.width;
        const h = ic.height;
        if (ctx) {
          ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--bg-obsidian").trim() || "#0a0a0c";
          ctx.fillRect(0, 0, w, h);
          const cx = w / 2;
          const cy = h / 2;
          const prog = Math.min(1, elapsed / 2000);
          // Central seed glow
          const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 36 + prog * 28);
          grad.addColorStop(0, "rgba(212, 175, 55, 0.95)");
          grad.addColorStop(1, "rgba(212, 175, 55, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(cx, cy, 60, 0, Math.PI * 2);
          ctx.fill();

          // 12 branching axons
          const branchProg = Math.max(0, Math.min(1, (elapsed - 350) / 950));
          const bloomProg = Math.max(0, Math.min(1, (elapsed - 1150) / 850));
          for (let i = 0; i < 12; i++) {
            const ang = (i / 12) * Math.PI * 2 - Math.PI / 2;
            const len = Math.min(w, h) * 0.34 * branchProg;
            const ex = cx + Math.cos(ang) * len;
            const ey = cy + Math.sin(ang) * len;
            const rootStyle = getComputedStyle(document.documentElement);
            const axonColor = rootStyle.getPropertyValue("--gold-champagne").trim() || "#c9a962";
            const bloomColor = rootStyle.getPropertyValue("--gold-brushed").trim() || "#d4af37";
            ctx.strokeStyle = axonColor;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.quadraticCurveTo(cx + Math.cos(ang + 0.25) * len * 0.5, cy + Math.sin(ang + 0.25) * len * 0.5, ex, ey);
            ctx.stroke();
            if (bloomProg > 0) {
              ctx.fillStyle = bloomColor;
              ctx.beginPath();
              ctx.arc(ex, ey, 3.5 * bloomProg, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      if (elapsed >= 2000 && entries.length > 0) {
        markIntroComplete();
        return;
      }
      if (elapsed >= 3000) {
        setStillLoading(true);
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
      try { sessionStorage.setItem(MAP_SEEN_SESSION_KEY, "1"); } catch { /* ignore */ }
    };
  }, [introDone, entries.length, markIntroComplete]);

  // Handle focusParam deep link (#/map?focus=...) or QR ?pack= import
  useEffect(() => {
    if (!focusParam) return;
    const match =
      graph.nodeMap.get(focusParam) ??
      graph.nodeMap.get(`entry:${focusParam}`) ??
      graph.nodeMap.get(`pioneer:${focusParam}`) ??
      graph.nodeMap.get(`sci:${focusParam}`);
    if (match) {
      setSelectedId(match.id);
      setCamera((prev) => ({ ...prev, zoom: Math.max(prev.zoom, 1.65), panX: 0, panY: 0 }));
    }
  }, [focusParam, graph.nodeMap]);

  useEffect(() => {
    try {
      const hash = window.location.hash;
      const qIdx = hash.indexOf("?");
      if (qIdx !== -1) {
        const params = new URLSearchParams(hash.slice(qIdx + 1));
        const packToken = params.get("pack");
        if (packToken) {
          const validIds = new Set(graph.nodeMap.keys());
          const existingIds = new Set(userState.nodes.map((n) => n.id));
          setImportPreview(decodeNeuralQrToken(packToken, validIds, existingIds));
        }
      }
    } catch { /* ignore */ }
    // Run once on mount for deep-linked QR pack
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hydrate user nodes from IndexedDB if localStorage was empty
  useEffect(() => {
    hydrateUserNeuralStateFromIdb().then((idbState) => {
      if (idbState && idbState.nodes.length > 0) {
        setUserState((prev) => (prev.nodes.length === 0 ? idbState : prev));
      }
    }).catch(() => undefined);
  }, []);

  // Resume Load Full Corpus automatically if user left it ON before closing
  useEffect(() => {
    if (initPrefs.fullCorpusOn) {
      startFullCorpusLoad();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced write-through for durable Neural Map prefs + immediate flush on visibilitychange/pagehide
  const latestPersistRef = useRef({
    prefs: {
      motionEnabled,
      backdropEnabled,
      fullCorpusOn,
      filter,
      scienceFilter,
      focusMode,
      camera,
    },
    userState,
    pinnedIds,
  });
  latestPersistRef.current = {
    prefs: { motionEnabled, backdropEnabled, fullCorpusOn, filter, scienceFilter, focusMode, camera },
    userState,
    pinnedIds,
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!saveNeuralMapPrefs(latestPersistRef.current.prefs)) setQuotaNotice(true);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [motionEnabled, backdropEnabled, fullCorpusOn, filter, scienceFilter, focusMode, camera]);

  useEffect(() => {
    const flushAll = () => {
      const snap = latestPersistRef.current;
      const ok1 = saveNeuralMapPrefs(snap.prefs);
      const ok2 = saveUserNeuralState(snap.userState);
      const ok3 = savePinnedIds(snap.pinnedIds);
      if (!ok1 || !ok2 || !ok3) setQuotaNotice(true);
    };
    const onVis = () => {
      if (document.hidden) flushAll();
    };
    window.addEventListener("pagehide", flushAll);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      flushAll();
      window.removeEventListener("pagehide", flushAll);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Debounced ARIA live selection announcement
  useEffect(() => {
    if (!selectedId) return;
    const n = graph.nodeMap.get(selectedId);
    if (!n) return;
    const timer = window.setTimeout(() => {
      const deg = graph.neighbors.get(n.id)?.size ?? 0;
      setLiveAnnouncement(`${n.label} — ${t(lang, "neuralMapConnections", { n: deg })}`);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [selectedId, graph, lang]);

  // Sync native fullscreenchange and orientationchange (re-center/clamp pan)
  useEffect(() => {
    const reclamp = () => {
      const el = canvasRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        viewportSizeRef.current = { width: rect.width, height: rect.height };
        setCamera((c) => clampPanToViewport(c, rect.width, rect.height));
      }
    };
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active || cssFullscreen);
      window.requestAnimationFrame(reclamp);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("orientationchange", reclamp);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("orientationchange", reclamp);
    };
  }, [cssFullscreen]);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      setCssFullscreen(false);
      setIsFullscreen(false);
      return;
    }
    const el = stageRef.current;
    if (el && typeof el.requestFullscreen === "function") {
      el.requestFullscreen()
        .then(() => {
          setCssFullscreen(false);
          setIsFullscreen(true);
        })
        .catch(() => {
          setCssFullscreen(true);
          setIsFullscreen(true);
        });
    } else {
      setCssFullscreen(true);
      setIsFullscreen(true);
    }
  }, [isFullscreen]);

  // Pause oscillation when stage is off-screen
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entriesList) => {
        setStageVisible(entriesList[0]?.isIntersecting ?? true);
      },
      { threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [introDone, listView]);

  // Non-passive wheel + touch/gesture listeners so wheel/pinch ONLY zoom canvas (never scroll/zoom page)
  useEffect(() => {
    if (!introDone || listView) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = canvas.getBoundingClientRect();
      viewportSizeRef.current = { width: rect.width, height: rect.height };
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setCamera((prev) => applyWheelZoom(prev, e.deltaY, cx, cy, rect.width, rect.height));
      setShowHint(false);
    };
    const preventTouch = (e: Event) => {
      e.preventDefault();
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    canvas.addEventListener("touchmove", preventTouch, { passive: false });
    canvas.addEventListener("gesturestart", preventTouch, { passive: false });
    canvas.addEventListener("gesturechange", preventTouch, { passive: false });
    return () => {
      canvas.removeEventListener("wheel", handleWheel);
      canvas.removeEventListener("touchmove", preventTouch);
      canvas.removeEventListener("gesturestart", preventTouch);
      canvas.removeEventListener("gesturechange", preventTouch);
    };
  }, [introDone, listView]);

  // Canvas render loop (with rhythmic per-node oscillation when enabled & visible)
  useEffect(() => {
    if (!introDone || listView) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!spritesRef.current) spritesRef.current = createGlowSprites();

    let rafId = 0;
    // Keep oscillation alive even under degradeLevel 2 (we shed node/edge/label density instead of freezing motion)
    const oscActive = motionEnabled && !reduced && stageVisible;

    const drawFrame = (nowMs = performance.now()) => {
      const t0 = performance.now();
      const dpr = lowCompositing ? 1 : Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(300, Math.floor(rect.height));
      viewportSizeRef.current = { width: w, height: h };
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      if (backdropEnabled && !lowCompositing) {
        ctx.clearRect(0, 0, w, h);
      } else {
        ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--bg-obsidian").trim() || "#0a0a0c";
        ctx.fillRect(0, 0, w, h);
      }

      const effectiveCam = clampPanToViewport(camera, w, h);
      const frame = projectAndCullFrame(graph, effectiveCam, { width: w, height: h }, {
        filter,
        scienceFilter,
        query,
        selectedId,
        focusMode,
        timeMs: nowMs,
        oscillationEnabled: oscActive,
        maxNodes: degradeLevel === 2 ? 150 : degradeLevel === 1 ? 220 : 300,
        maxEdges: degradeLevel === 2 ? 160 : degradeLevel === 1 ? 260 : 400,
        maxLabels: degradeLevel === 2 ? 18 : degradeLevel === 1 ? 28 : 40,
      });
      projectedRef.current = frame.projected;

      const focusNeighbors = selectedId ? graph.neighbors.get(selectedId) : undefined;

      // Draw edges
      for (const e of frame.edges) {
        if (degradeLevel >= 2 && e.kind !== "taxonomy") continue;
        const a = frame.projectedMap.get(e.from);
        const b = frame.projectedMap.get(e.to);
        if (!a || !b) continue;
        const isFocusEdge =
          !focusMode ||
          !selectedId ||
          e.from === selectedId ||
          e.to === selectedId;
        ctx.save();
        ctx.globalAlpha = isFocusEdge ? (e.kind === "taxonomy" ? 0.28 : 0.55) : 0.06;
        if (e.kind === "pioneer") {
          ctx.strokeStyle = "#5ec2d6";
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.2;
        } else if (e.kind === "related") {
          ctx.strokeStyle = "#e5a93c";
          ctx.setLineDash([2, 4]);
          ctx.lineWidth = 1.0;
        } else if (e.kind === "keepsake") {
          ctx.strokeStyle = "#d88c9a";
          ctx.lineWidth = 1.4;
        } else if (e.kind === "user") {
          ctx.strokeStyle = "#c87fd8";
          ctx.lineWidth = 1.6;
        } else {
          ctx.strokeStyle = "#c9a962";
          ctx.lineWidth = 1.2;
        }
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        const mx = (a.sx + b.sx) * 0.5 + (b.sy - a.sy) * 0.06;
        const my = (a.sy + b.sy) * 0.5 - (b.sx - a.sx) * 0.06;
        ctx.quadraticCurveTo(mx, my, b.sx, b.sy);
        ctx.stroke();
        ctx.restore();
      }

      // Draw nodes with sprites + distinct non-hue shapes
      const sprites = spritesRef.current!;
      for (const p of frame.projected) {
        const n = p.node;
        const dimmed =
          focusMode &&
          selectedId &&
          n.id !== selectedId &&
          !focusNeighbors?.has(n.id);
        ctx.save();
        ctx.globalAlpha = dimmed ? 0.14 : 0.96;

        const spriteKey =
          n.kind === "science" ? "science"
            : n.kind === "pioneer" ? "pioneer"
              : n.kind === "user" ? "user"
                : n.isKeepsake ? "keepsake"
                  : n.isGem ? "gem"
                    : n.entryType === "hadith" ? "hadith"
                      : n.kind === "topic" ? "topic" : "ayah";

        if (degradeLevel === 0 && sprites[spriteKey]) {
          const prevAlpha = ctx.globalAlpha;
          ctx.globalAlpha = prevAlpha * p.glowAlpha;
          const sSize = p.r * 4.4;
          ctx.drawImage(sprites[spriteKey], p.sx - sSize / 2, p.sy - sSize / 2, sSize, sSize);
          ctx.globalAlpha = prevAlpha;
        }

        const color =
          spriteKey === "pioneer" ? "#5ec2d6"
            : spriteKey === "user" ? "#c87fd8"
              : spriteKey === "keepsake" ? "#e69aa7"
                : spriteKey === "gem" ? "#ffb84d"
                  : spriteKey === "hadith" ? "#5fd3a6"
                    : spriteKey === "science" ? "#f5d97e" : "#d4af37";
        ctx.fillStyle = color;

        if (n.kind === "entry" && n.entryType === "hadith") {
          // Diamond
          ctx.beginPath();
          ctx.moveTo(p.sx, p.sy - p.r);
          ctx.lineTo(p.sx + p.r, p.sy);
          ctx.lineTo(p.sx, p.sy + p.r);
          ctx.lineTo(p.sx - p.r, p.sy);
          ctx.closePath();
          ctx.fill();
        } else if (n.kind === "pioneer") {
          // Hexagon
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const ang = (k / 6) * Math.PI * 2;
            const px = p.sx + Math.cos(ang) * p.r;
            const py = p.sy + Math.sin(ang) * p.r;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
        } else if (n.kind === "user") {
          // Square
          ctx.fillRect(p.sx - p.r, p.sy - p.r, p.r * 2, p.r * 2);
        } else {
          // Circle + optional outer ring for Gem/Selected
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, p.r, 0, Math.PI * 2);
          ctx.fill();
          if (n.isGem || n.isPinned || n.id === selectedId) {
            ctx.strokeStyle = n.id === selectedId ? "#ffffff" : "#ffb84d";
            ctx.lineWidth = n.id === selectedId ? 2 : 1.2;
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, p.r + 3.2, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // Draw culled high-contrast labels (strictly selected + direct neighbours in Focus mode)
      const allowedFocusLabels = focusLabelSet(graph, selectedId, focusMode);
      ctx.font = `500 11px Inter, Vazirmatn, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.direction = isRtl(lang) ? "rtl" : "ltr";
      for (const p of frame.labels) {
        if (!isLabelVisibleInFocus(p.node.id, allowedFocusLabels)) continue;
        const text = p.node.label.length > 26 ? `${p.node.label.slice(0, 25)}…` : p.node.label;
        const tw = ctx.measureText(text).width;
        const lx = p.baseSx + p.r + 6;
        const ly = p.baseSy;
        ctx.fillStyle = "rgba(10, 10, 12, 0.88)";
        ctx.fillRect(lx - 4, ly - 9, tw + 8, 18);
        ctx.fillStyle = p.node.id === selectedId ? "#ffffff" : "#f4ece0";
        ctx.fillText(text, lx, ly);
      }

      ctx.restore();
      const dt = performance.now() - t0;
      const frameBudgetMs = fullRenderGpu ? 1000 / GPU_WATCHDOG_MIN_FPS : 24;
      if (dt > frameBudgetMs) {
        slowFramesRef.current++;
        if (slowFramesRef.current >= 3) {
          slowFramesRef.current = 0;
          setDegradeLevel((lvl) => (lvl < 2 ? ((lvl + 1) as 0 | 1 | 2) : lvl));
          if (fullRenderGpu) {
            setFullRenderGpu(false);
            setGpuStatusMsg(`GPU watchdog (<${GPU_WATCHDOG_MIN_FPS} fps): fell back to safe hierarchical mode.`);
          }
        }
      } else {
        slowFramesRef.current = 0;
      }
    };

    drawFrame(performance.now());
    const ro = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        viewportSizeRef.current = { width: rect.width, height: rect.height };
        setCamera((c) => clampPanToViewport(c, rect.width, rect.height));
      }
      drawFrame(performance.now());
    });
    ro.observe(canvas);

    const loop = (ts: number) => {
      if (!document.hidden && oscActive) {
        drawFrame(ts);
      }
      if (oscActive) {
        rafId = requestAnimationFrame(loop);
      }
    };
    if (oscActive) {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [introDone, listView, graph, camera, filter, scienceFilter, query, selectedId, focusMode, lang, degradeLevel, motionEnabled, reduced, stageVisible, backdropEnabled, lowCompositing, isFullscreen]);

  const selectedNode: NeuralNode | null = selectedId ? (graph.nodeMap.get(selectedId) ?? null) : null;
  const selectedNeighbors = useMemo(() => {
    if (!selectedNode) return [];
    const ids = graph.neighbors.get(selectedNode.id);
    if (!ids) return [];
    return [...ids]
      .map((id) => graph.nodeMap.get(id))
      .filter((n): n is NeuralNode => Boolean(n))
      .slice(0, 12);
  }, [selectedNode, graph]);

  const filteredListNodes = useMemo(
    () =>
      graph.nodes
        .filter((n) => matchesFilter(n, filter, scienceFilter, query))
        .slice(0, 120),
    [graph.nodes, filter, scienceFilter, query],
  );

  const togglePin = (nodeId: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(nodeId)
        ? prev.filter((x) => x !== nodeId)
        : prev.length < MAX_PINS
          ? [...prev, nodeId]
          : prev;
      savePinnedIds(next);
      return next;
    });
  };

  const openAddNodeModal = (prefillTargetId?: string, editNode?: NeuralNode) => {
    setEditingNodeId(editNode ? editNode.id : null);
    setNodeTitleInput(editNode ? editNode.label : "");
    setNodeNoteInput(editNode ? (editNode.note ?? "") : "");
    if (prefillTargetId) setNodeTargetId(prefillTargetId);
    else if (!nodeTargetId && graph.nodes[0]) setNodeTargetId(graph.nodes[0].id);
    setNodeTitleError(null);
    setNodeModalOpen(true);
  };

  const handleSaveCustomNode = () => {
    const check = validateNodeTitle(nodeTitleInput);
    if (!check.ok) {
      setNodeTitleError(t(lang, check.errorKey ?? "neuralMapNameErrorEmpty"));
      return;
    }
    const cleanNote = sanitizePlainText(nodeNoteInput, 240);
    setUserState((prev) => {
      let next: UserNeuralState;
      if (editingNodeId) {
        next = {
          nodes: prev.nodes.map((n) =>
            n.id === editingNodeId ? { ...n, label: check.value, note: cleanNote } : n,
          ),
          edges: prev.edges,
        };
      } else {
        const existing = new Set(prev.nodes.map((n) => n.id));
        const id = makeUserNodeId(check.value, existing);
        const target = nodeTargetId ? [nodeTargetId] : [];
        next = {
          nodes: [...prev.nodes, { id, label: check.value, note: cleanNote, targetIds: target, createdAt: Date.now() }],
          edges: target.length > 0 ? [...prev.edges, { id: `ue:${id}->${target[0]}`, from: id, to: target[0] }] : prev.edges,
        };
        setSelectedId(id);
      }
      if (!saveUserNeuralState(next)) setStorageNotice(true);
      return next;
    });
    setNodeModalOpen(false);
    setShowHint(false);
  };

  const handleDeleteCustomNode = (nodeId: string) => {
    setUserState((prev) => {
      const next: UserNeuralState = {
        nodes: prev.nodes.filter((n) => n.id !== nodeId),
        edges: prev.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
      };
      saveUserNeuralState(next);
      return next;
    });
    if (selectedId === nodeId) setSelectedId(null);
  };

  const openShareModal = async () => {
    setShareModalOpen(true);
    const pkg = buildNeuralSharePackage(userState, pinnedIds, { includeBookmarks });
    const qrRes = encodeNeuralQrPayload(pkg, window.location.origin);
    if ("overCap" in qrRes) {
      setQrOverCap(true);
      setQrDataUrl(null);
    } else {
      setQrOverCap(false);
      setQrDataUrl(await generateNeuralQrDataUrl(qrRes.url));
    }
  };

  useEffect(() => {
    if (!shareModalOpen) return;
    const pkg = buildNeuralSharePackage(userState, pinnedIds, { includeBookmarks });
    const qrRes = encodeNeuralQrPayload(pkg, window.location.origin);
    if ("overCap" in qrRes) {
      setQrOverCap(true);
      setQrDataUrl(null);
    } else {
      setQrOverCap(false);
      generateNeuralQrDataUrl(qrRes.url).then(setQrDataUrl).catch(() => setQrDataUrl(null));
    }
  }, [includeBookmarks, shareModalOpen, userState, pinnedIds]);

  // Canvas pointer/touch handlers (multi-pointer pinch + single-pointer drag/rotate)
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    handleGesturePointerDown(gestureRef.current, e.pointerId, e.clientX, e.clientY);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!gestureRef.current.pointers.has(e.pointerId)) return;
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect() ?? {
      left: 0,
      top: 0,
      width: viewportSizeRef.current.width,
      height: viewportSizeRef.current.height,
    };
    viewportSizeRef.current = { width: rect.width, height: rect.height };
    setCamera((prev) => {
      const res = handleGesturePointerMove(
        gestureRef.current,
        e.pointerId,
        e.clientX,
        e.clientY,
        prev,
        rect,
        e.shiftKey,
      );
      if (res.moved) setShowHint(false);
      return res.camera;
    });
  };

  const openNodeInApp = useCallback((node: NeuralNode) => {
    if (node.href) {
      window.location.hash = node.href;
    } else if (node.kind === "user") {
      openAddNodeModal(undefined, node);
    }
  }, []);

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
    const { wasTap } = handleGesturePointerUp(gestureRef.current, e.pointerId);
    if (wasTap && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const hit = hitTestProjected(projectedRef.current, e.clientX - rect.left, e.clientY - rect.top, 30);
      setShowHint(false);
      if (hit) {
        setSelectedId(hit.node.id);
        const tap: TapRecord = { nodeId: hit.node.id, ts: Date.now(), x: e.clientX, y: e.clientY };
        if (isDoubleTapHit(lastTapRef.current, tap)) {
          lastTapRef.current = null;
          openNodeInApp(hit.node);
        } else {
          lastTapRef.current = tap;
        }
      } else {
        setSelectedId(null);
        lastTapRef.current = null;
      }
    }
  };

  const activeFilterCount =
    (filter !== "all" ? 1 : 0) +
    (scienceFilter !== "all" ? 1 : 0) +
    (query.trim() ? 1 : 0) +
    (focusMode ? 1 : 0);

  const clearFilters = useCallback(() => {
    setFilter("all");
    setScienceFilter("all");
    setQuery("");
    setFocusMode(false);
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    requestAnimationFrame(() => {
      (isFullscreen ? fsFilterBtnRef.current : filterBtnRef.current)?.focus();
    });
  }, [isFullscreen]);

  useEffect(() => {
    const onWinKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!introDone) { markIntroComplete(); return; }
      if (nodeModalOpen) { setNodeModalOpen(false); return; }
      if (shareModalOpen) { setShareModalOpen(false); return; }
      if (importPreview) { setImportPreview(null); return; }
      if (drawerOpen) { closeDrawer(); return; }
      if (selectedId) { setSelectedId(null); return; }
      if (cssFullscreen) { setCssFullscreen(false); setIsFullscreen(false); return; }
      if (focusMode) { setFocusMode(false); }
    };
    window.addEventListener("keydown", onWinKey);
    return () => window.removeEventListener("keydown", onWinKey);
  }, [introDone, nodeModalOpen, shareModalOpen, importPreview, drawerOpen, selectedId, cssFullscreen, focusMode, closeDrawer, markIntroComplete]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      if (!introDone) { markIntroComplete(); return; }
      if (nodeModalOpen) { setNodeModalOpen(false); return; }
      if (shareModalOpen) { setShareModalOpen(false); return; }
      if (importPreview) { setImportPreview(null); return; }
      if (drawerOpen) { closeDrawer(); return; }
      if (selectedId) { setSelectedId(null); return; }
      if (cssFullscreen) { setCssFullscreen(false); setIsFullscreen(false); return; }
      if (focusMode) { setFocusMode(false); return; }
    }
    if (e.key === "Enter" && e.target === canvasRef.current) {
      e.preventDefault();
      if (selectedId) {
        const current = graph.nodeMap.get(selectedId);
        if (current) openNodeInApp(current);
      } else if (projectedRef.current[0]) {
        setSelectedId(projectedRef.current[0].node.id);
      }
      return;
    }
    if (e.key === "+" || e.key === "=") setCamera((c) => applyCenterZoom(c, 1.15, viewportSizeRef.current.width, viewportSizeRef.current.height));
    if (e.key === "-") setCamera((c) => applyCenterZoom(c, 0.85, viewportSizeRef.current.width, viewportSizeRef.current.height));
    if (e.key === "0") setCamera(createDefaultCamera(reduced));
  };

  const tonightWonder = useMemo(() => tonightThreePicks(entries, bookmarks, readIds)[0], [entries, bookmarks, readIds]);

  return (
    <section className="neural-view" aria-label={t(lang, "neuralMapTitle")} onKeyDown={onKeyDown}>
      <div className="sr-only" aria-live="polite">{liveAnnouncement}</div>

      {!introDone && (
        <div className="neural-intro" role="dialog" aria-label={t(lang, "neuralMapTitle")}>
          <button
            type="button"
            className="btn-outline-gold neural-intro__skip"
            onClick={markIntroComplete}
          >
            {t(lang, "neuralMapSkip")}
          </button>
          <canvas ref={introCanvasRef} width={360} height={260} className="neural-intro__canvas" aria-hidden="true" />
          <p className="neural-intro__stage">
            {stillLoading
              ? t(lang, "neuralMapStillLoading")
              : introStage === 0
                ? t(lang, "neuralMapLoadingStage1")
                : introStage === 1
                  ? t(lang, "neuralMapLoadingStage2")
                  : t(lang, "neuralMapLoadingStage3")}
          </p>
          {stillLoading && (
            <button
              type="button"
              className="btn-gold"
              onClick={() => { setListView(true); markIntroComplete(); }}
            >
              {t(lang, "neuralMapOpenList")}
            </button>
          )}
        </div>
      )}

      {/* Compact Payoff-First Topbar (44px mobile / 48px desktop) */}
      <div className="neural-topbar" role="toolbar" aria-label={t(lang, "neuralMapTitle")}>
        <a className="chip neural-target-btn" href={href.home} aria-label={t(lang, "navHome")}>
          <span aria-hidden="true">{isRtl(lang) ? "→" : "←"}</span>
          <span className="neural-desktop-only">{t(lang, "navHome")}</span>
        </a>

        <div className={`neural-topbar__search${mobileSearchOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className="chip neural-target-btn neural-mobile-only"
            aria-expanded={mobileSearchOpen}
            aria-label={t(lang, "neuralMapSearchPlaceholder")}
            onClick={() => {
              setMobileSearchOpen((v) => !v);
              requestAnimationFrame(() => searchInputRef.current?.focus());
            }}
          >
            <UiIcon name="search" size={16} />
          </button>
          <input
            ref={searchInputRef}
            type="search"
            className="neural-topbar__input"
            value={query}
            placeholder={t(lang, "neuralMapSearchPlaceholder")}
            aria-label={t(lang, "neuralMapSearchPlaceholder")}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <button
          ref={filterBtnRef}
          type="button"
          className={`chip neural-target-btn${drawerOpen || activeFilterCount > 0 ? " is-active" : ""}`}
          aria-expanded={drawerOpen}
          aria-controls="neural-filters-drawer"
          onClick={() => (drawerOpen ? closeDrawer() : setDrawerOpen(true))}
        >
          <span aria-hidden="true">☰</span>
          <span>
            {t(lang, "neuralMapFilters")}
            {activeFilterCount > 0 ? ` (${fmtNum(lang, activeFilterCount)})` : ""}
          </span>
        </button>

        {activeFilterCount > 0 && (
          <button
            type="button"
            className="chip neural-target-btn"
            onClick={clearFilters}
          >
            × {t(lang, "neuralMapClearFilters")}
          </button>
        )}

        <button
          type="button"
          className={`chip neural-target-btn${listView ? " is-active" : ""}`}
          aria-pressed={listView}
          onClick={() => setListView((v) => !v)}
        >
          {listView ? t(lang, "neuralMapCanvasToggle") : t(lang, "neuralMapListToggle")}
        </button>

        <button
          type="button"
          className="chip neural-target-btn neural-desktop-only is-active"
          onClick={() => openAddNodeModal(selectedNode?.id)}
        >
          + {t(lang, "neuralMapAddNode")}
        </button>


      </div>

      {storageNotice && (
        <div className="panel pending-note" role="status">{t(lang, "neuralMapStorageResetNotice")}</div>
      )}
      {quotaNotice && (
        <div className="panel pending-note" role="status">{t(lang, "neuralMapStorageQuotaNotice")}</div>
      )}

      {undoSnapshot && (
        <div className="panel tonight-deck__head">
          <button
            type="button"
            className="chip is-active"
            onClick={() => {
              setUserState(undoSnapshot.state);
              setPinnedIds(undoSnapshot.pins);
              saveUserNeuralState(undoSnapshot.state);
              savePinnedIds(undoSnapshot.pins);
              setUndoSnapshot(null);
            }}
          >
            {t(lang, "neuralMapUndoImport")}
          </button>
        </div>
      )}

      {/* Main Canvas Stage (always mounted so native fullscreen persists across List/Canvas & Modals) */}
      <div ref={stageRef} className={`neural-stage${cssFullscreen ? " is-css-fullscreen" : ""}`}>
        {listView ? (
          <div className="panel neural-list-view neural-list-view--in-stage" role="region" aria-label={t(lang, "neuralMapListToggle")} onPointerDown={(e) => e.stopPropagation()}>
            <div className="tonight-deck__head">
              <span className="science-box__label">{t(lang, "neuralMapListToggle")} ({fmtNum(lang, filteredListNodes.length)})</span>
              <div className="tonight-deck__actions">
                <button type="button" className="chip neural-target-btn is-active" onClick={() => setListView(false)}>
                  {t(lang, "neuralMapCanvasToggle")}
                </button>
                {isFullscreen && (
                  <button type="button" className="chip neural-target-btn" onClick={toggleFullscreen}>
                    × {t(lang, "neuralMapFullscreenExit")}
                  </button>
                )}
              </div>
            </div>
            <ul className="pioneer-list">
              {filteredListNodes.map((n) => (
                <li key={n.id} className="neural-list-row">
                  <button
                    type="button"
                    className="link-gold neural-target-btn"
                    onClick={() => { setSelectedId(n.id); setListView(false); }}
                  >
                    <strong>{n.label}</strong>
                  </button>{" "}
                  <span className="muted">({n.subLabel})</span>
                  {n.href && (
                    <>
                      {" "}
                      <a className="chip" href={n.href}>{t(lang, "neuralMapOpenInApp")}</a>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
          {backdropEnabled && !lowCompositing && <div className="neural-nebula" aria-hidden="true" />}

          {/* Top-inline-end: Fullscreen toggle (× Exit in FS, FS icon outside FS) */}
          {isFullscreen ? (
            <button
              type="button"
              className="chip neural-target-btn neural-fs-control neural-fs-exit"
              aria-label={t(lang, "neuralMapFullscreenExit")}
              aria-pressed={true}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={toggleFullscreen}
            >
              × {t(lang, "neuralMapFullscreenExit")}
            </button>
          ) : (
            <button
              type="button"
              className="chip neural-target-btn neural-fs-control neural-fs-btn"
              aria-label={t(lang, "neuralMapFullscreenEnter")}
              aria-pressed={false}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={toggleFullscreen}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            </button>
          )}

          {/* Fullscreen Persistent Corner Controls */}
          {isFullscreen && (
            <>
              <div
                className="neural-fs-dock neural-fs-dock--start"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  ref={fsFilterBtnRef}
                  type="button"
                  className={`chip neural-target-btn neural-fs-control${drawerOpen || activeFilterCount > 0 ? " is-active" : ""}`}
                  aria-expanded={drawerOpen}
                  aria-controls="neural-filters-drawer"
                  onClick={() => (drawerOpen ? closeDrawer() : setDrawerOpen(true))}
                >
                  <span aria-hidden="true">☰</span>
                  <span className="neural-pill-label">{t(lang, "neuralMapFilters")}</span>
                  {activeFilterCount > 0 && <span>({fmtNum(lang, activeFilterCount)})</span>}
                </button>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    className="chip neural-target-btn neural-fs-control"
                    onClick={clearFilters}
                  >
                    × {t(lang, "neuralMapClearFilters")}
                  </button>
                )}
              </div>

              <div
                className="neural-fs-dock neural-fs-dock--end"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className={`chip neural-target-btn neural-fs-control${showLegend ? " is-active" : ""}`}
                  aria-label={t(lang, "neuralMapLegend")}
                  aria-pressed={showLegend}
                  onClick={() => setShowLegend((v) => !v)}
                >
                  ?
                </button>
                <button
                  type="button"
                  className="chip neural-target-btn neural-fs-control"
                  aria-label={t(lang, "neuralMapZoomIn")}
                  onClick={() => setCamera((c) => applyCenterZoom(c, 1.2, viewportSizeRef.current.width, viewportSizeRef.current.height))}
                >
                  +
                </button>
                <button
                  type="button"
                  className="chip neural-target-btn neural-fs-control"
                  aria-label={t(lang, "neuralMapZoomOut")}
                  onClick={() => setCamera((c) => applyCenterZoom(c, 0.82, viewportSizeRef.current.width, viewportSizeRef.current.height))}
                >
                  −
                </button>
                <button
                  type="button"
                  className="chip neural-target-btn neural-fs-control"
                  onClick={() => setCamera(createDefaultCamera(reduced))}
                >
                  {t(lang, "neuralMapResetView")}
                </button>
              </div>
            </>
          )}

          {/* Inline Legend Popover */}
          {showLegend && (
            <div
              className="panel neural-legend neural-legend--popover"
              role="region"
              aria-label={t(lang, "neuralMapLegend")}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="tonight-deck__head">
                <span className="science-box__label">{t(lang, "neuralMapLegend")}</span>
                <button type="button" className="chip neural-target-btn" onClick={() => setShowLegend(false)}>×</button>
              </div>
              <div className="related-chips">
                <span className="chip">{t(lang, "neuralMapLegendTaxonomy")}</span>
                <span className="chip">{t(lang, "neuralMapLegendPioneer")}</span>
                <span className="chip">{t(lang, "neuralMapLegendRelated")}</span>
                <span className="chip">{t(lang, "neuralMapLegendKeepsake")}</span>
                <span className="chip">{t(lang, "neuralMapLegendUser")}</span>
              </div>
            </div>
          )}

          {/* Non-Modal Live-Apply Filters Drawer (Closed 0px by default) */}
          {drawerOpen && (
            <aside
              id="neural-filters-drawer"
              className="panel neural-drawer"
              role="region"
              aria-label={t(lang, "neuralMapFilters")}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {/* 1. Escape / Navigation */}
              <div className="neural-drawer__row tonight-deck__actions">
                {isFullscreen && (
                  <button type="button" className="chip neural-target-btn" onClick={toggleFullscreen}>
                    × {t(lang, "neuralMapFullscreenExit")}
                  </button>
                )}
                <a className="chip neural-target-btn" href={href.home}>
                  {isRtl(lang) ? "→" : "←"} {t(lang, "navHome")}
                </a>
                <button
                  type="button"
                  className={`chip neural-target-btn${listView ? " is-active" : ""}`}
                  aria-pressed={listView}
                  onClick={() => setListView((v) => !v)}
                >
                  {t(lang, "neuralMapListToggle")}
                </button>
                <button
                  type="button"
                  className="chip neural-target-btn"
                  aria-label={t(lang, "neuralMapClose")}
                  onClick={closeDrawer}
                >
                  ×
                </button>
              </div>

              {/* 2. Search */}
              <div className="search-bar">
                <UiIcon name="search" size={16} />
                <input
                  type="search"
                  value={query}
                  placeholder={t(lang, "neuralMapSearchPlaceholder")}
                  aria-label={t(lang, "neuralMapSearchPlaceholder")}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              {/* 3. 8 Entity Filter Pills */}
              <div className="filter-row">
                {([
                  ["all", t(lang, "neuralMapFilterAll", { n: graph.nodes.length })],
                  ["ayah", t(lang, "filterAyahs")],
                  ["hadith", t(lang, "filterHadith")],
                  ["gems", t(lang, "neuralMapFilterGems")],
                  ["pioneers", t(lang, "pioneersTitle")],
                  ["keepsake", t(lang, "neuralMapFilterKeepsake")],
                  ["pinned", t(lang, "neuralMapFilterPinned", { n: fmtNum(lang, pinnedIds.length) as unknown as number })],
                  ["user", t(lang, "neuralMapFilterMyNodes", { n: fmtNum(lang, userState.nodes.length) as unknown as number })],
                ] as [NeuralFilter, string][]).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`filter-pill neural-target-btn${filter === val ? " is-active" : ""}`}
                    onClick={() => setFilter(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* 4. 12-Science Domain Grid */}
              <div className="neural-drawer__row" role="group" aria-label={t(lang, "taxonomyLabel", { n: taxonomy.sciences.length })}>
                <div className="neural-science-grid">
                  <button
                    type="button"
                    className={`filter-pill neural-target-btn${scienceFilter === "all" ? " is-active" : ""}`}
                    onClick={() => setScienceFilter("all")}
                  >
                    {t(lang, "neuralMapFilterAll", { n: graph.census.totalBase })}
                  </button>
                  {taxonomy.sciences.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`filter-pill neural-target-btn${scienceFilter === s.id ? " is-active" : ""}`}
                      onClick={() => setScienceFilter(s.id)}
                    >
                      {scienceName(lang, s.id, s.name)}
                    </button>
                  ))}
                </div>
              </div>

              {/* 4b. 40K Pipeline, My Connections Overlay, GPU Full Render & Board-to-Map */}
              <div className="neural-drawer__row" role="group" aria-label="40K Atlas & Case Connections">
                <div className="tonight-deck__actions">
                  <button
                    type="button"
                    className={`chip neural-target-btn${pipeline40kMode ? " is-active" : ""}`}
                    aria-pressed={pipeline40kMode}
                    onClick={() => setPipeline40kMode((v) => !v)}
                  >
                    40K Pipeline ({atlasState.nodes.length}/{MAX_ACTIVE_ATLAS_NODES})
                  </button>
                  <button
                    type="button"
                    className={`chip neural-target-btn${myConnectionsOverlay ? " is-active" : ""}`}
                    aria-pressed={myConnectionsOverlay}
                    onClick={() => setMyConnectionsOverlay((v) => !v)}
                  >
                    {tV08(lang, "myConnectionsOverlay")}
                  </button>
                  <button
                    type="button"
                    className={`chip neural-target-btn${fullRenderGpu ? " is-active" : ""}`}
                    aria-pressed={fullRenderGpu}
                    onClick={toggleFullRenderGpu}
                  >
                    {tV08(lang, "fullRenderGpu")}
                  </button>
                  <select
                    aria-label={tV08(lang, "boardToMap")}
                    value={selectedBoardForMap ?? ""}
                    onChange={(e) => setSelectedBoardForMap(e.target.value || null)}
                  >
                    <option value="">{tV08(lang, "boardToMap")}: Off</option>
                    {caseBoards.map((b) => (
                      <option key={b.id} value={b.id}>{b.title} ({b.pins.length})</option>
                    ))}
                  </select>
                </div>
                {gpuStatusMsg && <p className="muted" role="status" style={{ margin: "4px 0 0", fontSize: "0.78rem" }}>{gpuStatusMsg}</p>}
              </div>

              {/* 5. Load Full Corpus (3,607) */}
              <div className="neural-drawer__row">
                <button
                  type="button"
                  className={`chip neural-target-btn${fullCorpusOn ? " is-active" : ""}`}
                  aria-pressed={fullCorpusOn}
                  onClick={toggleFullCorpus}
                >
                  {t(lang, "neuralMapFullCorpus")}
                </button>
                {fullCorpusOn && corpusProgress && (
                  <div className="neural-corpus-status" role="status" aria-live="polite">
                    <div className="neural-corpus-status__row">
                      <span>
                        {fullCorpusLoading
                          ? t(lang, "neuralMapFullCorpusProgress", {
                              loaded: fmtNum(lang, corpusProgress.loaded) as unknown as number,
                              total: fmtNum(lang, corpusProgress.total) as unknown as number,
                              nodes: fmtNum(lang, corpusProgress.nodesLoaded) as unknown as number,
                            })
                          : corpusProgress.failed.length > 0
                            ? t(lang, "neuralMapFullCorpusPartialFail", {
                                failed: fmtNum(lang, corpusProgress.failed.length) as unknown as number,
                                total: fmtNum(lang, corpusProgress.total) as unknown as number,
                                loaded: fmtNum(lang, corpusProgress.loaded) as unknown as number,
                              })
                            : t(lang, "neuralMapFullCorpusDone", {
                                loaded: fmtNum(lang, corpusProgress.loaded) as unknown as number,
                                total: fmtNum(lang, corpusProgress.total) as unknown as number,
                                nodes: fmtNum(lang, corpusProgress.nodesLoaded) as unknown as number,
                              })}
                      </span>
                      {fullCorpusLoading && (
                        <button type="button" className="chip neural-target-btn" onClick={stopFullCorpusLoad}>
                          {t(lang, "neuralMapFullCorpusCancel")}
                        </button>
                      )}
                      {!fullCorpusLoading && corpusProgress.failed.length > 0 && (
                        <button type="button" className="chip is-active neural-target-btn" onClick={startFullCorpusLoad}>
                          {t(lang, "neuralMapFullCorpusRetry")}
                        </button>
                      )}
                    </div>
                    <p className="muted" style={{ margin: 0, fontSize: "0.78rem" }}>
                      {t(lang, "neuralMapFullCorpusCaps")}
                    </p>
                  </div>
                )}
              </div>

              {/* 6. Modes, Legend, Add, Share/Import */}
              <div className="tonight-deck__actions">
                <button
                  type="button"
                  className={`chip neural-target-btn${camera.mode === "2d" ? " is-active" : ""}`}
                  onClick={() => setCamera((c) => ({ ...c, mode: c.mode === "2d" ? "2.5d" : "2d" }))}
                >
                  {camera.mode === "2d" ? t(lang, "neuralMapMode2D") : t(lang, "neuralMapMode25D")}
                </button>
                <button
                  type="button"
                  className={`chip neural-target-btn${focusMode ? " is-active" : ""}`}
                  aria-pressed={focusMode}
                  onClick={() => setFocusMode((f) => !f)}
                >
                  {t(lang, "neuralMapFocusMode")}
                </button>
                {!reduced && (
                  <button
                    type="button"
                    className={`chip neural-target-btn${motionEnabled ? " is-active" : ""}`}
                    aria-pressed={motionEnabled}
                    onClick={() => setMotionEnabled((v) => !v)}
                  >
                    {t(lang, "neuralMapMotion")}
                  </button>
                )}
                <button
                  type="button"
                  className={`chip neural-target-btn${backdropEnabled ? " is-active" : ""}`}
                  aria-pressed={backdropEnabled}
                  onClick={() => setBackdropEnabled((v) => !v)}
                >
                  {t(lang, "neuralMapBackdrop")}
                </button>
                <button
                  type="button"
                  className={`chip neural-target-btn${showLegend ? " is-active" : ""}`}
                  onClick={() => setShowLegend((v) => !v)}
                >
                  {t(lang, "neuralMapLegend")}
                </button>
                <button
                  type="button"
                  className="chip neural-target-btn is-active"
                  onClick={() => openAddNodeModal(selectedNode?.id)}
                >
                  {t(lang, "neuralMapAddNode")}
                </button>
                <button type="button" className="chip neural-target-btn" onClick={openShareModal}>
                  {t(lang, "neuralMapShareBtn")}
                </button>
                <label className="chip neural-target-btn neural-file-label">
                  {t(lang, "neuralMapImportBtn")}
                  <input
                    type="file"
                    accept=".qscience,.json"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      file.text().then((txt) => {
                        const validIds = new Set(graph.nodeMap.keys());
                        const existingIds = new Set(userState.nodes.map((n) => n.id));
                        setImportPreview(parseNeuralPack(txt, validIds, existingIds));
                      });
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </aside>
          )}

          <canvas
            ref={canvasRef}
            className="neural-canvas"
            tabIndex={0}
            aria-label={t(lang, "neuralMapTitle")}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />

          {/* Compact Google-Maps Style Node Card (<= 120px) */}
          {selectedNode && (
            <aside
              className={`panel neural-node-card${drawerOpen ? " is-drawer-offset" : ""}`}
              role="region"
              aria-label={selectedNode.label}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="neural-node-card__head">
                <div className="neural-node-card__meta">
                  <strong className="neural-node-card__title">{selectedNode.label}</strong>
                  <span className="muted neural-node-card__sub">
                    {selectedNode.subLabel} · {t(lang, "neuralMapConnectedCount", { n: selectedNeighbors.length })}
                  </span>
                </div>
                {selectedNode.grade && (
                  <span className="strength-badge strength-badge--grade">
                    {formatHadithGradeBadge(lang, selectedNode.grade, selectedNode.gradedBy)}
                  </span>
                )}
                <button
                  type="button"
                  className="chip neural-target-btn"
                  aria-label={t(lang, "neuralMapClose")}
                  onClick={() => setSelectedId(null)}
                >
                  ×
                </button>
              </div>
              <div className="neural-node-card__actions">
                {selectedNode.href && (
                  <a className="btn-gold neural-target-btn" href={selectedNode.href}>
                    {t(lang, "neuralMapOpenInApp")}
                  </a>
                )}
                <button
                  type="button"
                  className={`chip neural-target-btn${focusMode ? " is-active" : ""}`}
                  aria-pressed={focusMode}
                  onClick={() => setFocusMode((f) => !f)}
                >
                  {t(lang, "neuralMapFocusMode")}
                </button>
                <button
                  type="button"
                  className={`chip neural-target-btn${pinnedSet.has(selectedNode.id) ? " is-active" : ""}`}
                  onClick={() => togglePin(selectedNode.id)}
                >
                  {pinnedSet.has(selectedNode.id) ? t(lang, "neuralMapUnpin") : t(lang, "neuralMapPin")}
                </button>
                {pipeline40kMode && atlasState.nodes.some((a) => a.id === selectedNode.id) && (
                  <button
                    type="button"
                    className="chip neural-target-btn is-active"
                    onClick={() => handleExpand40kNode(selectedNode.id)}
                  >
                    Expand 40K Branch
                  </button>
                )}
                <div style={{ position: "relative" }}>
                  <button
                    type="button"
                    className="chip neural-target-btn is-active"
                    aria-expanded={boardPickerOpen}
                    onClick={() => {
                      setCaseBoards(loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build())));
                      setBoardPickerOpen((o) => !o);
                    }}
                  >
                    + Add to Case Board
                  </button>
                  {boardPickerOpen && (
                    <BoardPickerPopover
                      boards={caseBoards}
                      lastUsedBoardId={targetBoardId}
                      itemCanonicalKey={(selectedNode as { entryId?: string }).entryId ? `entry:${(selectedNode as { entryId?: string }).entryId}` : `atlas:${selectedNode.id}`}
                      onSelectBoard={(boardId) => {
                        const item: Omit<CasePin, "id" | "x" | "y"> = {
                          kind: selectedNode.entryType === "hadith" ? "hadith" : selectedNode.kind === "entry" ? "ayah" : "personal-note",
                          title: selectedNode.label,
                          subtitle: selectedNode.subLabel,
                          body: selectedNode.subLabel || selectedNode.label,
                          grade: selectedNode.grade as HadithGrade | undefined,
                          sourceRef: {
                            kind: selectedNode.entryType === "hadith" ? "hadith" : "ayah",
                            canonicalKey: (selectedNode as { entryId?: string }).entryId ? `entry:${(selectedNode as { entryId?: string }).entryId}` : `atlas:${selectedNode.id}`,
                            entryId: (selectedNode as { entryId?: string }).entryId,
                          },
                          externalUrl: `#/neural?focus=${encodeURIComponent(selectedNode.id)}`,
                        };
                        const prev = loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build()));
                        const res = pinToSelectedBoard(prev, boardId, item);
                        saveCaseBoards(res.boards);
                        setCaseBoards(res.boards);
                        setTargetBoardId(res.targetBoard.id);
                        updatePersistedSettings({ activeCaseBoardId: res.targetBoard.id });
                        setBoardPickerOpen(false);
                        const msg = `Pinned "${selectedNode.label}" to ${res.targetBoard.title}.`;
                        setCasePinNotice(msg);
                        setPinToast({ message: msg, boardId: res.targetBoard.id, prevBoards: prev, item });
                      }}
                      onCreateBoard={(title) => {
                        const item: Omit<CasePin, "id" | "x" | "y"> = {
                          kind: selectedNode.entryType === "hadith" ? "hadith" : selectedNode.kind === "entry" ? "ayah" : "personal-note",
                          title: selectedNode.label,
                          subtitle: selectedNode.subLabel,
                          body: selectedNode.subLabel || selectedNode.label,
                          grade: selectedNode.grade as HadithGrade | undefined,
                          sourceRef: {
                            kind: selectedNode.entryType === "hadith" ? "hadith" : "ayah",
                            canonicalKey: (selectedNode as { entryId?: string }).entryId ? `entry:${(selectedNode as { entryId?: string }).entryId}` : `atlas:${selectedNode.id}`,
                            entryId: (selectedNode as { entryId?: string }).entryId,
                          },
                          externalUrl: `#/neural?focus=${encodeURIComponent(selectedNode.id)}`,
                        };
                        const prev = loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build()));
                        const res = pinToSelectedBoard(prev, null, item, title);
                        saveCaseBoards(res.boards);
                        setCaseBoards(res.boards);
                        setTargetBoardId(res.targetBoard.id);
                        updatePersistedSettings({ activeCaseBoardId: res.targetBoard.id });
                        setBoardPickerOpen(false);
                        const msg = `Pinned "${selectedNode.label}" to ${res.targetBoard.title}.`;
                        setCasePinNotice(msg);
                        setPinToast({ message: msg, boardId: res.targetBoard.id, prevBoards: prev, item });
                      }}
                      onClose={() => setBoardPickerOpen(false)}
                    />
                  )}
                </div>
              </div>
              {casePinNotice && (
                <p className="muted" role="status" style={{ margin: "6px 0 0", fontSize: "0.78rem" }}>
                  {casePinNotice}
                </p>
              )}
              {pinToast && (
                <ActionToast
                  message={pinToast.message}
                  onOpenBoard={() => navigate(`#/case/${encodeURIComponent(pinToast.boardId)}`)}
                  onChangeBoard={() => setBoardPickerOpen(true)}
                  onUndo={() => {
                    saveCaseBoards(pinToast.prevBoards);
                    setCaseBoards(pinToast.prevBoards);
                    setCasePinNotice("Undid Quick Pin.");
                    setPinToast(null);
                  }}
                  onDismiss={() => setPinToast(null)}
                />
              )}
            </aside>
          )}

          {showHint && !selectedNode && !drawerOpen && (
            <div className="neural-hint-bar" onPointerDown={(e) => e.stopPropagation()}>
              <span>{t(lang, "neuralMapHint")}</span>
              <div className="tonight-deck__actions">
                {tonightWonder && (
                  <button
                    type="button"
                    className="chip is-active"
                    onClick={() => {
                      setSelectedId(`entry:${tonightWonder.id}`);
                      setCamera((c) => ({ ...c, zoom: 1.7 }));
                      setShowHint(false);
                    }}
                  >
                    {t(lang, "neuralMapStarterFocus")}
                  </button>
                )}
              </div>
            </div>
          )}
          </>
        )}

      {/* Custom Node Modal (inside stageRef so visible in native fullscreen) */}
      {nodeModalOpen && (
        <div className="panel neural-modal neural-modal--overlay" role="dialog" onPointerDown={(e) => e.stopPropagation()} aria-label={t(lang, "neuralMapAddNode")}>
          <label htmlFor="neural-node-title">{t(lang, "neuralMapNodeNameLabel")}</label>
          <input
            id="neural-node-title"
            type="text"
            className="halaqah-input"
            maxLength={80}
            dir="auto"
            value={nodeTitleInput}
            aria-invalid={Boolean(nodeTitleError)}
            aria-describedby={nodeTitleError ? "neural-title-err" : undefined}
            onChange={(e) => { setNodeTitleInput(e.target.value); setNodeTitleError(null); }}
          />
          {nodeTitleError && <p id="neural-title-err" className="pending-note" role="alert">{nodeTitleError}</p>}

          <label htmlFor="neural-node-note">{t(lang, "neuralMapNodeNoteLabel")}</label>
          <textarea
            id="neural-node-note"
            className="halaqah-input"
            maxLength={240}
            dir="auto"
            rows={2}
            value={nodeNoteInput}
            onChange={(e) => setNodeNoteInput(e.target.value)}
          />

          {!editingNodeId && (
            <>
              <label htmlFor="neural-node-target">{t(lang, "neuralMapNodeTargetLabel")}</label>
              <select
                id="neural-node-target"
                className="halaqah-input"
                value={nodeTargetId}
                onChange={(e) => setNodeTargetId(e.target.value)}
              >
                {graph.nodes.slice(0, 80).map((n) => (
                  <option key={n.id} value={n.id}>{n.label}</option>
                ))}
              </select>
            </>
          )}

          <div className="tonight-deck__actions">
            <button type="button" className="btn-gold" onClick={handleSaveCustomNode}>{t(lang, "neuralMapSaveNode")}</button>
            <button type="button" className="chip" onClick={() => setNodeModalOpen(false)}>{t(lang, "neuralMapClose")}</button>
          </div>
        </div>
      )}

      {/* Share Pack Modal */}
      {shareModalOpen && (
        <div className="panel neural-modal neural-modal--overlay" role="dialog" onPointerDown={(e) => e.stopPropagation()} aria-label={t(lang, "neuralMapShareBtn")}>
          <label className="chip">
            <input
              type="checkbox"
              checked={includeBookmarks}
              onChange={(e) => setIncludeBookmarks(e.target.checked)}
            />{" "}
            {t(lang, "neuralMapShareIncludePins", { n: pinnedIds.length })}
          </label>
          <p className="muted">
            {t(lang, "neuralMapShareSummary", {
              nodes: userState.nodes.length,
              edges: userState.edges.length,
              pins: includeBookmarks ? pinnedIds.length : 0,
            })}
          </p>
          {qrOverCap ? (
            <p className="pending-note">{t(lang, "neuralMapQrOverCap")}</p>
          ) : (
            qrDataUrl && <img src={qrDataUrl} alt="Neural Pack QR" width={200} height={200} className="halaqah-qr-img" />
          )}
          <div className="tonight-deck__actions">
            <button
              type="button"
              className="btn-gold"
              onClick={() => {
                const pkg = buildNeuralSharePackage(userState, pinnedIds, { includeBookmarks });
                const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "neural-map-pack.qscience";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              {t(lang, "neuralMapExportQscience")}
            </button>
            <button type="button" className="chip" onClick={() => setShareModalOpen(false)}>{t(lang, "neuralMapClose")}</button>
          </div>
        </div>
      )}

      {/* Import Preview Modal */}
      {importPreview && (
        <div className="panel neural-modal neural-modal--overlay" role="dialog" onPointerDown={(e) => e.stopPropagation()} aria-label={t(lang, "neuralMapImportBtn")}>
          {!importPreview.ok ? (
            <p className="pending-note" role="alert">{importPreview.error}</p>
          ) : (
            <>
              <p>
                {t(lang, "neuralMapImportPreview", {
                  nodes: importPreview.nodes.length,
                  edges: importPreview.edges.length,
                  pins: importPreview.pinnedIds.length,
                  dropped: importPreview.droppedInvalidEdges,
                  conflicts: importPreview.conflicts,
                })}
              </p>
              <div className="filter-row">
                <button type="button" className={`filter-pill${importMode === "merge" ? " is-active" : ""}`} onClick={() => setImportMode("merge")}>
                  {t(lang, "neuralMapImportMerge")}
                </button>
                <button type="button" className={`filter-pill${importMode === "replace" ? " is-active" : ""}`} onClick={() => setImportMode("replace")}>
                  {t(lang, "neuralMapImportReplace")}
                </button>
              </div>
              {importMode === "merge" && importPreview.conflicts > 0 && (
                <div className="filter-row">
                  <button type="button" className={`filter-pill${conflictPolicy === "keep-both" ? " is-active" : ""}`} onClick={() => setConflictPolicy("keep-both")}>
                    {t(lang, "neuralMapConflictKeepBoth")}
                  </button>
                  <button type="button" className={`filter-pill${conflictPolicy === "skip" ? " is-active" : ""}`} onClick={() => setConflictPolicy("skip")}>
                    {t(lang, "neuralMapConflictSkip")}
                  </button>
                  <button type="button" className={`filter-pill${conflictPolicy === "overwrite" ? " is-active" : ""}`} onClick={() => setConflictPolicy("overwrite")}>
                    {t(lang, "neuralMapConflictOverwrite")}
                  </button>
                </div>
              )}
              <div className="tonight-deck__actions">
                <button
                  type="button"
                  className="btn-gold"
                  onClick={() => {
                    if (importMode === "replace" && !window.confirm(t(lang, "neuralMapImportReplaceConfirm"))) return;
                    const res = applyNeuralImport(userState, pinnedIds, importPreview, importMode, conflictPolicy);
                    setUndoSnapshot({ state: res.undoState, pins: res.undoPins });
                    setUserState(res.nextState);
                    setPinnedIds(res.nextPins);
                    saveUserNeuralState(res.nextState);
                    savePinnedIds(res.nextPins);
                    setImportPreview(null);
                  }}
                >
                  {t(lang, "neuralMapApplyImport")}
                </button>
                <button type="button" className="chip" onClick={() => setImportPreview(null)}>{t(lang, "neuralMapClose")}</button>
              </div>
            </>
          )}
        </div>
      )}
      </div>
    </section>
  );
}
