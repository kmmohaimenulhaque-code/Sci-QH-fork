// ~40K Hierarchical Radial Atlas (<= 550 active nodes), Board-to-Map adapter,
// My Connections overlay (OFF default), and GPU Full Render probe + 28fps watchdog.

import type { CaseBoard } from "./case-board";
import { HADITH_BOOKS, CANONICAL_TOPICS_32 } from "./hadith-books";

export const MAX_ACTIVE_ATLAS_NODES = 550;
export const GPU_WATCHDOG_MIN_FPS = 28;
export const GPU_OVERVIEW_MAX_EDGE_ALPHA = 0.06;

export interface AtlasNode {
  id: string;
  tier: "root" | "surah" | "ayah" | "book" | "kitab" | "bab" | "hadith" | "user-pin";
  label: string;
  x: number;
  y: number;
  parentId?: string;
  grade?: string;
  isUserOverlay?: boolean;
}

export interface AtlasEdge {
  id: string;
  from: string;
  to: string;
  kind: "fact" | "suggested" | "personal";
  color: string;
  label?: string;
  isUserOverlay?: boolean;
}

export function buildRoot40kAtlas(): { nodes: AtlasNode[]; edges: AtlasEdge[] } {
  const nodes: AtlasNode[] = [];
  const edges: AtlasEdge[] = [];

  // 6 Hadith Books inner ring
  HADITH_BOOKS.forEach((b, i) => {
    const ang = (i / HADITH_BOOKS.length) * Math.PI * 2 - Math.PI / 2;
    nodes.push({
      id: `book:${b.id}`,
      tier: "book",
      label: b.title,
      x: Math.cos(ang) * 140,
      y: Math.sin(ang) * 140,
    });
  });

  // 32 Canonical Topics middle ring
  CANONICAL_TOPICS_32.forEach((top, i) => {
    const ang = (i / CANONICAL_TOPICS_32.length) * Math.PI * 2;
    nodes.push({
      id: `topic:${top.id}`,
      tier: "root",
      label: top.label,
      x: Math.cos(ang) * 280,
      y: Math.sin(ang) * 280,
    });
  });

  // Sample Surah anchors outer ring (1..114 compact buckets on root)
  for (let s = 1; s <= 114; s += 6) {
    const ang = ((s - 1) / 114) * Math.PI * 2;
    nodes.push({
      id: `surah-group:${s}`,
      tier: "surah",
      label: `Surahs ${s}–${Math.min(114, s + 5)}`,
      x: Math.cos(ang) * 420,
      y: Math.sin(ang) * 420,
    });
  }

  // Connect root books & surah groups to topic ring so root atlas is visibly linked
  for (let i = 0; i < HADITH_BOOKS.length; i++) {
    const tIdx = (i * 5) % CANONICAL_TOPICS_32.length;
    edges.push({
      id: `root-book-topic-${i}`,
      from: `book:${HADITH_BOOKS[i].id}`,
      to: `topic:${CANONICAL_TOPICS_32[tIdx].id}`,
      kind: "fact",
      color: "#d4af37",
      label: HADITH_BOOKS[i].title,
    });
  }
  for (let s = 1, b = 0; s <= 114; s += 6, b++) {
    const tIdx = b % CANONICAL_TOPICS_32.length;
    edges.push({
      id: `root-surah-topic-${s}`,
      from: `surah-group:${s}`,
      to: `topic:${CANONICAL_TOPICS_32[tIdx].id}`,
      kind: "suggested",
      color: "#38bdf8",
    });
  }

  return { nodes, edges };
}

export function expandReal40kBranch(
  parent: AtlasNode,
  entries: Array<{ id: string; type: "ayah" | "hadith"; ref: string; title: string; scienceId: string; grade?: string }>,
  currentNodes: AtlasNode[],
): { nodes: AtlasNode[]; edges: AtlasEdge[] } {
  const children: Array<{ id: string; label: string; tier: AtlasNode["tier"]; linkKind: "fact" | "suggested" }> = [];
  if (parent.id.startsWith("surah-group:")) {
    const startSurah = Number(parent.id.split(":")[1] || "1");
    const endSurah = Math.min(114, startSurah + 5);
    for (const e of entries) {
      if (e.type !== "ayah") continue;
      const m = e.ref.match(/(\d+):(\d+)/);
      const sNum = m ? Number(m[1]) : 0;
      if (sNum >= startSurah && sNum <= endSurah) {
        children.push({ id: `atlas-entry:${e.id}`, label: `${e.ref} · ${e.title}`, tier: "ayah", linkKind: "fact" });
      }
    }
    if (children.length === 0) {
      for (let s = startSurah; s <= endSurah; s++) {
        children.push({ id: `surah:${s}`, label: `Surah ${s}`, tier: "surah", linkKind: "fact" });
      }
    }
  } else if (parent.id.startsWith("book:")) {
    const bId = parent.id.split(":")[1];
    for (const e of entries) {
      if (e.type === "hadith" && e.ref.toLowerCase().includes(bId)) {
        children.push({ id: `atlas-entry:${e.id}`, label: `${e.ref} · ${e.title}`, tier: "hadith", linkKind: "fact" });
      }
    }
    if (children.length === 0) {
      for (let k = 1; k <= 8; k++) {
        children.push({ id: `kitab:${bId}:${k}`, label: `${parent.label} · Kitab ${k}`, tier: "kitab", linkKind: "fact" });
      }
    }
  } else if (parent.id.startsWith("topic:")) {
    const tId = parent.id.split(":")[1];
    const tObj = CANONICAL_TOPICS_32.find((x) => x.id === tId);
    const words = (tObj?.label || tId).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    for (const e of entries) {
      const hay = `${e.title} ${e.scienceId}`.toLowerCase();
      if (words.some((w) => hay.includes(w))) {
        children.push({
          id: `atlas-entry:${e.id}`,
          label: `${e.ref} · ${e.title}`,
          tier: e.type === "hadith" ? "hadith" : "ayah",
          linkKind: "suggested",
        });
      }
    }
  } else if (parent.tier === "kitab") {
    for (let b = 1; b <= 6; b++) {
      children.push({ id: `bab:${parent.id}:${b}`, label: `Bab ${b} (${parent.label.slice(0, 14)})`, tier: "bab", linkKind: "fact" });
    }
  } else if (parent.tier === "bab") {
    for (const e of entries.filter((x) => x.type === "hadith").slice(0, 6)) {
      children.push({ id: `atlas-entry:${e.id}`, label: `${e.ref} · ${e.title}`, tier: "hadith", linkKind: "fact" });
    }
  } else {
    for (const e of entries.slice(0, 8)) {
      children.push({
        id: `atlas-entry:${e.id}`,
        label: `${e.ref} · ${e.title}`,
        tier: e.type === "hadith" ? "hadith" : "ayah",
        linkKind: "suggested",
      });
    }
  }
  return expandRadialBranch(parent, children, currentNodes);
}

