// Quran Foundation Content Sync client, via the backend proxy (Tier 4):
//   GET /api/quran/status
//   GET /api/quran/verses?surah=&from=&to=&lang=<one of 13 app languages>
//   GET /api/quran/sync?keys=23:12,...&lang=<lang>
// Ayah text is NEVER bundled. It hydrates from this device's IndexedDB cache
// first, then the proxy when online. Native Tauri builds (AppImage/APK/etc.)
// resolve against VITE_QURAN_API_BASE or DEFAULT_NATIVE_QURAN_API_BASE.
import type { AyahRef } from "./types";
import { bundledEntries } from "./taxonomy";
import { isLangCode } from "./i18n";
import {
  cacheVerses, getAllEntries, getCachedVerses, getSyncMeta, kvPut,
  saveSyncMeta, verseKey,
  type CachedVerse, type Lang, type SyncMeta,
} from "./store";
import { chunkKeys } from "./engage";

export type { Lang };

/** Public hosted proxy fallback for native Tauri builds (never holds secrets). */
export const DEFAULT_NATIVE_QURAN_API_BASE = "https://sci-qh-fork.vercel.app";

export function isNativeWebview(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  if ("__TAURI_INTERNALS__" in w || "__TAURI__" in w) return true;
  const proto = window.location?.protocol ?? "";
  const host = window.location?.hostname ?? "";
  return proto === "tauri:" || host === "tauri.localhost";
}

export function getQuranApiBase(envBase?: string): string {
  const fromEnv = (envBase ?? import.meta.env?.VITE_QURAN_API_BASE ?? "").trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  return isNativeWebview() ? DEFAULT_NATIVE_QURAN_API_BASE : "";
}

export function quranApiUrl(path: string, envBase?: string): string {
  const base = getQuranApiBase(envBase);
  return `${base}${path}`;
}

export interface VerseText { surah: number; ayah: number; arabic: string; translation: string }

export type HydrationState = "ready" | "not-synced" | "unconfigured" | "offline" | "error";

export interface HydrationResult {
  state: HydrationState;
  verses: VerseText[];
  source: "cache" | "network" | "none";
  /** Language the translation text actually is. */
  translationLang: Lang;
  /** True when English is shown because no translation exists/is cached
   *  for the requested language. The UI must label this. */
  fallback: boolean;
  message: string;
}

export interface QuranStatus {
  configured: boolean;
  reachable: boolean;
  kind: "configured" | "unconfigured" | "offline" | "http";
  httpStatus?: number;
  message: string;
}

export const REFRESH_DAYS = 7;

export function needsRefresh(meta: SyncMeta, now: Date = new Date()): boolean {
  if (!meta.lastSyncAt) return true;
  const ageMs = now.getTime() - new Date(meta.lastSyncAt).getTime();
  return ageMs > REFRESH_DAYS * 24 * 60 * 60 * 1000;
}

export function daysUntilRefresh(meta: SyncMeta, now: Date = new Date()): number | null {
  if (!meta.lastSyncAt) return null;
  const due = new Date(meta.lastSyncAt).getTime() + REFRESH_DAYS * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((due - now.getTime()) / (24 * 60 * 60 * 1000)));
}

