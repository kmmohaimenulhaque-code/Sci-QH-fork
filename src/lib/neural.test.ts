import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { APP_SPLASH_SEEN_KEY, shouldShowAppSplash } from "../components/AppSplash";
import { bundledEntries } from "./taxonomy";
import type { Entry } from "./types";
import { LANGUAGES, isRtl, persistLang, storedLang, t, type MsgKey } from "./i18n";
import { DEFAULT_SETTINGS, SETTINGS_MIRROR_KEY, getSettings, saveSettings } from "./store";
import { parseHash } from "./router";
import {
  ExtendedCorpusManager,
  HARD_MAX_DRAWN_EDGES,
  HARD_MAX_DRAWN_LABELS,
  HARD_MAX_DRAWN_NODES,
  LOD_TIERS,
  MAX_LOADED_SHARDS,
  MIN_ZOOM,
  applyCenterZoom,
  applyWheelZoom,
  buildNeuralGraph,
  clampPanToViewport,
  createDefaultCamera,
  createPointerGestureState,
  handleGesturePointerDown,
  handleGesturePointerMove,
  handleGesturePointerUp,
  hitTestProjected,
  projectCameraOrigin,
  isDoubleTapHit,
  mergeExtendedShardsIntoGraph,
  nodeOscillationOffset,
  projectAndCullFrame,
  type NeuralEdge,
  type NeuralGraph,
  type NeuralNode,
} from "./neural-graph";
import {
  MAX_USER_NODES,
  NEURAL_USER_STORAGE_KEY,
  QR_MAX_BYTES,
  QR_MAX_NODES,
  applyNeuralImport,
  buildNeuralSharePackage,
  encodeNeuralQrPayload,
  NEURAL_PINS_STORAGE_KEY,
  NEURAL_PREFS_STORAGE_KEY,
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
} from "./neural-user";

const entries = bundledEntries as Entry[];

function ensureLocalStorageMock(): void {
  const store = new Map<string, string>();
  if (typeof (globalThis as Record<string, unknown>).window === "undefined") {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: globalThis,
    });
  }
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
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
    } satisfies Storage,
  });
}

beforeEach(() => {
  ensureLocalStorageMock();
});

describe("Neural Map Graph Integrity & 725 Census", () => {
  it("builds exact 725 unique base nodes with zero orphans or dangling edges", () => {
    const graph = buildNeuralGraph({
      entries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      keepsakeIds: new Set(["phys-light-vision"]),
      pinnedIds: new Set(["entry:phys-light-vision"]),
      userState: { nodes: [], edges: [] },
    });

    expect(graph.census.sciences).toBe(12);
    expect(graph.census.topics).toBe(148);
    expect(graph.census.entries).toBe(515);
    expect(graph.census.pioneers).toBe(50);
    expect(graph.census.totalBase).toBe(725);
    expect(graph.nodes).toHaveLength(725);

    const ids = new Set(graph.nodes.map((n) => n.id));
    expect(ids.size).toBe(725);

    for (const e of graph.edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }

    // No orphan entries: every entry connects to at least one taxonomy parent
    for (const n of graph.nodes) {
      if (n.kind === "entry") {
        expect((graph.neighbors.get(n.id)?.size ?? 0)).toBeGreaterThan(0);
      }
    }
  });

  it("produces deterministic coordinates and never shifts base nodes when user nodes are added", () => {
    const g1 = buildNeuralGraph({
      entries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      keepsakeIds: new Set(),
      pinnedIds: new Set(),
      userState: { nodes: [], edges: [] },
    });
    const g2 = buildNeuralGraph({
      entries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      keepsakeIds: new Set(),
      pinnedIds: new Set(),
      userState: {
        nodes: [{ id: "user:test-1", label: "My Reflection", note: "Note", targetIds: ["entry:phys-light-vision"], createdAt: 1 }],
        edges: [],
      },
    });

    for (const n1 of g1.nodes) {
      const n2 = g2.nodeMap.get(n1.id);
      expect(n2).toBeDefined();
      expect(n2!.x).toBe(n1.x);
      expect(n2!.y).toBe(n1.y);
      expect(n2!.z).toBe(n1.z);
    }
  });
});