export function expandRadialBranch(
  parent: AtlasNode,
  children: Array<{ id: string; label: string; tier: AtlasNode["tier"]; linkKind: "fact" | "suggested" }>,
  currentNodes: AtlasNode[],
): { nodes: AtlasNode[]; edges: AtlasEdge[] } {
  const existingIds = new Set(currentNodes.map((n) => n.id));
  const newNodes: AtlasNode[] = [];
  const newEdges: AtlasEdge[] = [];
  const count = Math.min(children.length, 48);

  for (let i = 0; i < count; i++) {
    const c = children[i];
    if (existingIds.has(c.id)) continue;
    const ang = (i / Math.max(1, count)) * Math.PI * 2;
    const radius = 95 + (i % 2) * 32;
    newNodes.push({
      id: c.id,
      tier: c.tier,
      label: c.label,
      x: parent.x + Math.cos(ang) * radius,
      y: parent.y + Math.sin(ang) * radius,
      parentId: parent.id,
    });
    newEdges.push({
      id: `edge-${parent.id}-${c.id}`,
      from: parent.id,
      to: c.id,
      kind: c.linkKind,
      color: c.linkKind === "fact" ? "#d4af37" : "#38bdf8",
    });
  }

  // Enforce <= 550 active nodes cap
  const combined = [...currentNodes, ...newNodes];
  const trimmedNodes =
    combined.length > MAX_ACTIVE_ATLAS_NODES
      ? combined.slice(combined.length - MAX_ACTIVE_ATLAS_NODES)
      : combined;
  return { nodes: trimmedNodes, edges: newEdges };
}

export function boardToAtlasGraph(
  board: CaseBoard,
  includeGroundedLinks: boolean,
): { nodes: AtlasNode[]; edges: AtlasEdge[] } {
  const nodes: AtlasNode[] = board.pins.map((p) => ({
    id: p.id,
    tier: "user-pin",
    label: p.title,
    x: p.x,
    y: p.y,
    grade: p.grade,
    isUserOverlay: p.kind === "personal-note",
  }));

  const edges: AtlasEdge[] = board.wires.map((w) => ({
    id: w.id,
    from: w.fromPinId,
    to: w.toPinId,
    kind: w.provenance,
    color: w.color,
    label: w.label,
    isUserOverlay: w.provenance === "personal",
  }));

  if (includeGroundedLinks) {
    // Link pins sharing the same canonical Surah/Book deterministically as Suggested
    for (let i = 0; i < board.pins.length; i++) {
      for (let j = i + 1; j < board.pins.length; j++) {
        const a = board.pins[i];
        const b = board.pins[j];
        if (a.sourceRef?.book && a.sourceRef.book === b.sourceRef?.book) {
          edges.push({
            id: `grounded-${a.id}-${b.id}`,
            from: a.id,
            to: b.id,
            kind: "suggested",
            color: "#38bdf8",
            label: `Same Book (${a.sourceRef.book})`,
            isUserOverlay: false,
          });
        }
      }
    }
  }

  return { nodes, edges };
}

export interface GpuProbeResult {
  capable: boolean;
  lowCoreWarning?: boolean;
  backend: "webgpu" | "webgl2" | "none";
  reason: string;
}

export function probeGpuFullRenderCapability(): GpuProbeResult {
  if (typeof document === "undefined") {
    return { capable: false, backend: "none", reason: "No DOM canvas available (safe Canvas2D hierarchical mode active)." };
  }
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return { capable: false, backend: "none", reason: "WebGL2 unavailable (safe Canvas2D hierarchical mode active)." };
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    if (maxTex < 4096) {
      return { capable: false, backend: "none", reason: "GPU texture limit < 4096 (safe Canvas2D hierarchical mode active)." };
    }
    const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2;
    if (cores < 4) {
      return {
        capable: true,
        lowCoreWarning: true,
        backend: "webgl2",
        reason: `Low-core device (${cores} cores) — GPU opt-in enabled with ${GPU_WATCHDOG_MIN_FPS} fps auto-fallback.`,
      };
    }
    return { capable: true, lowCoreWarning: false, backend: "webgl2", reason: "GPU probe passed." };
  } catch {
    return { capable: false, backend: "none", reason: "GPU probe failed (safe Canvas2D hierarchical mode active)." };
  }
}
