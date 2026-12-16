import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "./feature-flags";
import {
  DEFAULT_NATIVE_QURAN_API_BASE,
  getQuranApiBase,
  hydrateAyah,
  syncNow,
} from "./quran";
import { cacheVerses, countCachedVerses, getSyncMeta, saveSyncMeta } from "./store";
import { fetchPrayerTimes } from "./prayer";
import { computeLocalPrayerDay } from "./prayer-calc";

const ROOT = join(__dirname, "..", "..");

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

describe("v0.8.9 Hosted QF Proxy, Native Sync, Salah Fallback & Android Safe-Area", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.QF_CLIENT_ID;
    delete process.env.QF_CLIENT_SECRET;
    delete process.env.QF_ENV;
  });

  it("versionBump089: non-protected version sources match 0.8.9", () => {
    const pkg = JSON.parse(read("package.json")) as { version: string };
    const tauriConf = JSON.parse(read("src-tauri/tauri.conf.json")) as { version: string };
    const cargo = read("src-tauri/Cargo.toml");
    const sw = read("public/sw.js");
    expect(APP_VERSION).toBe("0.8.9");
    expect(pkg.version).toBe("0.8.9");
    expect(tauriConf.version).toBe("0.8.9");
    expect(cargo).toContain('version = "0.8.9"');
    expect(sw).toContain("sci-qh-shell-v2-0.8.9");
    expect(sw).toContain("sci-qh-runtime-v2-0.8.9");
  });

  it("proxyAllowlistSsrfAndNoSecretLeak: enforces allowlist, CORS, SSRF rejection & redacts secrets", async () => {
    // @ts-expect-error plain JS Vercel serverless handler
    const mod = await import("../../api/quran/[...path].js");
    mod._resetProxyStateForTests();
    process.env.QF_CLIENT_ID = "test-client-id";
    process.env.QF_CLIENT_SECRET = "SUPER_SECRET_NEVER_LEAK";
    process.env.QF_ENV = "production";

    const runReq = async (method: string, reqUrl: string) => {
      const headers: Record<string, string> = {};
      let body = "";
      const res = {
        statusCode: 200,
        setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; },
        end(chunk = "") { body += chunk; },
      };
      await mod.default({ method, url: reqUrl, headers: { "x-forwarded-for": "203.0.113.10" } }, res);
      return { status: res.statusCode, headers, body };
    };

    const opt = await runReq("OPTIONS", "/api/quran/status");
    expect(opt.status).toBe(204);
    expect(opt.headers["access-control-allow-origin"]).toBe("*");

    const badMethod = await runReq("POST", "/api/quran/status");
    expect(badMethod.status).toBe(405);

    const unknownRoute = await runReq("GET", "/api/quran/admin");
    expect(unknownRoute.status).toBe(404);

    const ssrf = await runReq("GET", "/api/quran/verses?surah=1&from=1&to=1&url=https://evil.example");
    expect(ssrf.status).toBe(400);
    expect(JSON.parse(ssrf.body).code).toBe("forbidden_param");

    const badSurah = await runReq("GET", "/api/quran/verses?surah=999&from=1&to=1");
    expect(badSurah.status).toBe(400);

    const fakeFetch = vi.fn(async (url: string) => {
      if (url.includes("/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "SECRET_OAUTH_TOKEN_XYZ", expires_in: 3600 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        verses: [{
          verse_key: "25:48",
          text_uthmani: "وَهُوَ الَّذِي أَرْسَلَ الرِّيَاحَ",
          translations: [{ text: "And it is He who sends the winds" }],
        }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fakeFetch);

    const ok = await runReq("GET", "/api/quran/verses?surah=25&from=48&to=48&lang=en");
    expect(ok.status).toBe(200);
    expect(ok.headers["access-control-allow-origin"]).toBe("*");
    expect(ok.body).not.toContain("SUPER_SECRET_NEVER_LEAK");
    expect(ok.body).not.toContain("SECRET_OAUTH_TOKEN_XYZ");
    const parsed = JSON.parse(ok.body);
    expect(parsed.environment).toBe("production");
    expect(parsed.verses[0]).toMatchObject({ surah: 25, ayah: 48 });
  });

  it("quranNativeBaseAndZeroVerseError: rejects HTML/empty 200s, preserves cache & hydrates 1:1 and 25:48", async () => {
    expect(getQuranApiBase("")).toBe("");
    expect(getQuranApiBase("https://custom.example.com/")).toBe("https://custom.example.com");
    expect(DEFAULT_NATIVE_QURAN_API_BASE).toBe("https://sci-qh-fork.vercel.app");

    // Seed good cache for 1:1 and 25:48
    await cacheVerses([
      {
        key: "1:1:en", surah: 1, ayah: 1, lang: "en", translationLang: "en",
        arabic: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",
        translation: "In the name of Allah",
        cachedAt: "2026-12-16T00:00:00.000Z",
      },
      {
        key: "25:48:en", surah: 25, ayah: 48, lang: "en", translationLang: "en",
        arabic: "وَهُوَ الَّذِي أَرْسَلَ الرِّيَاحَ",
        translation: "And it is He who sends the winds",
        cachedAt: "2026-12-16T00:00:00.000Z",
      },
    ]);
    await saveSyncMeta({ lastSyncAt: null, etag: null, status: "never" });
    const beforeCount = await countCachedVerses();
    expect(beforeCount).toBeGreaterThanOrEqual(2);

    // 1) HTTP 200 with 0 verses must return error, NOT stamp lastSyncAt, and preserve cache
    const empty200Fetch = vi.fn(async () => new Response(JSON.stringify({ verses: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
    const emptyRes = await syncNow("en", { fetchFn: empty200Fetch, envBase: DEFAULT_NATIVE_QURAN_API_BASE });
    expect(emptyRes.status).toBe("error");
    expect(emptyRes.lastSyncAt).toBeNull();
    expect(emptyRes.validatedCount).toBe(0);
    expect(await countCachedVerses()).toBe(beforeCount);

    // 2) HTTP 200 returning HTML fallback must return error and preserve cache
    const html200Fetch = vi.fn(async () => new Response("<!doctype html><html></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    })) as unknown as typeof fetch;
    const htmlRes = await syncNow("en", { fetchFn: html200Fetch, envBase: DEFAULT_NATIVE_QURAN_API_BASE });
    expect(htmlRes.status).toBe("error");
    expect(htmlRes.lastSyncAt).toBeNull();
    expect(await countCachedVerses()).toBe(beforeCount);
    expect((await getSyncMeta()).lastSyncAt).toBeNull();

    // 3) Cached 1:1 and 25:48 hydrate cleanly
    const r1 = await hydrateAyah({ surah: 1, ayahFrom: 1, ayahTo: 1, surahName: "Al-Fatihah" }, "en");
    const r2 = await hydrateAyah({ surah: 25, ayahFrom: 48, ayahTo: 48, surahName: "Al-Furqan" }, "en");
    expect(r1.state).toBe("ready");
    expect(r2.state).toBe("ready");
  });

  it("salahErrorTaxonomyAndLocalCalcFixture: Rajshahi local calc matches expected solar windows on API error", async () => {
    const rajshahi = {
      city: "Rajshahi",
      country: "Bangladesh",
      countryCode: "BD",
      latitude: 24.3745,
      longitude: 88.6042,
      source: "manual" as const,
    };

    const failFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;

    const res = await fetchPrayerTimes(rajshahi, 1, 1, "Asia/Dhaka", {
      force: true,
      now: new Date("2026-12-16T06:00:00Z"),
      fetchFn: failFetch,
    });

    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.calculatedOffline).toBe(true);
      expect(res.cache.source).toBe("local-calc");
      expect(res.diagnostic?.kind).toBe("network");
      expect(res.diagnostic?.code).toBe("ALADHAN_NETWORK_ERROR");
    }

    const day = computeLocalPrayerDay("2026-12-16", 24.3745, 88.6042, "Asia/Dhaka", 1, 1);
    expect(toMinutes(day.fajr)).toBeGreaterThanOrEqual(toMinutes("05:00"));
    expect(toMinutes(day.fajr)).toBeLessThanOrEqual(toMinutes("05:30"));
    expect(toMinutes(day.sunrise)).toBeGreaterThanOrEqual(toMinutes("06:25"));
    expect(toMinutes(day.sunrise)).toBeLessThanOrEqual(toMinutes("06:50"));
    expect(toMinutes(day.dhuhr)).toBeGreaterThanOrEqual(toMinutes("11:45"));
    expect(toMinutes(day.dhuhr)).toBeLessThanOrEqual(toMinutes("12:15"));
    expect(toMinutes(day.asr)).toBeGreaterThanOrEqual(toMinutes("15:20"));
    expect(toMinutes(day.asr)).toBeLessThanOrEqual(toMinutes("16:00"));
    expect(toMinutes(day.maghrib)).toBeGreaterThanOrEqual(toMinutes("17:10"));
    expect(toMinutes(day.maghrib)).toBeLessThanOrEqual(toMinutes("17:35"));
    expect(toMinutes(day.isha)).toBeGreaterThanOrEqual(toMinutes("18:25"));
    expect(toMinutes(day.isha)).toBeLessThanOrEqual(toMinutes("18:55"));
  });

  it("androidSafeAreaHudAndTextboxGuards: safe-top fallback, single-row HUD, and textbox constraints", () => {
    const compCss = read("src/styles/components.css");
    const appCss = read("src/styles/app.css");
    expect(compCss).toContain("--safe-top: max(env(safe-area-inset-top, 0px), var(--android-status-inset, 0px));");
    expect(compCss).toContain("padding: calc(1rem + var(--safe-top)) 1.25rem 1rem;");
    expect(compCss).toContain("padding: calc(0.45rem + var(--safe-top)) 0.75rem 0.45rem;");
    expect(compCss).toMatch(/@media \(max-width: 480px\)\s*\{\s*\.cb-hud-pill\s*\{[^}]*flex-wrap:\s*nowrap;/s);
    expect(compCss).toContain("min-width: 0;\n  max-width: 100%;\n  box-sizing: border-box;");
    expect(appCss).toContain(".city-search input {\n  flex: 1; min-width: 0; max-width: 100%;");
  });

  it("androidSigningAndWorkflowByteIdentical vs v0.8.6 baseline", () => {
    const out = execSync(
      "git diff --name-only v0.8.6 -- .github/workflows/release.yml scripts/configure-android-signing.py src-tauri/gen/android",
      { cwd: ROOT, encoding: "utf8" },
    ).trim();
    expect(out).toBe("");
  });
});