describe("30,000-Node Scale Fixture, LOD Caps & Lazy Shards", () => {
  it("enforces <=300 nodes, <=400 edges, <=40 labels across all LOD tiers on a 30k-node/60k-edge graph", () => {
    const nodes: NeuralNode[] = [];
    const edges: NeuralEdge[] = [];
    const nodeMap = new Map<string, NeuralNode>();
    const neighbors = new Map<string, Set<string>>();

    for (let i = 0; i < 30_000; i++) {
      const kind = i < 12 ? "science" : i < 160 ? "topic" : "entry";
      const n: NeuralNode = {
        id: `n:${i}`,
        rawId: `${i}`,
        kind,
        label: `Node ${i}`,
        subLabel: `Sub ${i}`,
        scienceId: `sci-${i % 12}`,
        x: ((i * 73) % 800) - 400,
        y: ((i * 137) % 800) - 400,
        z: ((i * 211) % 800) - 400,
        radius: 4,
      };
      nodes.push(n);
      nodeMap.set(n.id, n);
      neighbors.set(n.id, new Set());
    }
    for (let i = 0; i < 60_000; i++) {
      const from = `n:${i % 30_000}`;
      const to = `n:${(i * 7 + 1) % 30_000}`;
      edges.push({ id: `e:${i}`, from, to, kind: i % 5 === 0 ? "pioneer" : "taxonomy" });
    }

    const syntheticGraph: NeuralGraph = {
      nodes,
      edges,
      nodeMap,
      neighbors,
      census: { sciences: 12, topics: 148, entries: 29840, pioneers: 0, user: 0, totalBase: 30_000 },
    };

    for (const zoom of [0.5, 1.2, 2.2]) {
      const frame = projectAndCullFrame(
        syntheticGraph,
        { yaw: 0.3, pitch: -0.2, zoom, panX: 0, panY: 0, mode: "2.5d" },
        { width: 360, height: 520 },
        { filter: "all", scienceFilter: "all", query: "", selectedId: null, focusMode: false },
      );
      expect(frame.projected.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_NODES);
      expect(frame.edges.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_EDGES);
      expect(frame.labels.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_LABELS);
      expect(frame.labels.length).toBeLessThanOrEqual(LOD_TIERS[frame.tier].maxLabels);
      expect(frame.edges.length).toBeLessThanOrEqual(LOD_TIERS[frame.tier].maxEdges);
    }
  });

  it("caps loaded extended shards to 3 via LRU and degrades gracefully when search index fails", async () => {
    let fetches = 0;
    const mgr = new ExtendedCorpusManager(async (url) => {
      fetches++;
      if (url.includes("search-index")) {
        return new Response("Not Found", { status: 404 });
      }
      const sci = url.split("neural-shard-")[1].replace(".json", "");
      return new Response(JSON.stringify({ scienceId: sci, nodes: [], edges: [], crossScienceStubs: [] }), { status: 200 });
    });

    const idxRes = await mgr.loadSearchIndex();
    expect(idxRes.degraded).toBe(true);
    expect(idxRes.items).toEqual([]);

    await mgr.loadShard("physics");
    await mgr.loadShard("astronomy");
    await mgr.loadShard("biology");
    await mgr.loadShard("chemistry");
    expect(mgr.loadedShardIds().length).toBe(MAX_LOADED_SHARDS);
    expect(mgr.loadedShardIds()).toEqual(["astronomy", "biology", "chemistry"]);
    expect(fetches).toBe(5);
  });
});

