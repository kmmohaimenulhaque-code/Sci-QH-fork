import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { inferScienceFromEntryId, resolveCorpusEntry } from "./corpus";
import {
  buildNeuralGraph,
  mergeExtendedShardsIntoGraph,
  projectAndCullFrame,
  type ExtendedShardPayload,
} from "./neural-graph";
import { bundledEntries } from "./taxonomy";
import type { Entry } from "./types";

const ROOT = resolve(__dirname, "../..");

describe("v0.5.2 full corpus lazy resolver & parent-reserve culling", () => {
  it("resolves all 3,607 shard nodes to their real public pack entries", () => {
    const dataDir = resolve(ROOT, "public/data");
    const packsDir = resolve(ROOT, "public/packs");
    const shardFiles = readdirSync(dataDir).filter((f) => f.startsWith("neural-shard-") && f.endsWith(".json"));
    expect(shardFiles.length).toBe(12);

    const packMap = new Map<string, Set<string>>();
    for (const sf of shardFiles) {
      const sci = sf.replace("neural-shard-", "").replace(".json", "");
      const pack = JSON.parse(readFileSync(resolve(packsDir, `${sci}.json`), "utf8")) as { entries: Entry[] };
      packMap.set(sci, new Set(pack.entries.map((e) => e.id)));
    }

    let total = 0;
    let resolved = 0;
    for (const sf of shardFiles) {
      const shard = JSON.parse(readFileSync(resolve(dataDir, sf), "utf8")) as ExtendedShardPayload;
      for (const n of shard.nodes) {
        total++;
        const entryId = n.id.replace(/^entry:/, "");
        const inferred = inferScienceFromEntryId(entryId);
        if (inferred && packMap.get(inferred)?.has(entryId)) {
          resolved++;
        }
      }
    }
    expect(total).toBe(3607);
    expect(resolved).toBe(3607);
  });

  it("lazy-resolves a shard-only node from its real pack with SHA-256 verification", async () => {
    const packsDir = resolve(ROOT, "public/packs");
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const file = String(url).split("/").pop()!;
      const bytes = readFileSync(resolve(packsDir, file));
      return new Response(bytes, { status: 200 });
    });

    const res = await resolveCorpusEntry("corpus-ayah-2-164-astronomy", {
      baseUrl: "/packs/",
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    expect(res.status).toBe("found");
    if (res.status === "found") {
      expect(res.science).toBe("astronomy");
      expect(res.entry.id).toBe("corpus-ayah-2-164-astronomy");
      expect(res.packEntries.length).toBe(306);
    }
  });

  it("keeps curated entries intact and distinguishes missing vs offline errors", async () => {
    expect(bundledEntries.length).toBe(515);

    const bogus = await resolveCorpusEntry("nonexistent-bogus-id");
    expect(bogus).toEqual({ status: "not-found" });

    const offlineFetch = vi.fn(async () => {
      throw new Error("Failed to fetch (offline)");
    });
    const offRes = await resolveCorpusEntry("corpus-ayah-2-164-astronomy", {
      baseUrl: "/packs/",
      fetchFn: offlineFetch as unknown as typeof fetch,
    });
    expect(offRes.status).toBe("error");
    if (offRes.status === "error") {
      expect(offRes.science).toBe("astronomy");
    }
  });

  it("reserves parent taxonomy edge for drawn leaves even under tight maxEdges culling", () => {
    const shard = JSON.parse(
      readFileSync(resolve(ROOT, "public/data/neural-shard-astronomy.json"), "utf8"),
    ) as ExtendedShardPayload;

    const base = buildNeuralGraph({
      entries: bundledEntries,
      lang: "en",
      locale: null,
      pioneerLocale: null,
      userState: { nodes: [], edges: [] },
      keepsakeIds: new Set<string>(),
      pinnedIds: new Set<string>(),
    });
    const graph = mergeExtendedShardsIntoGraph(base, [shard]);

    // Move all taxonomy edges to the end so Phase 2 alone would be starved by maxEdges = 12
    const nonTax = graph.edges.filter((e) => e.kind !== "taxonomy");
    const tax = graph.edges.filter((e) => e.kind === "taxonomy");
    graph.edges = [...nonTax, ...tax];

    const frame = projectAndCullFrame(
      graph,
      { mode: "2d", zoom: 1.6, panX: 0, panY: 0, yaw: 0, pitch: 0 },
      { width: 1280, height: 800 },
      {
        filter: "all",
        scienceFilter: "astronomy",
        query: "",
        selectedId: "entry:corpus-ayah-2-164-astronomy",
        focusMode: false,
        maxEdges: 12,
      },
    );

    const drawnLeaf = frame.projectedMap.get("entry:corpus-ayah-2-164-astronomy");
    expect(drawnLeaf).toBeDefined();
    const hasParentEdge = frame.edges.some(
      (e) => e.kind === "taxonomy" && (e.from === "entry:corpus-ayah-2-164-astronomy" || e.to === "entry:corpus-ayah-2-164-astronomy"),
    );
    expect(hasParentEdge).toBe(true);
  });
});
