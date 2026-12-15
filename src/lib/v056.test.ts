import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveCorpusEntry, sha256HexBytes, type PackFile, type PackManifest } from "./corpus";
import { href, normalizeEntryIdCandidates, parseHash } from "./router";

const ROOT = resolve(__dirname, "../..");

async function makeMockPackFixture() {
  const pack: PackFile = {
    version: 1,
    science: "physics",
    entries: [
      {
        id: "bukhari:123-physics",
        type: "hadith",
        title: "Light & Refraction",
        topicPath: ["physics", "light-optics", "light-and-darkness"],
        explanation: "Test entry",
        strength: "direct-mention",
        scienceCitations: [],
        relatedIds: [],
        reviewerStatus: "verified",
        tier: "qaf-verified",
        canonicalId: "bukhari:123-physics",
        sourceUrl: "https://sunnah.com/bukhari:123",
      },
    ],
  };
  const packBytes = new TextEncoder().encode(JSON.stringify(pack));
  const sha = await sha256HexBytes(packBytes);
  const manifest: PackManifest = {
    version: 1,
    generatedAt: "2026-12-15T00:00:00Z",
    packs: [
      {
        science: "physics",
        file: "physics.json",
        ayahs: 0,
        hadith: 1,
        total: 1,
        bytes: packBytes.byteLength,
        sha256: sha,
      },
    ],
  };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  return { packBytes, manifestBytes };
}

function jsonResponse(bytes: Uint8Array, status = 200, contentType = "application/json"): Response {
  return new Response(new TextDecoder().decode(bytes), { status, headers: { "content-type": contentType } });
}

describe("v0.5.6 live Not-found defence-in-depth", () => {
  it("resolves slow pack fetch cleanly without flashing not-found", async () => {
    const { packBytes, manifestBytes } = await makeMockPackFixture();
    let releasePack!: () => void;
    const gate = new Promise<void>((r) => { releasePack = r; });

    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("manifest.json")) return jsonResponse(manifestBytes);
      await gate;
      return jsonResponse(packBytes);
    };

    let settled = false;
    const p = resolveCorpusEntry("bukhari:123-physics", { baseUrl: "/test-slow/", fetchFn }).then((res) => {
      settled = true;
      return res;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    releasePack();
    const res = await p;
    expect(res.status).toBe("found");
    if (res.status === "found") expect(res.entry.id).toBe("bukhari:123-physics");
  });

  it("DOUBLE-RESOLVE regression: resolves the same Full Corpus id twice (pack already in IDB) without returning not-found", async () => {
    const { packBytes, manifestBytes } = await makeMockPackFixture();
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("manifest.json")) return jsonResponse(manifestBytes);
      return jsonResponse(packBytes);
    };

    const first = await resolveCorpusEntry("bukhari:123-physics", { baseUrl: "/test-double/", fetchFn });
    const second = await resolveCorpusEntry("bukhari:123-physics", { baseUrl: "/test-double/", fetchFn });
    expect(first.status).toBe("found");
    expect(second.status).toBe("found");
    if (first.status === "found" && second.status === "found") {
      expect(second.entry.id).toBe(first.entry.id);
      expect(second.packEntries.length).toBeGreaterThan(0);
    }
  });

  it("returns error (never false not-found) on pack 404 or HTML-instead-of-JSON", async () => {
    const { manifestBytes } = await makeMockPackFixture();

    const fetch404: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("manifest.json")) return jsonResponse(manifestBytes);
      return new Response("Not Found", { status: 404 });
    };
    const res404 = await resolveCorpusEntry("bukhari:123-physics", { baseUrl: "/test-404/", fetchFn: fetch404 });
    expect(res404.status).toBe("error");

    const fetchHtml: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("manifest.json")) return jsonResponse(manifestBytes);
      return new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    };
    const resHtml = await resolveCorpusEntry("bukhari:123-physics", { baseUrl: "/test-html/", fetchFn: fetchHtml });
    expect(resHtml.status).toBe("error");
    if (resHtml.status === "error") expect(resHtml.error).toContain("HTML instead of JSON");
  });

  it("recovers from iOS Safari transient fetch failure and stale-cache checksum mismatch via retry", async () => {
    const { packBytes, manifestBytes } = await makeMockPackFixture();
    let packCalls = 0;
    const fetchTransient: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("manifest.json")) return jsonResponse(manifestBytes);
      packCalls++;
      if (packCalls === 1) throw new TypeError("Load failed");
      return jsonResponse(packBytes);
    };
    const resRetry = await resolveCorpusEntry("bukhari:123-physics", { baseUrl: "/test-ios-retry/", fetchFn: fetchTransient });
    expect(resRetry.status).toBe("found");
    expect(packCalls).toBe(2);

    const staleManifest: PackManifest = {
      version: 1,
      generatedAt: "2026-12-14T00:00:00Z",
      packs: [{ science: "physics", file: "physics.json", ayahs: 0, hadith: 1, total: 1, bytes: 10, sha256: "0".repeat(64) }],
    };
    let manifestCalls = 0;
    const fetchStale: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("manifest.json")) {
        manifestCalls++;
        return manifestCalls === 1
          ? jsonResponse(new TextEncoder().encode(JSON.stringify(staleManifest)))
          : jsonResponse(manifestBytes);
      }
      return jsonResponse(packBytes);
    };
    const resStale = await resolveCorpusEntry("bukhari:123-physics", { baseUrl: "/test-stale/", fetchFn: fetchStale });
    expect(resStale.status).toBe("found");
    expect(manifestCalls).toBe(2);
  });

  it("handles double-encoded / special-char deep links and returns not-found only for genuinely unknown IDs", async () => {
    const { packBytes, manifestBytes } = await makeMockPackFixture();
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("manifest.json")) return jsonResponse(manifestBytes);
      return jsonResponse(packBytes);
    };

    const route = parseHash(href.entry("bukhari:123-physics"));
    expect(route).toEqual({ name: "entry", id: "bukhari:123-physics" });

    expect(normalizeEntryIdCandidates("entry:bukhari%253A123-physics")).toContain("bukhari:123-physics");
    const resDouble = await resolveCorpusEntry("bukhari%3A123-physics", { baseUrl: "/test-enc/", fetchFn });
    expect(resDouble.status).toBe("found");

    const resMissPack = await resolveCorpusEntry("nonexistent-999-physics", { baseUrl: "/test-miss/", fetchFn });
    expect(resMissPack.status).toBe("not-found");

    const resMissUnknown = await resolveCorpusEntry("completely-unknown-id", { baseUrl: "/test-miss2/", fetchFn });
    expect(resMissUnknown.status).toBe("not-found");
  });

  it("verifies sw.js cache bump, vercel.json rewrite exclusions, and App.tsx entry/share lazy resolution", () => {
    const sw = readFileSync(resolve(ROOT, "public/sw.js"), "utf8");
    expect(sw).toContain("sci-qh-shell-v2-0.5.6");
    expect(sw).toContain("sci-qh-runtime-v2-0.5.6");
    expect(sw).toContain('url.pathname.startsWith("/packs/")');

    const vercel = readFileSync(resolve(ROOT, "vercel.json"), "utf8");
    expect(vercel).toContain("/((?!api/|packs/|data/|assets/|locales/).*)");

    const app = readFileSync(resolve(ROOT, "src/App.tsx"), "utf8");
    expect(app).toContain('state.kind === "found"');
    expect(app).toContain('route.scope === "card"');
    expect(app).toContain("onResolved={onPackResolved}");
    expect(app).toContain("onResolvedRef");
  });
});
