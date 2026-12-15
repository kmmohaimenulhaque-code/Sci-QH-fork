import React, { useEffect, useMemo, useState } from "react";
import type { LangCode } from "../lib/i18n";
import { tV08 } from "../lib/i18n-v08";
import {
  CANONICAL_TOPICS_32,
  findParallelNarrations,
  formatCopyCitation,
  HADITH_BOOKS,
  type HadithBookId,
  type ParsedHadithItem,
} from "../lib/hadith-books";
import { loadHadithBookPack } from "../lib/offline-packs";
import { runShardedSearch } from "../lib/search-worker-client";
import { loadPersistedSettings, updatePersistedSettings, type PersistedFilterState } from "../lib/persistence";
import { buildPinReverseIndex, loadCaseBoards, pinToSelectedBoard, saveCaseBoards, type CaseBoard, type CasePin } from "../lib/case-board";
import { ActionToast, BoardPickerPopover } from "./BoardPickerPopover";
import { STARTER_TEMPLATES } from "../lib/case-templates";
import { navigate } from "../lib/router";

interface Props {
  lang: LangCode;
  initialBookId?: string;
  initialNumber?: string;
}

export function BooksView({ lang, initialBookId, initialNumber }: Props) {
  const persisted = useMemo(() => loadPersistedSettings(), []);
  const [bookId, setBookId] = useState<HadithBookId>(
    (HADITH_BOOKS.some((b) => b.id === initialBookId) ? initialBookId : persisted.books.bookId) as HadithBookId,
  );
  const [filters, setFilters] = useState<PersistedFilterState>(persisted.filters);
  const [items, setItems] = useState<ParsedHadithItem[]>([]);
  const [filtered, setFiltered] = useState<ParsedHadithItem[]>([]);
  const [status, setStatus] = useState<"loading" | "ok" | "offline-missing" | "error">("loading");
  const [statusMsg, setStatusMsg] = useState("");
  const [selectedHadith, setSelectedHadith] = useState<ParsedHadithItem | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(40);

  const [boards, setBoards] = useState<CaseBoard[]>(() => loadCaseBoards(STARTER_TEMPLATES.map((t) => t.build())));
  const [pickerTarget, setPickerTarget] = useState<{
    anchorId: string;
    item: Omit<CasePin, "id" | "x" | "y">;
  } | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    boardId: string;
    prevBoards: CaseBoard[];
    item: Omit<CasePin, "id" | "x" | "y">;
  } | null>(null);
  const reverseIndex = useMemo(() => buildPinReverseIndex(boards, persisted.activeSpace), [boards, persisted.activeSpace]);
  const pinnedKeys = useMemo(() => new Set(reverseIndex.keys()), [reverseIndex]);

  useEffect(() => {
    updatePersistedSettings({ books: { ...persisted.books, bookId } });
  }, [bookId, persisted.books]);

  useEffect(() => {
    updatePersistedSettings({ filters });
  }, [filters]);

  useEffect(() => {
    let active = true;
    setStatus("loading");
    loadHadithBookPack(bookId).then((res) => {
      if (!active) return;
      if (res.status === "ok") {
        setItems(res.items);
        setStatus("ok");
        if (initialNumber) {
          const hit = res.items.find((x) => x.hadithNumber === initialNumber);
          if (hit) setSelectedHadith(hit);
        }
      } else {
        setItems([]);
        setStatus(res.status);
        setStatusMsg(res.message);
      }
    });
    return () => { active = false; };
  }, [bookId, initialNumber]);

  useEffect(() => {
    let active = true;
    runShardedSearch(items, filters, pinnedKeys).then((res) => {
      if (active) setFiltered(res);
    });
    return () => { active = false; };
  }, [items, filters, pinnedKeys]);

  const parallels = useMemo(
    () => (selectedHadith ? findParallelNarrations(selectedHadith, items) : []),
    [selectedHadith, items],
  );

  const makeHadithPinItem = (item: ParsedHadithItem): Omit<CasePin, "id" | "x" | "y"> => ({
    kind: "hadith",
    title: `${HADITH_BOOKS.find((m) => m.id === item.bookId)?.title} #${item.hadithNumber}`,
    subtitle: item.narrator ?? undefined,
    body: item.english,
    grade: item.grade,
    gradedBy: item.gradedBy ?? undefined,
    sourceRef: {
      kind: "hadith",
      canonicalKey: item.canonicalKey,
      book: item.bookId,
      number: item.hadithNumber,
      narrator: item.narrator ?? undefined,
      grade: item.grade,
      gradedBy: item.gradedBy ?? undefined,
    },
  });

  const commitHadithPin = (
    item: Omit<CasePin, "id" | "x" | "y">,
    targetBoardId: string | null,
    newBoardTitle?: string,
  ) => {
    const currentBoards = loadCaseBoards(STARTER_TEMPLATES.map((t) => t.build()));
    const res = pinToSelectedBoard(currentBoards, targetBoardId, item, newBoardTitle, persisted.activeSpace);
    const saved = saveCaseBoards(res.boards);
    setBoards(res.boards);
    updatePersistedSettings({ activeCaseBoardId: res.targetBoard.id });
    setPickerTarget(null);
    if (!saved.ok) {
      setStatusMsg(saved.error);
      return;
    }
    const msg = res.addedCount > 0
      ? `Pinned "${item.title}" to ${res.targetBoard.title}.`
      : `"${item.title}" is already on ${res.targetBoard.title}.`;
    setStatusMsg(msg);
    setToast({ message: msg, boardId: res.targetBoard.id, prevBoards: currentBoards, item });
  };

  const toggleGradeFilter = (g: string) => {
    setFilters((f) => ({
      ...f,
      grades: f.grades.includes(g) ? f.grades.filter((x) => x !== g) : [...f.grades, g],
    }));
  };

  return (
    <section className="books-shell" aria-label="Sihah Sittah Hadith Books">
      <header className="books-header">
        <h2>{tV08(lang, "navBooks")} (Sihah Sittah · 33,426 Hadith)</h2>
        {lang !== "en" && lang !== "ar" && (
          <span className="books-grade-chip">
            {tV08(lang, "enFallbackPill")} · AR/EN
          </span>
        )}
      </header>

      {/* 6 Books Selector */}
      <div className="books-grid">
        {HADITH_BOOKS.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => { setBookId(b.id); navigate(`#/books/${b.id}`); }}
            aria-pressed={bookId === b.id}
            className="books-book-btn"
          >
            <strong>{b.title}</strong>
            <div dir="rtl">{b.arabicTitle}</div>
            <small>{b.count.toLocaleString()} hadith · {b.consensusSahih ? tV08(lang, "gradeSahih") : "Multi-graded"}</small>
          </button>
        ))}
      </div>

      {/* Shared FilterBar */}
      <div className="filter-chips" role="region" aria-label="Hadith Filters">
        <input
          type="search"
          aria-label="Search hadith or narrator"
          placeholder="Search Arabic/English, narrator, or 'bukhari 1'..."
          value={filters.query}
          onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
        />
        <select
          aria-label="Canonical Topic"
          value={filters.topics[0] || ""}
          onChange={(e) => setFilters((f) => ({ ...f, topics: e.target.value ? [e.target.value] : [] }))}
        >
          <option value="">All 32 Topics</option>
          {CANONICAL_TOPICS_32.map((top) => (
            <option key={top.id} value={top.id}>
              {top.label} {top.isThematicLens ? "(Thematic Lens)" : ""}
            </option>
          ))}
        </select>
        {(["Sahih", "Hasan", "Da'if", "Ungraded"] as const).map((g) => (
          <button key={g} type="button" onClick={() => toggleGradeFilter(g)} aria-pressed={filters.grades.includes(g)}>
            {g === "Da'if" ? tV08(lang, "gradeDaifStudy") : g}
          </button>
        ))}
        <input
          placeholder="Narrator filter..."
          value={filters.narrator}
          onChange={(e) => setFilters((f) => ({ ...f, narrator: e.target.value }))}
        />
      </div>

      {statusMsg && <p role="status">{statusMsg}</p>}
      {status === "loading" && <p>Loading book pack...</p>}
      {(status === "offline-missing" || status === "error") && (
        <div role="alert" className="books-alert">
          <strong>{tV08(lang, "offlinePackRequired", { book: bookId })}</strong>
          <p>{statusMsg}</p>
        </div>
      )}

      {status === "ok" && filtered.length === 0 && (
        <div role="status" className="books-empty">
          <p>0 matching hadith for active filters.</p>
          <button type="button" onClick={() => setFilters({ ...filters, query: "", topics: [], grades: [], narrator: "" })}>
            Clear Filters
          </button>
        </div>
      )}

      {/* Virtualised-Window List */}
      <div style={{ display: "grid", gap: 10 }}>
        {filtered.slice(0, visibleLimit).map((item) => {
          const inBoards = reverseIndex.get(item.canonicalKey) ?? [];
          return (
            <article key={item.id} className="books-card">
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 6 }}>
                <strong>{item.canonicalKey}</strong>
                <span className={`books-grade-chip${item.grade === "Da'if" ? " is-daif" : ""}`}>
                  {item.grade === "Da'if" ? tV08(lang, "gradeDaifStudy") : `${item.grade}${item.gradedBy ? ` · ${item.gradedBy}` : ""}`}
                </span>
              </div>
              {item.narrator && <small className="books-muted">Narrator: {item.narrator}</small>}
              <p dir="rtl" className="books-arabic">{item.arabic}</p>
              <p dir="auto" className="books-body">{item.english}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <div style={{ position: "relative" }}>
                  <button
                    type="button"
                    aria-expanded={pickerTarget?.anchorId === `card-${item.id}`}
                    onClick={() => {
                      setBoards(loadCaseBoards(STARTER_TEMPLATES.map((t) => t.build())));
                      setPickerTarget({ anchorId: `card-${item.id}`, item: makeHadithPinItem(item) });
                    }}
                  >
                    + {tV08(lang, "quickPin")}
                  </button>
                  {pickerTarget?.anchorId === `card-${item.id}` && (
                    <BoardPickerPopover
                      boards={boards}
                      lastUsedBoardId={loadPersistedSettings().activeCaseBoardId ?? undefined}
                      itemCanonicalKey={item.canonicalKey}
                      onSelectBoard={(id) => commitHadithPin(pickerTarget.item, id)}
                      onCreateBoard={(title) => commitHadithPin(pickerTarget.item, null, title)}
                      onClose={() => setPickerTarget(null)}
                    />
                  )}
                </div>
                <button type="button" onClick={() => setSelectedHadith(item)}>Details &amp; Parallels</button>
                {inBoards.length > 0 && (
                  <button type="button" onClick={() => navigate(`#/case/${encodeURIComponent(inBoards[0].caseId)}`)}>
                    In {inBoards.length} Board(s)
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {filtered.length > visibleLimit && (
        <button type="button" onClick={() => setVisibleLimit((v) => v + 40)}>
          Load 40 more ({filtered.length - visibleLimit} remaining)
        </button>
      )}

      {selectedHadith && (
        <dialog open className="books-dialog">
          <h3>{selectedHadith.canonicalKey}</h3>
          <p dir="rtl" className="books-arabic">{selectedHadith.arabic}</p>
          <p>{selectedHadith.english}</p>
          {selectedHadith.allGrades.length > 0 && (
            <ul>
              {selectedHadith.allGrades.map((g, i) => <li key={i}>{g.scholar}: {g.grade}</li>)}
            </ul>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "8px 0" }}>
            <button type="button" onClick={() => setStatusMsg(`Copied: ${formatCopyCitation(selectedHadith)}`)}>
              Copy Citation
            </button>
            <div style={{ position: "relative" }}>
              <button
                type="button"
                aria-expanded={pickerTarget?.anchorId === `dlg-${selectedHadith.id}`}
                onClick={() => {
                  setBoards(loadCaseBoards(STARTER_TEMPLATES.map((t) => t.build())));
                  setPickerTarget({ anchorId: `dlg-${selectedHadith.id}`, item: makeHadithPinItem(selectedHadith) });
                }}
              >
                + Add to Case Board
              </button>
              {pickerTarget?.anchorId === `dlg-${selectedHadith.id}` && (
                <BoardPickerPopover
                  boards={boards}
                  lastUsedBoardId={loadPersistedSettings().activeCaseBoardId ?? undefined}
                  itemCanonicalKey={selectedHadith.canonicalKey}
                  onSelectBoard={(id) => commitHadithPin(pickerTarget.item, id)}
                  onCreateBoard={(title) => commitHadithPin(pickerTarget.item, null, title)}
                  onClose={() => setPickerTarget(null)}
                />
              )}
            </div>
            <button type="button" onClick={() => setSelectedHadith(null)}>Close</button>
          </div>
          <h4>{tV08(lang, "parallelNarrations", { n: parallels.length })}</h4>
          <ul>
            {parallels.map((p) => (
              <li key={p.item.canonicalKey}>{p.item.canonicalKey} ({Math.round(p.similarity * 100)}% matn match)</li>
            ))}
          </ul>
        </dialog>
      )}
      {toast && (
        <ActionToast
          message={toast.message}
          onOpenBoard={() => navigate(`#/case/${encodeURIComponent(toast.boardId)}`)}
          onChangeBoard={() => setPickerTarget({ anchorId: "toast-change", item: toast.item })}
          onUndo={() => {
            saveCaseBoards(toast.prevBoards);
            setBoards(toast.prevBoards);
            setStatusMsg("Undid Quick Pin.");
            setToast(null);
          }}
          onDismiss={() => setToast(null)}
        />
      )}
    </section>
  );
}