describe("Custom Nodes, Keepsake Privacy Canary, Import Safety & QR Caps", () => {
  it("never leaks keepsake or private notes into .qscience or QR share packages", () => {
    localStorage.setItem("sci-qh-keepsake", JSON.stringify([{ id: "phys-light-vision", night: 1, addedDay: "2026-12-14" }]));
    localStorage.setItem("sci-qh-notes", JSON.stringify({ "phys-light-vision": "PRIVATE_CANARY_NOTE" }));

    const pkgDefault = buildNeuralSharePackage(
      { nodes: [{ id: "user:a", label: "Public Note", note: "Study", targetIds: ["entry:phys-light-vision"], createdAt: 1 }], edges: [] },
      ["entry:phys-light-vision"],
      { includeBookmarks: false },
    );
    expect(pkgDefault.pinnedIds).toBeUndefined();
    expect(JSON.stringify(pkgDefault)).not.toContain("PRIVATE_CANARY_NOTE");

    const pkgOptIn = buildNeuralSharePackage(
      { nodes: [{ id: "user:a", label: "Public Note", note: "Study", targetIds: ["entry:phys-light-vision"], createdAt: 1 }], edges: [] },
      ["entry:phys-light-vision"],
      { includeBookmarks: true },
    );
    expect(pkgOptIn.pinnedIds).toEqual(["entry:phys-light-vision"]);
    expect(JSON.stringify(pkgOptIn)).not.toContain("PRIVATE_CANARY_NOTE");

    const qr = encodeNeuralQrPayload(pkgOptIn);
    expect(qr.ok).toBe(true);
    if (qr.ok) {
      expect(qr.bytes).toBeLessThanOrEqual(QR_MAX_BYTES);
      expect(qr.url).not.toContain("PRIVATE_CANARY_NOTE");
    }
  });

  it("resets only sci-qh-neural-user on corrupt storage while leaving keepsake and notes untouched", () => {
    localStorage.setItem("sci-qh-keepsake", JSON.stringify([{ id: "phys-light-vision", night: 1, addedDay: "2026-12-14" }]));
    localStorage.setItem("sci-qh-notes", JSON.stringify({ "phys-light-vision": "PRIVATE_CANARY_NOTE" }));
    localStorage.setItem(NEURAL_USER_STORAGE_KEY, "{corrupt-json");

    const res = loadUserNeuralState();
    expect(res.resetNotice).toBe(true);
    expect(res.state).toEqual({ nodes: [], edges: [] });
    expect(localStorage.getItem(NEURAL_USER_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem("sci-qh-keepsake")).toContain("phys-light-vision");
    expect(localStorage.getItem("sci-qh-notes")).toContain("PRIVATE_CANARY_NOTE");
  });

  it("enforces QR caps, .qscience caps, plain-text sanitization, and Merge/Conflict/Undo", () => {
    expect(validateNodeTitle("   ").ok).toBe(false);
    expect(validateNodeTitle("a".repeat(81)).ok).toBe(false);
    expect(sanitizePlainText("<script>alert(1)</script>Hello\u202E", 80)).toBe("alert(1)Hello");

    const existing = new Set<string>();
    const id1 = makeUserNodeId("تأمل", existing);
    existing.add(id1);
    const id2 = makeUserNodeId("تأمل", existing);
    expect(id1).not.toBe(id2);

    // QR cap rejection (> 10 nodes)
    const bigNodes = Array.from({ length: QR_MAX_NODES + 1 }, (_, i) => ({
      id: `user:n${i}`,
      label: `Node ${i}`,
      note: "",
      targetIds: [],
      createdAt: i,
    }));
    const overQr = encodeNeuralQrPayload(buildNeuralSharePackage({ nodes: bigNodes, edges: [] }, []));
    expect(overQr.ok).toBe(false);

    // .qscience > 100 nodes rejected
    const tooMany = Array.from({ length: MAX_USER_NODES + 1 }, (_, i) => ({ id: `user:x${i}`, label: `X${i}`, note: "", targetIds: [], createdAt: i }));
    const overFile = parseNeuralPack(JSON.stringify({ version: 1, kind: "sci-qh-neural-pack", nodes: tooMany, edges: [] }), new Set());
    expect(overFile.ok).toBe(false);

    // Invalid edges dropped + conflict + undo
    const validIds = new Set(["entry:phys-light-vision"]);
    const preview = parseNeuralPack(
      JSON.stringify({
        version: 1,
        kind: "sci-qh-neural-pack",
        title: "Test",
        nodes: [{ id: "user:dup", label: "Incoming", note: "Hi", targetIds: ["entry:phys-light-vision"] }],
        edges: [
          { from: "user:dup", to: "entry:phys-light-vision" },
          { from: "user:dup", to: "entry:non-existent-id" },
        ],
        pinnedIds: ["entry:phys-light-vision"],
      }),
      validIds,
      new Set(["user:dup"]),
    );
    expect(preview.ok).toBe(true);
    expect(preview.droppedInvalidEdges).toBe(1);
    expect(preview.conflicts).toBe(1);

    const applied = applyNeuralImport(
      { nodes: [{ id: "user:dup", label: "Existing", note: "", targetIds: [], createdAt: 1 }], edges: [] },
      [],
      preview,
      "merge",
      "keep-both",
    );
    expect(applied.nextState.nodes).toHaveLength(2);
    expect(applied.undoState.nodes).toHaveLength(1);
  });
});

describe("14-Language Completeness & Routing", () => {
  it("has all Neural Map keys translated cleanly across all 14 languages", () => {
    const keys: MsgKey[] = [
      "neuralMapTitle",
      "neuralMapSub",
      "neuralMapLoadingStage1",
      "neuralMapSkip",
      "neuralMapReady",
      "neuralMapListToggle",
      "neuralMapQrOverCap",
      "neuralMapShareSummary",
      "neuralMapImportPreview",
      "neuralMapUndoImport",
      "neuralMapFullscreenEnter",
      "neuralMapFullscreenExit",
      "neuralMapMotion",
      "neuralMapBackdrop",
      "neuralMapHint",
      "neuralMapFullCorpus",
      "neuralMapFullCorpusProgress",
      "neuralMapFullCorpusCancel",
      "neuralMapFullCorpusPartialFail",
      "neuralMapFullCorpusRetry",
      "neuralMapFullCorpusCaps",
      "neuralMapFullCorpusDone",
      "splashWelcome",
      "splashLoading",
      "neuralMapStorageQuotaNotice",
    ];
    expect(LANGUAGES).toHaveLength(14);
    for (const l of LANGUAGES) {
      for (const k of keys) {
        expect(t(l.code, k).trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("parses #/map and #/map?focus=:id routes", () => {
    expect(parseHash("#/map")).toEqual({ name: "map", focus: undefined });
    expect(parseHash("#/map?focus=entry%3Aphys-light-vision")).toEqual({
      name: "map",
      focus: "entry:phys-light-vision",
    });
  });
});

describe("Fix Patch: Wheel Zoom, Double-Tap, and Reduced-Motion Oscillation", () => {
  it("zooms toward cursor on wheel and ignores zero-delta / horizontal-only events", () => {
    const cam0 = { yaw: 0.3, pitch: -0.2, zoom: 1.0, panX: 0, panY: 0, mode: "2.5d" as const };
    expect(applyWheelZoom(cam0, 0, 200, 200, 400, 400)).toEqual(cam0);

    const zoomedIn = applyWheelZoom(cam0, -100, 300, 200, 400, 400);
    expect(zoomedIn.zoom).toBeGreaterThan(1.0);
    expect(zoomedIn.zoom).toBeLessThanOrEqual(3.2);
    // Zooming toward right-of-center (300 > 200) shifts panX left to keep cursor point anchored
    expect(zoomedIn.panX).toBeLessThan(0);

    const zoomedOut = applyWheelZoom({ ...cam0, zoom: 0.45 }, 120, 200, 200, 400, 400);
    expect(zoomedOut.zoom).toBe(0.45);
  });

  it("detects double-tap within 320ms and 24px on the same node, rejecting drags and mismatched nodes", () => {
    const t1 = { nodeId: "entry:a", ts: 1000, x: 100, y: 100 };
    expect(isDoubleTapHit(t1, { nodeId: "entry:a", ts: 1200, x: 105, y: 104 })).toBe(true);
    expect(isDoubleTapHit(t1, { nodeId: "entry:b", ts: 1150, x: 100, y: 100 })).toBe(false);
    expect(isDoubleTapHit(t1, { nodeId: "entry:a", ts: 1400, x: 100, y: 100 })).toBe(false);
    expect(isDoubleTapHit(t1, { nodeId: "entry:a", ts: 1150, x: 140, y: 100 })).toBe(false);
  });

  it("produces zero oscillation when reduced-motion/disabled and matches hit-test when enabled", () => {
    expect(nodeOscillationOffset("entry:phys-light-vision", 1500, false)).toEqual({
      dx: 0,
      dy: 0,
      rScale: 1,
      glowAlpha: 1,
    });

    const o1 = nodeOscillationOffset("entry:phys-light-vision", 1500, true);
    const o2 = nodeOscillationOffset("entry:astr-star-life", 1500, true);
    expect(Math.abs(o1.dx)).toBeLessThanOrEqual(2.21);
    expect(Math.abs(o1.dy)).toBeLessThanOrEqual(2.21);
    expect(o1.dx).not.toBe(o2.dx);

    const graph = buildNeuralGraph({
      entries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      keepsakeIds: new Set(),
      pinnedIds: new Set(),
      userState: { nodes: [], edges: [] },
    });
    const frame = projectAndCullFrame(
      graph,
      { yaw: 0.35, pitch: -0.18, zoom: 1.2, panX: 0, panY: 0, mode: "2.5d" },
      { width: 600, height: 500 },
      { filter: "all", scienceFilter: "all", query: "", selectedId: null, focusMode: false, timeMs: 2500, oscillationEnabled: true },
    );
    const sample = frame.projected[0];
    expect(sample).toBeDefined();
    const hit = hitTestProjected(frame.projected, sample.sx, sample.sy, 10);
    expect(hit?.node.id).toBe(sample.node.id);
  });
});

describe("Fix2: Load Full Corpus Progressive Shards, Partial Failure & Cancel", () => {
  it("loads shards progressively, tolerates partial failure, supports AbortSignal cancel, and preserves hard caps", async () => {
    const mgr = new ExtendedCorpusManager(async (url) => {
      if (url.includes("astronomy")) {
        return new Response("Not Found", { status: 404 });
      }
      const sci = url.split("neural-shard-")[1].replace(".json", "");
      return new Response(
        JSON.stringify({
          scienceId: sci,
          nodes: [
            {
              id: `ext:${sci}:1`,
              rawId: `${sci}-1`,
              kind: "entry",
              label: `Extended ${sci} Entry`,
              subLabel: sci,
              scienceId: sci,
              x: 50,
              y: 40,
              z: 20,
              radius: 4.5,
              entryType: "ayah",
            },
          ],
          edges: [{ id: `ee:${sci}:1`, from: `ext:${sci}:1`, to: `sci:${sci}`, kind: "taxonomy" }],
          crossScienceStubs: [],
        }),
        { status: 200 },
      );
    });

    const events: number[] = [];
    const res = await mgr.loadShardsProgressively(["physics", "astronomy", "biology"], {
      onProgress: (p) => events.push(p.attempted),
    });

    expect(events).toEqual([1, 2, 3]);
    expect(res.cancelled).toBe(false);
    expect(res.shards).toHaveLength(2);
    expect(res.failed).toEqual(["astronomy"]);

    const base = buildNeuralGraph({
      entries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      keepsakeIds: new Set(),
      pinnedIds: new Set(),
      userState: { nodes: [], edges: [] },
    });
    const merged = mergeExtendedShardsIntoGraph(base, res.shards);
    expect(merged.nodes.length).toBe(base.nodes.length + 2);
    expect(merged.nodeMap.has("ext:physics:1")).toBe(true);

    const frame = projectAndCullFrame(
      merged,
      { yaw: 0.35, pitch: -0.18, zoom: 1.6, panX: 0, panY: 0, mode: "2.5d" },
      { width: 360, height: 520 },
      { filter: "all", scienceFilter: "all", query: "Extended physics", selectedId: null, focusMode: false },
    );
    expect(frame.projected.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_NODES);
    expect(frame.edges.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_EDGES);
    expect(frame.labels.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_LABELS);
    expect(frame.projected.some((p) => p.node.id === "ext:physics:1")).toBe(true);

    // AbortSignal cancel stops immediately
    const ac = new AbortController();
    ac.abort();
    const cancelledRes = await mgr.loadShardsProgressively(["physics", "biology"], { signal: ac.signal });
    expect(cancelledRes.cancelled).toBe(true);
    expect(cancelledRes.shards).toHaveLength(0);
  });
});

describe("Fix3: App-Open Splash Session Gate & Real Generated Corpus Shards", () => {
  it("shows AppSplash once per session via sessionStorage", () => {
    const ss = new Map<string, string>();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => ss.get(k) ?? null,
        setItem: (k: string, v: string) => ss.set(k, String(v)),
        removeItem: (k: string) => ss.delete(k),
        clear: () => ss.clear(),
        key: (i: number) => Array.from(ss.keys())[i] ?? null,
        get length() {
          return ss.size;
        },
      } satisfies Storage,
    });

    expect(shouldShowAppSplash()).toBe(true);
    sessionStorage.setItem(APP_SPLASH_SEEN_KEY, "1");
    expect(shouldShowAppSplash()).toBe(false);
  });

  it("loads and merges real generated public/data/neural-shard-physics.json onto the 725-node core", async () => {
    const physicsPath = path.join(process.cwd(), "public/data/neural-shard-physics.json");
    expect(fs.existsSync(physicsPath)).toBe(true);
    const raw = fs.readFileSync(physicsPath, "utf8");

    const mgr = new ExtendedCorpusManager(async (url) => {
      if (url.includes("neural-shard-physics.json")) {
        return new Response(raw, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const res = await mgr.loadShardsProgressively(["physics"]);
    expect(res.shards).toHaveLength(1);
    expect(res.shards[0].nodes.length).toBe(96);

    const base = buildNeuralGraph({
      entries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      keepsakeIds: new Set(),
      pinnedIds: new Set(),
      userState: { nodes: [], edges: [] },
    });
    const merged = mergeExtendedShardsIntoGraph(base, res.shards);
    expect(merged.nodes.length).toBe(725 + 96);

    const frame = projectAndCullFrame(
      merged,
      { yaw: 0.35, pitch: -0.18, zoom: 1.3, panX: 0, panY: 0, mode: "2.5d" },
      { width: 360, height: 520 },
      { filter: "all", scienceFilter: "all", query: "", selectedId: null, focusMode: false },
    );
    expect(frame.projected.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_NODES);
    expect(frame.edges.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_EDGES);
    expect(frame.labels.length).toBeLessThanOrEqual(HARD_MAX_DRAWN_LABELS);
  });
});

describe("Fix4: Durable Persistence Across Close/Reopen, Migration, Isolation & Quota Fallback", () => {
  it("persists language (ar RTL + bn), settings, custom nodes/edges, pins, keepsake/notes, and map prefs across simulated reload", async () => {
    // 1. Write user state before close
    persistLang("ar");
    await saveSettings({ ...DEFAULT_SETTINGS, lang: "ar", showExtendedTiers: true, bookmarks: ["phys-light-vision"] });
    saveUserNeuralState({
      nodes: [{ id: "user:rtl-1", label: "تأمل في النور", note: "ملاحظة", targetIds: ["entry:phys-light-vision"], createdAt: 1700000000000 }],
      edges: [{ id: "ue:rtl-1", from: "user:rtl-1", to: "entry:phys-light-vision" }],
    });
    savePinnedIds(["entry:phys-light-vision", "user:rtl-1"]);
    saveNeuralMapPrefs({
      motionEnabled: false,
      backdropEnabled: false,
      fullCorpusOn: true,
      filter: "gems",
      scienceFilter: "physics",
      focusMode: true,
      camera: { yaw: 0.75, pitch: 0.12, zoom: 1.85, panX: 24, panY: -16, mode: "2d" },
    });
    localStorage.setItem("sci-qh-keepsake", JSON.stringify([{ id: "phys-light-vision", night: 3, addedDay: "2026-12-14" }]));
    localStorage.setItem("sci-qh-notes", JSON.stringify({ "phys-light-vision": "My Ramadan note" }));

    // 2. Simulate reopen: read fresh from storage
    expect(storedLang()).toBe("ar");
    expect(isRtl("ar")).toBe(true);
    const reloadedSettings = await getSettings();
    expect(reloadedSettings.lang).toBe("ar");
    expect(reloadedSettings.showExtendedTiers).toBe(true);
    expect(reloadedSettings.bookmarks).toEqual(["phys-light-vision"]);

    const reloadedNodes = loadUserNeuralState();
    expect(reloadedNodes.resetNotice).toBe(false);
    expect(reloadedNodes.state.nodes).toHaveLength(1);
    expect(reloadedNodes.state.nodes[0].label).toBe("تأمل في النور");
    expect(reloadedNodes.state.edges).toHaveLength(1);

    expect(loadPinnedIds()).toEqual(["entry:phys-light-vision", "user:rtl-1"]);

    const reloadedPrefs = loadNeuralMapPrefs(false);
    expect(reloadedPrefs.resetNotice).toBe(false);
    expect(reloadedPrefs.prefs.fullCorpusOn).toBe(true);
    expect(reloadedPrefs.prefs.motionEnabled).toBe(false);
    expect(reloadedPrefs.prefs.backdropEnabled).toBe(false);
    expect(reloadedPrefs.prefs.filter).toBe("gems");
    expect(reloadedPrefs.prefs.scienceFilter).toBe("physics");
    expect(reloadedPrefs.prefs.camera.zoom).toBe(1.85);
    expect(JSON.parse(localStorage.getItem("sci-qh-keepsake")!)[0].night).toBe(3);
    expect(JSON.parse(localStorage.getItem("sci-qh-notes")!)["phys-light-vision"]).toBe("My Ramadan note");

    // Non-RTL language switch also survives reopen
    persistLang("bn");
    expect(storedLang()).toBe("bn");
    expect(isRtl("bn")).toBe(false);
  });

  it("isolates corrupt keys without wiping other stores and migrates legacy keys forward", async () => {
    persistLang("fa");
    savePinnedIds(["entry:phys-light-vision"]);
    localStorage.setItem(NEURAL_PREFS_STORAGE_KEY, "{corrupt-prefs");
    localStorage.setItem(SETTINGS_MIRROR_KEY, "{corrupt-settings");

    const prefsRes = loadNeuralMapPrefs(false);
    expect(prefsRes.resetNotice).toBe(true);
    expect(localStorage.getItem(NEURAL_PREFS_STORAGE_KEY)).toBeNull();
    expect(storedLang()).toBe("fa");
    expect(loadPinnedIds()).toEqual(["entry:phys-light-vision"]);

    // Corrupting pins key resets only pins, leaving sci-qh-lang ("fa") untouched
    localStorage.setItem(NEURAL_PINS_STORAGE_KEY, "{corrupt-pins");
    expect(loadPinnedIds()).toEqual([]);
    expect(localStorage.getItem(NEURAL_PINS_STORAGE_KEY)).toBeNull();
    expect(storedLang()).toBe("fa");

    // Legacy migration from sessionStorage camera & v0 user key
    const ss = new Map<string, string>([
      ["sci-qh-map-cam", JSON.stringify({ yaw: 0.9, pitch: 0.1, zoom: 2.1, panX: 12, panY: -8, mode: "2d" })],
    ]);
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => ss.get(k) ?? null,
        setItem: (k: string, v: string) => ss.set(k, String(v)),
        removeItem: (k: string) => ss.delete(k),
        clear: () => ss.clear(),
        key: (i: number) => Array.from(ss.keys())[i] ?? null,
        get length() { return ss.size; },
      } satisfies Storage,
    });
    localStorage.setItem(
      "sci-qh-neural-user-v0",
      JSON.stringify({ nodes: [{ id: "user:legacy", label: "Legacy Node", note: "", targetIds: [], createdAt: 1 }], edges: [] }),
    );
    migrateLegacyNeuralStorage();
    expect(loadNeuralMapPrefs(false).prefs.camera.zoom).toBe(2.1);
    expect(loadUserNeuralState().state.nodes[0].id).toBe("user:legacy");
  });

  it("handles storage quota / private-mode write failures gracefully without throwing", () => {
    const orig = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        ...orig,
        setItem: () => { throw new Error("QuotaExceededError"); },
      },
    });
    expect(saveUserNeuralState({ nodes: [], edges: [] })).toBe(false);
    expect(savePinnedIds(["entry:phys-light-vision"])).toBe(false);
    expect(saveNeuralMapPrefs(loadNeuralMapPrefs(false).prefs)).toBe(false);
  });
});

describe("Fork Bugfix1: Axis Anchoring, Pinch Zoom Sequence, Full Corpus Motion & i18n", () => {
  it("clamps pan back to viewport centre when zooming out to MIN_ZOOM from any pan position", () => {
    const vp = { width: 1024, height: 640 };
    const startPositions = [
      { panX: 280, panY: 220 },
      { panX: -340, panY: 190 },
      { panX: 460, panY: -260 },
    ];
    for (const pos of startPositions) {
      let cam = { ...createDefaultCamera(false), zoom: 2.0, panX: pos.panX, panY: pos.panY };
      // Zoom out repeatedly via wheel and center zoom until MIN_ZOOM
      for (let i = 0; i < 16; i++) {
        cam = applyWheelZoom(cam, 140, 200, 150, vp.width, vp.height);
      }
      cam = applyCenterZoom(cam, 0.5, vp.width, vp.height);
      expect(cam.zoom).toBe(MIN_ZOOM);
      const origin = projectCameraOrigin(cam, vp.width, vp.height);
      expect(Math.abs(origin.x - vp.width * 0.5)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(origin.y - vp.height * 0.5)).toBeLessThanOrEqual(0.01);
    }

    // Resize / orientation change re-clamps pan cleanly
    const wideCam = { ...createDefaultCamera(false), zoom: 0.9, panX: 380, panY: 240 };
    const clampedMobile = clampPanToViewport(wideCam, 360, 520);
    expect(Math.abs(clampedMobile.panX)).toBeLessThanOrEqual(360 * 0.45 * 0.72 + 0.01);
    expect(Math.abs(clampedMobile.panY)).toBeLessThanOrEqual(520 * 0.45 * 0.72 + 0.01);
  });

  it("applies exact pinch distance sequence 100 -> 150 -> 120 (factors 1.5 then 0.8, cumulative 1.2) with stable midpoint and clean release/re-pinch", () => {
    const rect = { left: 0, top: 0, width: 800, height: 600 };
    const state = createPointerGestureState();
    let cam = { ...createDefaultCamera(false), zoom: 1.0, panX: 0, panY: 0 };

    // Midpoint at (500, 360) — off-center so anchor stability is actually tested
    const midX = 500;
    const midY = 360;
    const worldBeforeX = (midX - rect.width * 0.5 - cam.panX) / cam.zoom;
    const worldBeforeY = (midY - rect.height * 0.5 - cam.panY) / cam.zoom;

    // Two fingers down at distance 100
    handleGesturePointerDown(state, 1, midX - 50, midY);
    handleGesturePointerDown(state, 2, midX + 50, midY);
    expect(state.pinchDist).toBeCloseTo(100, 5);

    // Move both pointers symmetrically to distance 150 (factor 1.5, midpoint fixed at midX, midY)
    state.pointers.set(1, { x: midX - 75, y: midY });
    let res = handleGesturePointerMove(state, 2, midX + 75, midY, cam, rect, false);
    cam = res.camera;
    expect(res.pinched).toBe(true);
    expect(cam.zoom).toBeCloseTo(1.5, 5);
    expect(state.pinchDist).toBeCloseTo(150, 5);

    // Move both pointers symmetrically to distance 120 (factor 120/150 = 0.8, cumulative 1.2)
    state.pointers.set(1, { x: midX - 60, y: midY });
    res = handleGesturePointerMove(state, 2, midX + 60, midY, cam, rect, false);
    cam = res.camera;
    expect(cam.zoom).toBeCloseTo(1.2, 5);
    expect(state.pinchDist).toBeCloseTo(120, 5);

    // Midpoint world anchor remained stationary
    const worldAfterX = (midX - rect.width * 0.5 - cam.panX) / cam.zoom;
    const worldAfterY = (midY - rect.height * 0.5 - cam.panY) / cam.zoom;
    expect(worldAfterX).toBeCloseTo(worldBeforeX, 4);
    expect(worldAfterY).toBeCloseTo(worldBeforeY, 4);

    // Release one finger -> pinchDist resets to null, no jump
    const camBeforeRelease = { ...cam };
    handleGesturePointerUp(state, 2);
    expect(state.pinchDist).toBeNull();
    expect(cam).toEqual(camBeforeRelease);

    // Single-pointer move must NOT overwrite pinchDist
    res = handleGesturePointerMove(state, 1, midX - 40, midY + 10, cam, rect, false);
    cam = res.camera;
    expect(state.pinchDist).toBeNull();

    // Release remaining finger, then start a fresh pinch at distance 200 -> 220 (factor 1.1, NOT 220/120)
    handleGesturePointerUp(state, 1);
    const zoomBeforeRepinch = cam.zoom;
    handleGesturePointerDown(state, 3, 300, 300);
    handleGesturePointerDown(state, 4, 500, 300);
    expect(state.pinchDist).toBeCloseTo(200, 5);
    res = handleGesturePointerMove(state, 4, 520, 300, cam, rect, false);
    cam = res.camera;
    expect(cam.zoom).toBeCloseTo(zoomBeforeRepinch * 1.1, 5);
  });

  it("keeps extended full-corpus nodes oscillating and hit-testable even under density degrade caps", () => {
    const physicsPath = path.join(process.cwd(), "public/data/neural-shard-physics.json");
    const shard = JSON.parse(fs.readFileSync(physicsPath, "utf8"));
    const base = buildNeuralGraph({
      entries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      keepsakeIds: new Set(),
      pinnedIds: new Set(),
      userState: { nodes: [], edges: [] },
    });
    const merged = mergeExtendedShardsIntoGraph(base, [shard]);
    const cam = { ...createDefaultCamera(false), zoom: 1.15 };

    // Simulate degradeLevel 2 caps (maxNodes=150) with oscillationEnabled=true
    const f0 = projectAndCullFrame(merged, cam, { width: 900, height: 620 }, {
      filter: "all",
      scienceFilter: "physics",
      query: "",
      selectedId: null,
      focusMode: false,
      timeMs: 0,
      oscillationEnabled: true,
      maxNodes: 150,
      maxEdges: 160,
      maxLabels: 18,
    });
    const f1 = projectAndCullFrame(merged, cam, { width: 900, height: 620 }, {
      filter: "all",
      scienceFilter: "physics",
      query: "",
      selectedId: null,
      focusMode: false,
      timeMs: 900,
      oscillationEnabled: true,
      maxNodes: 150,
      maxEdges: 160,
      maxLabels: 18,
    });

    const ext0 = f0.projected.find((p) => p.node.id.startsWith("entry:corpus-"));
    expect(ext0).toBeTruthy();
    const ext1 = f1.projected.find((p) => p.node.id === ext0!.node.id);
    expect(ext1).toBeTruthy();
    expect(Math.hypot(ext1!.sx - ext0!.sx, ext1!.sy - ext0!.sy)).toBeGreaterThan(0.1);

    const hit = hitTestProjected(f1.projected, ext1!.sx, ext1!.sy, 24);
    expect(hit?.node.id).toBe(ext1!.node.id);
  });

  it("carries all new Fork Bugfix1 UI keys across all 14 languages", () => {
    const keys: MsgKey[] = [
      "imageSaveLongPressHint",
      "imageSaveError",
      "imageSaveClose",
      "neuralMapErrorTitle",
      "neuralMapErrorBody",
      "neuralMapResetView",
    ];
    for (const l of LANGUAGES) {
      for (const k of keys) {
        expect(t(l.code, k).trim().length).toBeGreaterThan(0);
      }
    }
  });
});
