// Unified persistence layer (sciqh-user-v1) with v1 -> v2 migration,
// rollback snapshot, multi-tab onversionchange safety, Study Spaces,
// and full reload/restart state restoration across all subsystems.

import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import type { LangCode } from "./i18n";
import type { ThemeId } from "./theme";

export const USER_DB_NAME = "sciqh-user-v1";
export const USER_DB_VERSION = 2;
export const PERSIST_STORAGE_KEY = "sciqh_persisted_state_v2";
export const V1_SNAPSHOT_KEY = "sciqh_pre_migration_v1_snapshot";
export const SCHEMA_VERSION = 2;

export type StudySpaceId = "personal" | "family" | "halaqah";

export interface WireStylePref {
  color: string;
  alpha: number;
  thickness: number;
  curve: "curved" | "straight";
  arrow: boolean;
}

export interface PersistedFilterState {
  query: string;
  sources: string[];
  topics: string[];
  science12: string[];
  grades: string[];
  narrator: string;
  langOnly: boolean;
  wireColors: string[];
  boardStatus: "all" | "pinned" | "unpinned";
  searchType?: "all" | "ayah" | "hadith";
  ayahByAyahSort?: boolean;
  searchOnlyGems?: boolean;
}

export interface PersistedMapState {
  focusId: string | null;
  pipeline40kMode: boolean;
  selectedBoardForMap: string | null;
  fullRenderGpu: boolean;
  myConnectionsOverlay: boolean;
  expandedBranch: string[];
  zoom: number;
}

export interface PersistedBooksState {
  bookId: string;
  kitabSlug: string;
  topicId: string;
  scrollOffset: number;
}

export interface PersistedUpdaterState {
  lastCheckedAt: string | null;
  latestKnownVersion: string | null;
  autoCheckOptIn: boolean;
}

export interface PersistedSettingsState {
  schemaVersion: number;
  activeSpace: StudySpaceId;
  theme: ThemeId | null;
  lang: LangCode | null;
  aiSuggestionsOptIn: boolean;
  savedPalettes: string[];
  lastWireStyle: WireStylePref;
  activeCaseBoardId: string | null;
  map: PersistedMapState;
  books: PersistedBooksState;
  filters: PersistedFilterState;
  updater: PersistedUpdaterState;
  lastBackupAt: string | null;
}

export function createDefaultSettings(): PersistedSettingsState {
  return {
    schemaVersion: SCHEMA_VERSION,
    activeSpace: "personal",
    theme: null,
    lang: null,
    aiSuggestionsOptIn: false,
    savedPalettes: ["#d4af37", "#dc2626", "#2563eb", "#059669", "#9333ea", "#ea580c"],
    lastWireStyle: {
      color: "#d4af37",
      alpha: 0.9,
      thickness: 2.2,
      curve: "curved",
      arrow: true,
    },
    activeCaseBoardId: null,
    map: {
      focusId: null,
      pipeline40kMode: false,
      selectedBoardForMap: null,
      fullRenderGpu: false,
      myConnectionsOverlay: false,
      expandedBranch: [],
      zoom: 1,
    },
    books: {
      bookId: "bukhari",
      kitabSlug: "",
      topicId: "",
      scrollOffset: 0,
    },
    filters: {
      query: "",
      sources: [],
      topics: [],
      science12: [],
      grades: [],
      narrator: "",
      langOnly: false,
      wireColors: [],
      boardStatus: "all",
      searchType: "all",
      ayahByAyahSort: false,
      searchOnlyGems: false,
    },
    updater: {
      lastCheckedAt: null,
      latestKnownVersion: null,
      autoCheckOptIn: false,
    },
    lastBackupAt: null,
  };
}

