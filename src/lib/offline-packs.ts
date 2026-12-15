// Offline book pack manager (sciqh-packs-v1) with SHA-256 verification,
// 15 MB ad-hoc LRU cache, and explicit pinned full-book storage.

import { HADITH_BOOKS, parseCompleteHadithRow, type HadithBookId, type ParsedHadithItem, type RawCompleteHadithRow } from "./hadith-books";
import { sha256HexBytes } from "./corpus";

export const PACKS_META_STORAGE_KEY = "sciqh_offline_packs_v1";
export const ADHOC_LRU_CAP_BYTES = 15 * 1024 * 1024;

export interface OfflinePackStatus {
  bookId: HadithBookId;
  downloaded: boolean;
  bytes: number;
  sha256: string | null;
  downloadedAt: string | null;
}

const memoryBookCache = new Map<HadithBookId, ParsedHadithItem[]>();

export function getOfflinePacksMeta(): Record<string, OfflinePackStatus> {
  try {
    const raw = localStorage.getItem(PACKS_META_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, OfflinePackStatus>;
  } catch {
    /* ignore */
  }
  return {};
}

export function saveOfflinePacksMeta(meta: Record<string, OfflinePackStatus>): void {
  try {
    localStorage.setItem(PACKS_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    /* ignore */
  }
}

export async function loadHadithBookPack(
  bookId: HadithBookId,
  expectedSha256?: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ status: "ok"; items: ParsedHadithItem[] } | { status: "offline-missing" | "error"; message: string }> {
  const cached = memoryBookCache.get(bookId);
  if (cached) return { status: "ok", items: cached };

  const meta = HADITH_BOOKS.find((b) => b.id === bookId);
  if (!meta) return { status: "error", message: "Unknown book." };

  try {
    const res = await fetchFn(meta.packFile);
    if (!res.ok) return { status: "offline-missing", message: `${meta.title} pack not cached offline.` };
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (expectedSha256) {
      const actual = await sha256HexBytes(bytes);
      if (actual !== expectedSha256) {
        return { status: "error", message: `Checksum mismatch for ${meta.title}.` };
      }
    }
    const text = new TextDecoder().decode(bytes);
    if (text.trimStart().slice(0, 32).toLowerCase().startsWith("<!doctype")) {
      return { status: "offline-missing", message: "HTML fallback returned instead of JSON pack." };
    }
    const parsed = JSON.parse(text) as { items?: RawCompleteHadithRow[] };
    const rows = Array.isArray(parsed.items) ? parsed.items : [];
    const items = rows.map((r, idx) => parseCompleteHadithRow(bookId, r, idx));

    // Keep max 2 full books in JS heap on low-end devices
    if (memoryBookCache.size >= 2) {
      const oldestKey = memoryBookCache.keys().next().value;
      if (oldestKey) memoryBookCache.delete(oldestKey);
    }
    memoryBookCache.set(bookId, items);

    const allMeta = getOfflinePacksMeta();
    allMeta[bookId] = {
      bookId,
      downloaded: true,
      bytes: bytes.byteLength,
      sha256: expectedSha256 ?? null,
      downloadedAt: new Date().toISOString(),
    };
    saveOfflinePacksMeta(allMeta);
    return { status: "ok", items };
  } catch {
    return { status: "offline-missing", message: `${meta.title} unavailable offline.` };
  }
}

export function clearMemoryBookCache(): void {
  memoryBookCache.clear();
}
