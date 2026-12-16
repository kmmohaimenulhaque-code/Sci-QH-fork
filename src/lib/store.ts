// IndexedDB persistence (via idb): entries, Quran Content Sync cache,
// settings, sync metadata. Falls back to in-memory when IndexedDB is absent
// (tests, very old webviews) so the UI never hard-crashes.
import { openDB, type IDBPDatabase } from "idb";
import type { Entry } from "./types";
import { isLangCode, persistLang, type LangCode } from "./i18n";
import type { GeoPlace } from "./prayer";
import type { NotifyPrefs } from "./notify";

/** UI + ayah-translation language: one of the 13 app languages. */
export type Lang = LangCode;

export interface PrayerPrefs {
  place: GeoPlace | null; // null until location ladder resolves one
  method: number | null; // null = auto-suggested by country
  school: 0 | 1 | null; // null = auto
  suhoorBufferMin: 5 | 10 | 15;
  timezoneOverride: string | null; // null = Auto (device)
  lastTimezone: string | null; // for travel-change detection
}

export const DEFAULT_PRAYER_PREFS: PrayerPrefs = {
  place: null, method: null, school: null,
  suhoorBufferMin: 10, timezoneOverride: null, lastTimezone: null,
};

export interface Settings {
  lang: Lang;
  arabicSizeRem: number;
  bookmarks: string[];
  prayer: PrayerPrefs;
  notify: NotifyPrefs;
  showExtendedTiers?: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  lang: "en", arabicSizeRem: 1.75, bookmarks: [],
  prayer: { ...DEFAULT_PRAYER_PREFS },
  notify: {
    enabled: false,
    anchors: { suhoor: true, fajr: true, iftar: true, taraweeh: true, lastThird: false },
    sound: "signature",
    onboarded: false,
  },
  showExtendedTiers: false,
};

export interface CachedVerse {
  key: string; // `${surah}:${ayah}:${lang}` (lang = requested language)
  surah: number;
  ayah: number;
  lang: Lang;
  /** Language the translation text actually is (differs on English fallback). */
  translationLang?: Lang;
  arabic: string;
  translation: string;
  cachedAt: string; // ISO
}

export interface SyncMeta {
  lastSyncAt: string | null;
  etag: string | null;
  status: "never" | "ok" | "unconfigured" | "error";
  message?: string;
  /** Verse translations cached by the last successful sync (for i18n UI). */
  syncedCount?: number;
  fetchedCount?: number;
  validatedCount?: number;
  cachedCount?: number;
}

export const DEFAULT_SYNC_META: SyncMeta = { lastSyncAt: null, etag: null, status: "never" };

const DB_NAME = "sci-qh";
const DB_VERSION = 4;
/** Data migration version: bump + migrate in upgrade() when schema changes.
 *  v1 entries/cache/settings, v2 +kv, v3 corpus packs/read state in kv,
 *  v4 Complete Library stores (all hadith cards + ayah classification). */
export const DATA_VERSION = 4;

let dbPromise: Promise<IDBPDatabase> | null = null;
const memory = {
  entries: new Map<string, Entry>(),
  quranCache: new Map<string, CachedVerse>(),
  settings: null as Settings | null,
  syncMeta: null as SyncMeta | null,
  seeded: false,
  kv: new Map<string, unknown>(),
  libraryHadith: new Map<string, unknown>(),
  libraryAyahs: new Map<string, unknown>(),
};
const hasIDB = typeof indexedDB !== "undefined";

function db(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains("entries")) d.createObjectStore("entries", { keyPath: "id" });
        if (!d.objectStoreNames.contains("quranCache")) d.createObjectStore("quranCache", { keyPath: "key" });
        if (!d.objectStoreNames.contains("settings")) d.createObjectStore("settings");
        if (!d.objectStoreNames.contains("syncMeta")) d.createObjectStore("syncMeta");
        if (!d.objectStoreNames.contains("kv")) d.createObjectStore("kv");
        if (!d.objectStoreNames.contains("libraryHadith")) d.createObjectStore("libraryHadith", { keyPath: "i" });
        if (!d.objectStoreNames.contains("libraryAyahs")) d.createObjectStore("libraryAyahs", { keyPath: "k" });
      },
    });
  }
  return dbPromise;
}