export function detectOsDefaults(): { theme: ThemeId; lang: LangCode } {
  let theme: ThemeId = "ivory";
  let lang: LangCode = "en";
  try {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)")?.matches) {
      theme = "obsidian";
    }
    const navLang = (typeof navigator !== "undefined" ? navigator.language : "en").slice(0, 2).toLowerCase();
    const supported: LangCode[] = ["en", "fr", "ar", "fa", "es", "pt", "de", "ru", "zh", "hi", "ur", "bn", "id", "ja"];
    if (supported.includes(navLang as LangCode)) {
      lang = navLang as LangCode;
    }
  } catch {
    /* ignore */
  }
  return { theme, lang };
}

export function migrateV1ToV2(rawV1: Record<string, unknown>): PersistedSettingsState {
  try {
    localStorage.setItem(
      V1_SNAPSHOT_KEY,
      JSON.stringify({ capturedAt: new Date().toISOString(), data: rawV1 }),
    );
  } catch {
    /* ignore */
  }
  const base = createDefaultSettings();
  if (typeof rawV1.theme === "string") base.theme = rawV1.theme as ThemeId;
  if (typeof rawV1.lang === "string") base.lang = rawV1.lang as LangCode;
  if (rawV1.filters && typeof rawV1.filters === "object") {
    base.filters = { ...base.filters, ...(rawV1.filters as Partial<PersistedFilterState>) };
  }
  if (rawV1.books && typeof rawV1.books === "object") {
    base.books = { ...base.books, ...(rawV1.books as Partial<PersistedBooksState>) };
  }
  if (rawV1.map && typeof rawV1.map === "object") {
    base.map = { ...base.map, ...(rawV1.map as Partial<PersistedMapState>) };
  }
  return base;
}

export function rollbackV2ToV1Snapshot(): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(V1_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: Record<string, unknown> };
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

