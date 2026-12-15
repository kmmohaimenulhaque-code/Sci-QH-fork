import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  focusLabelSet,
  isLabelVisibleInFocus,
  projectAndCullFrame,
  type NeuralCamera,
  type NeuralEdge,
  type NeuralGraph,
  type NeuralNode,
} from "./neural-graph";

const ROOT = resolve(__dirname, "../..");

function makeFixtureGraph(): NeuralGraph {
  const nodes: NeuralNode[] = [
    { id: "sci:physics", rawId: "physics", kind: "science", label: "Physics", subLabel: "Science", x: 0, y: 0, z: 0, radius: 9, scienceId: "physics" },
    { id: "topic:optics", rawId: "optics", kind: "topic", label: "Light & Optics", subLabel: "Topic", x: 60, y: 10, z: 0, radius: 6, scienceId: "physics" },
    { id: "entry:2-17", rawId: "2-17", kind: "entry", label: "Kindled fire", subLabel: "2:17", x: 110, y: 20, z: 0, radius: 5, scienceId: "physics", entryType: "ayah" },
    { id: "sci:engineering", rawId: "engineering", kind: "science", label: "Engineering", subLabel: "Science", x: -120, y: -90, z: 0, radius: 9, scienceId: "engineering" },
    { id: "sci:ecology", rawId: "ecology", kind: "science", label: "Ecology", subLabel: "Science", x: -140, y: 80, z: 0, radius: 9, scienceId: "ecology" },
    { id: "pioneer:ibn-sina", rawId: "ibn-sina", kind: "pioneer", label: "Abu Ali al-Husayn ibn Sina", subLabel: "Pioneer", x: 140, y: -90, z: 0, radius: 7, scienceId: "medicine" },
    { id: "entry:isolated", rawId: "isolated", kind: "entry", label: "Isolated Sign", subLabel: "99:1", x: 20, y: -120, z: 0, radius: 5, scienceId: "physics", entryType: "ayah" },
  ];

  const edges: NeuralEdge[] = [
    { id: "e1", from: "sci:physics", to: "topic:optics", kind: "taxonomy" },
    { id: "e2", from: "topic:optics", to: "entry:2-17", kind: "taxonomy" },
    { id: "e3", from: "sci:engineering", to: "pioneer:ibn-sina", kind: "pioneer" },
  ];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const neighbors = new Map<string, Set<string>>(nodes.map((n) => [n.id, new Set()]));
  for (const e of edges) {
    neighbors.get(e.from)!.add(e.to);
    neighbors.get(e.to)!.add(e.from);
  }

  return {
    nodes,
    edges,
    nodeMap,
    neighbors,
    census: { sciences: 3, topics: 1, entries: 2, pioneers: 1, user: 0, totalBase: 7 },
  };
}

describe("v0.5.5 Focus mode label filtering", () => {
  const viewport = { width: 1000, height: 800 };
  const cam: NeuralCamera = { mode: "2d", yaw: 0, pitch: 0, zoom: 1.5, panX: 0, panY: 0 };

  it("focusLabelSet & isLabelVisibleInFocus return null/true when Focus is off or selection is null", () => {
    const g = makeFixtureGraph();
    expect(focusLabelSet(g, "sci:physics", false)).toBeNull();
    expect(focusLabelSet(g, null, true)).toBeNull();
    expect(isLabelVisibleInFocus("sci:engineering", null)).toBe(true);

    const set = focusLabelSet(g, "sci:physics", true)!;
    expect(set).toEqual(new Set(["sci:physics", "topic:optics"]));
    expect(isLabelVisibleInFocus("sci:physics", set)).toBe(true);
    expect(isLabelVisibleInFocus("topic:optics", set)).toBe(true);
    expect(isLabelVisibleInFocus("sci:engineering", set)).toBe(false);
    expect(isLabelVisibleInFocus("sci:ecology", set)).toBe(false);
    expect(isLabelVisibleInFocus("pioneer:ibn-sina", set)).toBe(false);
  });

  it("SUBSET regression: in Focus, labelledNodeIds ⊆ {selectedId} ∪ neighbors(selectedId) and unrelated nodes are omitted", () => {
    const g = makeFixtureGraph();
    const selectedId = "sci:physics";
    const expectedAllowed = new Set([selectedId, ...(g.neighbors.get(selectedId) ?? [])]);

    const focusFrame = projectAndCullFrame(g, cam, viewport, {
      filter: "all",
      scienceFilter: "all",
      query: "",
      selectedId,
      focusMode: true,
    });
    const labelledIds = focusFrame.labels.map((p) => p.node.id);

    expect(labelledIds).toContain(selectedId);
    for (const id of labelledIds) {
      expect(expectedAllowed.has(id), `Unexpected label ${id} in Focus mode`).toBe(true);
    }
    expect(labelledIds).not.toContain("sci:engineering");
    expect(labelledIds).not.toContain("sci:ecology");
    expect(labelledIds).not.toContain("pioneer:ibn-sina");

    // Clearing Focus restores normal labels including Engineering, Ecology, and Pioneer
    const nonFocusFrame = projectAndCullFrame(g, cam, viewport, {
      filter: "all",
      scienceFilter: "all",
      query: "",
      selectedId,
      focusMode: false,
    });
    const nonFocusIds = nonFocusFrame.labels.map((p) => p.node.id);
    expect(nonFocusIds).toContain("sci:engineering");
    expect(nonFocusIds).toContain("sci:ecology");
    expect(nonFocusIds).toContain("pioneer:ibn-sina");

    // Clearing selection in Focus also restores normal labels
    const clearedSelFrame = projectAndCullFrame(g, cam, viewport, {
      filter: "all",
      scienceFilter: "all",
      query: "",
      selectedId: null,
      focusMode: true,
    });
    expect(clearedSelFrame.labels.map((p) => p.node.id)).toContain("sci:engineering");
  });

  it("labels only itself when an isolated node is selected in Focus, and keeps subset invariant under search+Focus", () => {
    const g = makeFixtureGraph();
    const isolatedFrame = projectAndCullFrame(g, cam, viewport, {
      filter: "all",
      scienceFilter: "all",
      query: "",
      selectedId: "entry:isolated",
      focusMode: true,
    });
    expect(isolatedFrame.labels.map((p) => p.node.id)).toEqual(["entry:isolated"]);

    const searchFocusFrame = projectAndCullFrame(g, cam, viewport, {
      filter: "all",
      scienceFilter: "all",
      query: "Engineering",
      selectedId: "sci:physics",
      focusMode: true,
    });
    const allowed = new Set(["sci:physics", "topic:optics"]);
    for (const p of searchFocusFrame.labels) {
      expect(allowed.has(p.node.id)).toBe(true);
    }
    expect(searchFocusFrame.labels.map((p) => p.node.id)).not.toContain("sci:engineering");
  });

  it("guards NeuralMapView.tsx label draw loop to consult focusLabelSet and isLabelVisibleInFocus", () => {
    const src = readFileSync(resolve(ROOT, "src/components/NeuralMapView.tsx"), "utf8");
    expect(src).toContain("focusLabelSet(graph, selectedId, focusMode)");
    expect(src).toContain("isLabelVisibleInFocus(p.node.id, allowedFocusLabels)");
  });
});