/** Seed bundled entries on first run only; later imports/user edits win. */
export async function ensureSeeded(bundled: Entry[]): Promise<Entry[]> {
  if (!hasIDB) {
    if (!memory.seeded) {
      for (const e of bundled) if (!memory.entries.has(e.id)) memory.entries.set(e.id, e);
      memory.seeded = true;
    }
    return [...memory.entries.values()];
  }
  const d = await db();
  // Re-seed when the bundled set grows/changes (data expansions), so
  // returning users receive new entries. Bundled ids are refreshed;
  // user-imported entries with other ids are untouched.
  const seedMark = `bundled:${bundled.length}`;
  const seeded = await d.get("settings", "seeded");
  if (seeded !== seedMark) {
    const tx = d.transaction("entries", "readwrite");
    for (const e of bundled) await tx.store.put(e);
    await tx.done;
    await d.put("settings", seedMark, "seeded");
  }
  return (await d.getAll("entries")) as Entry[];
}

export async function getAllEntries(): Promise<Entry[]> {
  if (!hasIDB) return [...memory.entries.values()];
  return (await (await db()).getAll("entries")) as Entry[];
}

export async function putEntries(entries: Entry[]): Promise<void> {
  if (!hasIDB) { for (const e of entries) memory.entries.set(e.id, e); return; }
  const d = await db();
  const tx = d.transaction("entries", "readwrite");
  for (const e of entries) await tx.store.put(e);
  await tx.done;
}

export const SETTINGS_MIRROR_KEY = "sci-qh-settings-v1";

