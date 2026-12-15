import { filterAndRankHadiths, type ParsedHadithItem } from "./hadith-books";
import type { PersistedFilterState } from "./persistence";

let seq = 0;
let workerInstance: Worker | null = null;

export async function runShardedSearch(
  items: ParsedHadithItem[],
  filters: PersistedFilterState,
  pinnedKeys: Set<string>,
): Promise<ParsedHadithItem[]> {
  if (typeof Worker === "undefined") {
    return filterAndRankHadiths(items, filters, pinnedKeys).slice(0, 120);
  }
  try {
    if (!workerInstance) {
      workerInstance = new Worker(new URL("../workers/search.worker.ts", import.meta.url), { type: "module" });
    }
    const id = ++seq;
    return await new Promise<ParsedHadithItem[]>((resolve) => {
      const w = workerInstance!;
      const onMsg = (ev: MessageEvent<{ id: number; results: ParsedHadithItem[] }>) => {
        if (ev.data?.id === id) {
          w.removeEventListener("message", onMsg);
          resolve(ev.data.results);
        }
      };
      w.addEventListener("message", onMsg);
      w.postMessage({ id, items, filters, pinnedKeys: [...pinnedKeys] });
      setTimeout(() => {
        w.removeEventListener("message", onMsg);
        resolve(filterAndRankHadiths(items, filters, pinnedKeys).slice(0, 120));
      }, 2500);
    });
  } catch {
    return filterAndRankHadiths(items, filters, pinnedKeys).slice(0, 120);
  }
}