export function loadPersistedSettings(): PersistedSettingsState {
  const defaults = createDefaultSettings();
  try {
    const raw = localStorage.getItem(PERSIST_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if ((parsed.schemaVersion as number | undefined) === 1 || parsed.schemaVersion === undefined) {
      const migrated = migrateV1ToV2(parsed);
      savePersistedSettings(migrated);
      return migrated;
    }
    if ((parsed.schemaVersion as number) > SCHEMA_VERSION) {
      // Newer backup/schema: return defaults safely without corrupting fields
      return defaults;
    }
    return {
      ...defaults,
      ...(parsed as Partial<PersistedSettingsState>),
      map: { ...defaults.map, ...(parsed.map as Partial<PersistedMapState> | undefined) },
      books: { ...defaults.books, ...(parsed.books as Partial<PersistedBooksState> | undefined) },
      filters: { ...defaults.filters, ...(parsed.filters as Partial<PersistedFilterState> | undefined) },
      updater: { ...defaults.updater, ...(parsed.updater as Partial<PersistedUpdaterState> | undefined) },
      lastWireStyle: { ...defaults.lastWireStyle, ...(parsed.lastWireStyle as Partial<WireStylePref> | undefined) },
    };
  } catch {
    return defaults;
  }
}

export function savePersistedSettings(state: PersistedSettingsState): void {
  try {
    localStorage.setItem(
      PERSIST_STORAGE_KEY,
      JSON.stringify({ ...state, schemaVersion: SCHEMA_VERSION }),
    );
  } catch {
    /* ignore */
  }
}

export function updatePersistedSettings(
  patch: Partial<PersistedSettingsState>,
): PersistedSettingsState {
  const cur = loadPersistedSettings();
  const next: PersistedSettingsState = {
    ...cur,
    ...patch,
    map: patch.map ? { ...cur.map, ...patch.map } : cur.map,
    books: patch.books ? { ...cur.books, ...patch.books } : cur.books,
    filters: patch.filters ? { ...cur.filters, ...patch.filters } : cur.filters,
    updater: patch.updater ? { ...cur.updater, ...patch.updater } : cur.updater,
    lastWireStyle: patch.lastWireStyle ? { ...cur.lastWireStyle, ...patch.lastWireStyle } : cur.lastWireStyle,
  };
  savePersistedSettings(next);
  return next;
}

export function resetPersistedToOsDefaults(): PersistedSettingsState {
  const os = detectOsDefaults();
  const next = {
    ...createDefaultSettings(),
    theme: os.theme,
    lang: os.lang,
  };
  savePersistedSettings(next);
  return next;
}

export function openUserDatabaseWithMultiTabGuard(onVersionChange?: () => void): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(USER_DB_NAME, USER_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("boards")) db.createObjectStore("boards", { keyPath: "id" });
        if (!db.objectStoreNames.contains("attachments")) db.createObjectStore("attachments", { keyPath: "id" });
        if (!db.objectStoreNames.contains("packs_meta")) db.createObjectStore("packs_meta", { keyPath: "id" });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          onVersionChange?.();
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface FullBackupPayload {
  schemaVersion: number;
  exportedAt: string;
  mode: "notes-only" | "full";
  settings: PersistedSettingsState;
  boardsJson: string;
  attachments?: Record<string, string>;
}

export function buildBackupZip(payload: FullBackupPayload): Uint8Array {
  const files: Record<string, Uint8Array> = {
    "manifest.json": strToU8(
      JSON.stringify({
        app: "sci-qh",
        schemaVersion: SCHEMA_VERSION,
        exportedAt: payload.exportedAt,
        mode: payload.mode,
      }),
    ),
    "settings.json": strToU8(JSON.stringify(payload.settings, null, 2)),
    "boards.json": strToU8(payload.boardsJson),
  };
  if (payload.mode === "full" && payload.attachments) {
    for (const [name, dataUrl] of Object.entries(payload.attachments)) {
      const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_");
      files[`attachments/${safeName}.txt`] = strToU8(dataUrl);
    }
  }
  return zipSync(files, { level: 6 });
}

export function parseBackupZip(bytes: Uint8Array): {
  ok: true;
  settings: PersistedSettingsState;
  boardsJson: string;
  mode: "notes-only" | "full";
  attachments: Record<string, string>;
} | { ok: false; error: string } {
  try {
    if (bytes.byteLength > 30 * 1024 * 1024) {
      return { ok: false, error: "Backup archive exceeds 30 MB limit." };
    }
    const entries = unzipSync(bytes);
    let totalUncompressed = 0;
    const keys = Object.keys(entries);
    if (keys.length > 150) return { ok: false, error: "Too many files in backup." };
    for (const k of keys) {
      if (k.includes("..") || k.startsWith("/")) return { ok: false, error: "Unsafe path in backup." };
      totalUncompressed += entries[k].byteLength;
    }
    if (totalUncompressed > 30 * 1024 * 1024) {
      return { ok: false, error: "Uncompressed backup exceeds 30 MB limit." };
    }
    const manifest = JSON.parse(strFromU8(entries["manifest.json"] || new Uint8Array())) as {
      schemaVersion?: number;
      mode?: "notes-only" | "full";
    };
    if ((manifest.schemaVersion ?? 0) > SCHEMA_VERSION) {
      return { ok: false, error: "Backup was created by a newer version of Sci-QH. Update the app to restore." };
    }
    const settingsRaw = JSON.parse(strFromU8(entries["settings.json"] || new Uint8Array())) as Record<string, unknown>;
    const settings =
      (settingsRaw.schemaVersion as number | undefined) === 1
        ? migrateV1ToV2(settingsRaw)
        : ({ ...createDefaultSettings(), ...settingsRaw } as PersistedSettingsState);
    const boardsJson = strFromU8(entries["boards.json"] || strToU8("[]"));
    const attachments: Record<string, string> = {};
    for (const k of keys) {
      if (k.startsWith("attachments/")) {
        attachments[k.slice("attachments/".length).replace(/\.txt$/, "")] = strFromU8(entries[k]);
      }
    }
    return {
      ok: true,
      settings,
      boardsJson,
      mode: manifest.mode ?? "notes-only",
      attachments,
    };
  } catch {
    return { ok: false, error: "Invalid or corrupted backup archive." };
  }
}