function readSettingsMirror(): Partial<Settings> | undefined {
  try {
    const raw = window.localStorage.getItem(SETTINGS_MIRROR_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    // Corrupt-one-key isolation: reset only SETTINGS_MIRROR_KEY, never clear other keys
    try { window.localStorage.removeItem(SETTINGS_MIRROR_KEY); } catch { /* ignore */ }
    return undefined;
  }
}

function writeSettingsMirror(settings: Settings): boolean {
  try {
    window.localStorage.setItem(SETTINGS_MIRROR_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    /* ignore unsupported / private mode */
  }
  return false;
}


export async function getSettings(): Promise<Settings> {
  let saved: Partial<Settings> | undefined;
  if (hasIDB) {
    try {
      saved = (await (await db()).get("settings", "app")) as Partial<Settings> | undefined;
    } catch {
      saved = undefined;
    }
  } else {
    saved = memory.settings ?? undefined;
  }
  if (!saved) {
    saved = readSettingsMirror();
  }
  const merged: Settings = {
    ...DEFAULT_SETTINGS, ...(saved ?? {}),
    prayer: { ...DEFAULT_PRAYER_PREFS, ...(saved?.prayer ?? {}) },
    notify: {
      ...DEFAULT_SETTINGS.notify, ...(saved?.notify ?? {}),
      anchors: { ...DEFAULT_SETTINGS.notify.anchors, ...(saved?.notify?.anchors ?? {}) },
    },
    showExtendedTiers: saved?.showExtendedTiers ?? false,
  };
  // Old installs stored only "en"|"bn"; anything unknown falls back to en.
  if (!isLangCode(merged.lang)) merged.lang = "en";
  return merged;
}

export async function saveSettings(settings: Settings): Promise<void> {
  persistLang(settings.lang); // localStorage mirror for pre-paint dir/lang
  writeSettingsMirror(settings);
  memory.settings = settings;
  if (!hasIDB) return;
  try {
    await (await db()).put("settings", settings, "app");
  } catch {
    /* mirror in localStorage already written */
  }
}

export function verseKey(surah: number, ayah: number, lang: Lang): string {
  return `${surah}:${ayah}:${lang}`;
}

export async function getCachedVerses(
  surah: number, from: number, to: number, lang: Lang,
): Promise<CachedVerse[] | null> {
  const out: CachedVerse[] = [];
  for (let ayah = from; ayah <= to; ayah++) {
    const key = verseKey(surah, ayah, lang);
    const hit = hasIDB
      ? ((await (await db()).get("quranCache", key)) as CachedVerse | undefined)
      : memory.quranCache.get(key);
    if (!hit) return null; // all-or-nothing: never show a partial range as complete
    out.push(hit);
  }
  return out;
}

export async function cacheVerses(verses: CachedVerse[]): Promise<void> {
  if (!hasIDB) { for (const v of verses) memory.quranCache.set(v.key, v); return; }
  const d = await db();
  const tx = d.transaction("quranCache", "readwrite");
  for (const v of verses) await tx.store.put(v);
  await tx.done;
}

export async function countCachedVerses(): Promise<number> {
  if (!hasIDB) return memory.quranCache.size;
  return (await db()).count("quranCache");
}

export async function getSyncMeta(): Promise<SyncMeta> {
  if (!hasIDB) return memory.syncMeta ?? { ...DEFAULT_SYNC_META };
  const saved = (await (await db()).get("syncMeta", "quran")) as SyncMeta | undefined;
  return saved ?? { ...DEFAULT_SYNC_META };
}

export async function saveSyncMeta(meta: SyncMeta): Promise<void> {
  if (!hasIDB) { memory.syncMeta = meta; return; }
  await (await db()).put("syncMeta", meta, "quran");
}

/** Generic key-value persistence (prayer cache, streak/map state). */
export async function kvGet<T>(key: string): Promise<T | undefined> {
  if (!hasIDB) return memory.kv.get(key) as T | undefined;
  return (await (await db()).get("kv", key)) as T | undefined;
}

export async function kvPut(key: string, value: unknown): Promise<void> {
  if (!hasIDB) { memory.kv.set(key, value); return; }
  await (await db()).put("kv", value, key);
}

/** Complete Library persistence: every hadith card + ayah classification. */
export async function putLibraryHadith<T extends { i: string }>(items: T[]): Promise<void> {
  if (!hasIDB) { for (const x of items) memory.libraryHadith.set(x.i, x); return; }
  const d = await db();
  const tx = d.transaction("libraryHadith", "readwrite");
  for (const x of items) void tx.store.put(x);
  await tx.done;
}
export async function putLibraryAyahs<T extends { k: string }>(items: T[]): Promise<void> {
  if (!hasIDB) { for (const x of items) memory.libraryAyahs.set(x.k, x); return; }
  const d = await db();
  const tx = d.transaction("libraryAyahs", "readwrite");
  for (const x of items) void tx.store.put(x);
  await tx.done;
}
export async function getAllLibraryHadith<T>(): Promise<T[]> {
  if (!hasIDB) return [...memory.libraryHadith.values()] as T[];
  return (await (await db()).getAll("libraryHadith")) as T[];
}
export async function getAllLibraryAyahs<T>(): Promise<T[]> {
  if (!hasIDB) return [...memory.libraryAyahs.values()] as T[];
  return (await (await db()).getAll("libraryAyahs")) as T[];
}
export async function countLibrary(): Promise<{ hadith: number; ayahs: number }> {
  if (!hasIDB) return { hadith: memory.libraryHadith.size, ayahs: memory.libraryAyahs.size };
  const d = await db();
  return { hadith: await d.count("libraryHadith"), ayahs: await d.count("libraryAyahs") };
}
export async function clearLibrary(): Promise<void> {
  memory.libraryHadith.clear();
  memory.libraryAyahs.clear();
  if (!hasIDB) return;
  const d = await db();
  await d.clear("libraryHadith");
  await d.clear("libraryAyahs");
}