async function fetchJSON(
  url: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 12_000,
): Promise<{ status: number; body: unknown; nonJson: boolean }> {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetchFn(url, {
      headers: { accept: "application/json" },
      signal: ctrl ? ctrl.signal : undefined,
    });
    const ct = (res.headers?.get?.("content-type") || "").toLowerCase();
    if (ct && !ct.includes("application/json") && !ct.includes("+json")) {
      return { status: res.status, body: null, nonJson: true };
    }
    try {
      const body = await res.json();
      return { status: res.status, body, nonJson: false };
    } catch {
      return { status: res.status, body: null, nonJson: true };
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export async function fetchQuranStatus(
  opts: { fetchFn?: typeof fetch; envBase?: string } = {},
): Promise<QuranStatus> {
  try {
    const { status, body, nonJson } = await fetchJSON(
      quranApiUrl("/api/quran/status", opts.envBase),
      opts.fetchFn,
    );
    if (nonJson) {
      return {
        configured: false, reachable: true, kind: "http", httpStatus: status,
        message: `Sync service returned non-JSON (HTTP ${status}) — proxy URL or rewrite misrouted.`,
      };
    }
    if (isObj(body)) {
      const configured = body.configured === true || body.ok === true;
      const message = typeof body.message === "string"
        ? body.message
        : configured
          ? "Quran Foundation Content Sync is configured."
          : "Quran Foundation credentials are not configured on the server yet.";
      return {
        configured, reachable: true,
        kind: configured ? "configured" : "unconfigured",
        message,
      };
    }
    if (status === 501 || status === 503) {
      return {
        configured: false, reachable: true, kind: "unconfigured",
        message: "Quran Foundation credentials are not configured on the server yet.",
      };
    }
    return {
      configured: false, reachable: true, kind: "http", httpStatus: status,
      message: `Sync service answered HTTP ${status}.`,
    };
  } catch {
    return {
      configured: false, reachable: false, kind: "offline",
      message: "Offline — showing only what is already synced on this device.",
    };
  }
}

/** Tolerantly normalise proxy verse payloads into VerseText[]. */
function normaliseVerses(body: unknown, ref: AyahRef): VerseText[] {
  const list: unknown[] = Array.isArray(body)
    ? body
    : isObj(body) && Array.isArray(body.verses) ? body.verses : [];
  const out: VerseText[] = [];
  list.forEach((raw, i) => {
    if (!isObj(raw)) return;
    const ayah = typeof raw.ayah === "number" ? raw.ayah
      : typeof raw.verseNumber === "number" ? raw.verseNumber
      : typeof raw.verse_number === "number" ? raw.verse_number
      : ref.ayahFrom + i;
    const arabic = [raw.arabic, raw.textUthmani, raw.text_uthmani, raw.text]
      .find((v): v is string => typeof v === "string" && v.length > 0) ?? "";
    let translation = "";
    if (typeof raw.translation === "string") translation = raw.translation;
    else if (Array.isArray(raw.translations) && isObj(raw.translations[0])) {
      const t = raw.translations[0].text;
      if (typeof t === "string") translation = t;
    }
    if (arabic) out.push({ surah: ref.surah, ayah, arabic, translation });
  });
  return out.sort((a, b) => a.ayah - b.ayah);
}

function fromCache(cached: CachedVerse[], requested: Lang, message: string): HydrationResult {
  const translationLang = cached[0]?.translationLang ?? cached[0]?.lang ?? requested;
  return {
    state: "ready", source: "cache",
    verses: cached.map(({ surah, ayah, arabic, translation }) => ({ surah, ayah, arabic, translation })),
    translationLang,
    fallback: translationLang !== requested,
    message,
  };
}

export async function hydrateAyah(
  ref: AyahRef,
  lang: Lang,
  opts: { fetchFn?: typeof fetch; envBase?: string } = {},
): Promise<HydrationResult> {
  const cached = await getCachedVerses(ref.surah, ref.ayahFrom, ref.ayahTo, lang);
  if (cached) return fromCache(cached, lang, "From this device's Content Sync cache.");

  const englishCache = lang === "en"
    ? null
    : await getCachedVerses(ref.surah, ref.ayahFrom, ref.ayahTo, "en");
  const englishFallback = (message: string): HydrationResult | null =>
    englishCache ? fromCache(englishCache, lang, message) : null;

  const placeholder = (
    state: HydrationState, message: string,
  ): HydrationResult =>
    englishFallback(message) ?? {
      state, source: "none", verses: [], translationLang: lang, fallback: false, message,
    };

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return placeholder(
      "offline",
      "Offline and not synced yet — connect once to sync this ayah to your device.",
    );
  }
  try {
    const url = quranApiUrl(
      `/api/quran/verses?surah=${ref.surah}&from=${ref.ayahFrom}&to=${ref.ayahTo}&lang=${lang}`,
      opts.envBase,
    );
    const { status, body, nonJson } = await fetchJSON(url, opts.fetchFn);
    if (nonJson) {
      return placeholder("error", `Sync service returned non-JSON (HTTP ${status}) — proxy misrouted.`);
    }
    if (status === 501 || status === 503 || (isObj(body) && body.configured === false)) {
      return placeholder(
        "unconfigured",
        "Quran Foundation credentials are not configured yet, so ayah text cannot sync. The reference above is exact; no text is faked.",
      );
    }
    if (status < 200 || status >= 300) {
      return placeholder("error", `Sync service answered HTTP ${status}. Try Sync now in the Vault.`);
    }
    const verses = normaliseVerses(body, ref);
    const expected = ref.ayahTo - ref.ayahFrom + 1;
    if (verses.length < expected) {
      return placeholder("not-synced", "Not synced yet — the sync service returned no text for this ayah.");
    }
    const translationLang: Lang =
      isObj(body) && isLangCode(body.translationLang) ? body.translationLang : lang;
    const now = new Date().toISOString();
    const toCache: CachedVerse[] = verses.map((v) => ({
      key: verseKey(v.surah, v.ayah, lang), surah: v.surah, ayah: v.ayah, lang,
      translationLang,
      arabic: v.arabic, translation: v.translation, cachedAt: now,
    }));
    await cacheVerses(toCache);
    return {
      state: "ready", source: "network", verses, translationLang,
      fallback: translationLang !== lang,
      message: "Synced via Quran Foundation Content Sync.",
    };
  } catch {
    return placeholder("offline", "Could not reach the sync service, and this ayah is not cached yet.");
  }
}

/**
 * Run a sync round-trip and record metadata.
 * - Rejects non-JSON / HTML 200 responses.
 * - Treats HTTP 200 with 0 validated verses as an ERROR (never stamps lastSyncAt or status "ok").
 * - Never wipes a previously cached verse store on empty/failed responses.
 */
export async function syncNow(
  preferredLang: Lang = "en",
  opts: { fetchFn?: typeof fetch; envBase?: string } = {},
): Promise<SyncMeta> {
  const prev = await getSyncMeta();
  try {
    const keys = new Set<string>();
    const installed = await getAllEntries().catch(() => bundledEntries);
    for (const e of [...bundledEntries, ...installed]) {
      if (e.type !== "ayah" || !e.ayah) continue;
      for (let a = e.ayah.ayahFrom; a <= e.ayah.ayahTo; a++) keys.add(`${e.ayah.surah}:${a}`);
    }
    const allKeys = [...keys];
    const langs: Lang[] = [...new Set<Lang>(["en", "bn", preferredLang])];
    let fetched = 0;
    let validated = 0;
    let etag = prev.etag;
    const failedBatches: string[] = [];
    const stagedToCache: CachedVerse[] = [];

    for (const lang of langs) {
      for (const batch of chunkKeys(allKeys, 300)) {
        const url = quranApiUrl(`/api/quran/sync?keys=${batch.join(",")}&lang=${lang}`, opts.envBase);
        let { status, body, nonJson } = await fetchJSON(url, opts.fetchFn);
        if (status >= 500) {
          await new Promise((r) => setTimeout(r, 800));
          ({ status, body, nonJson } = await fetchJSON(url, opts.fetchFn));
        }
        if (nonJson) {
          const meta: SyncMeta = {
            ...prev,
            status: "error",
            fetchedCount: fetched,
            validatedCount: validated,
            cachedCount: 0,
            message: `Sync service returned non-JSON (HTTP ${status}); existing cache preserved.`,
          };
          await saveSyncMeta(meta);
          return meta;
        }
        if (status >= 500) { failedBatches.push(`${lang}:${batch[0]}..${batch.length}`); continue; }
        if (status === 501 || status === 503 || (isObj(body) && body.configured === false)) {
          const meta: SyncMeta = {
            ...prev,
            status: "unconfigured",
            fetchedCount: fetched,
            validatedCount: validated,
            cachedCount: 0,
            message: "Quran Foundation credentials are not configured on the server yet.",
          };
          await saveSyncMeta(meta);
          return meta;
        }
        if (status < 200 || status >= 300) {
          const meta: SyncMeta = {
            ...prev,
            status: "error",
            fetchedCount: fetched,
            validatedCount: validated,
            cachedCount: 0,
            message: `Sync failed (HTTP ${status}).`,
          };
          await saveSyncMeta(meta);
          return meta;
        }
        if (isObj(body) && typeof body.etag === "string") etag = body.etag;
        const translationLang: Lang =
          isObj(body) && isLangCode(body.translationLang) ? body.translationLang : lang;
        const verses = isObj(body) && Array.isArray(body.verses) ? body.verses : [];
        fetched += verses.length;
        const now = new Date().toISOString();
        for (const v of verses) {
          if (
            !isObj(v) ||
            typeof v.surah !== "number" ||
            typeof v.ayah !== "number" ||
            typeof v.arabic !== "string" ||
            v.arabic.length === 0
          ) {
            continue;
          }
          stagedToCache.push({
            key: verseKey(v.surah, v.ayah, lang),
            surah: v.surah,
            ayah: v.ayah,
            lang,
            translationLang,
            arabic: v.arabic,
            translation: typeof v.translation === "string" ? v.translation : "",
            cachedAt: now,
          });
          validated += 1;
        }
      }
    }

    if (validated === 0) {
      const meta: SyncMeta = {
        ...prev,
        status: "error",
        fetchedCount: fetched,
        validatedCount: 0,
        cachedCount: 0,
        message: "Sync returned 0 valid verses; existing cache preserved.",
      };
      await saveSyncMeta(meta);
      return meta;
    }

    await cacheVerses(stagedToCache);
    await kvPut("syncRetryQueue", failedBatches).catch(() => undefined);
    const meta: SyncMeta = {
      lastSyncAt: new Date().toISOString(),
      etag,
      status: "ok",
      syncedCount: validated,
      fetchedCount: fetched,
      validatedCount: validated,
      cachedCount: stagedToCache.length,
      message: `Content Sync complete: ${stagedToCache.length} verse translations cached on this device.`,
    };
    await saveSyncMeta(meta);
    return meta;
  } catch {
    const meta: SyncMeta = {
      ...prev,
      status: "error",
      message: "Could not reach sync service — existing cache preserved.",
    };
    await saveSyncMeta(meta);
    return meta;
  }
}

export async function maybeAutoRefresh(lang: Lang = "en"): Promise<SyncMeta> {
  const meta = await getSyncMeta();
  if (!needsRefresh(meta)) return meta;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return meta;
  return syncNow(lang);
}
