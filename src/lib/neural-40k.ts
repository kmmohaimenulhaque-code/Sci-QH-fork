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

  return { nodes, edges };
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
  backend: "webgpu" | "webgl2" | "none";
  reason: string;
}

export function probeGpuFullRenderCapability(): GpuProbeResult {
  if (typeof document === "undefined") {
    return { capable: false, backend: "none", reason: "No DOM canvas available." };
  }
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return { capable: false, backend: "none", reason: "WebGL2 unavailable." };
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    if (maxTex < 4096) {
      return { capable: false, backend: "none", reason: "GPU texture limit < 4096." };
    }
    const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2;
    if (cores < 4) {
      return { capable: false, backend: "none", reason: "CPU cores < 4 (safe hierarchical mode)." };
    }
    return { capable: true, backend: "webgl2", reason: "GPU probe passed." };
  } catch {
    return { capable: false, backend: "none", reason: "GPU probe failed." };
  }
}
