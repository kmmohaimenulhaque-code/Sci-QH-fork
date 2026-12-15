// Web Worker for sharded offline hadith & ayah search.
import { filterAndRankHadiths, type ParsedHadithItem } from "../lib/hadith-books";
import type { PersistedFilterState } from "../lib/persistence";

interface SearchRequest {
  id: number;
  items: ParsedHadithItem[];
  filters: PersistedFilterState;
  pinnedKeys: string[];
}

self.addEventListener("message", (ev: MessageEvent<SearchRequest>) => {
  const { id, items, filters, pinnedKeys } = ev.data;
  const results = filterAndRankHadiths(items, filters, new Set(pinnedKeys)).slice(0, 120);
  (self as unknown as { postMessage: (v: unknown) => void }).postMessage({ id, results });
});
