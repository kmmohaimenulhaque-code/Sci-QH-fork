import { useEffect, useMemo, useState } from "react";
import type { Entry } from "../lib/types";
import { href } from "../lib/router";
import { entryReference, resolvePath, searchEntries, strengthLabel } from "../lib/taxonomy";
import { fmtNum, isRtl, t, tCount, type LangCode } from "../lib/i18n";
import { scienceName, subcategoryName } from "../lib/i18n-taxonomy";
import { UiIcon } from "./icons";
import { entryTitle, topicName, useLocaleContent } from "../lib/locale-content";
import { entryTier } from "../lib/engage";
import { isWave1Gem } from "../lib/gems";
import { pioneerFields, pioneerName, searchPioneers, usePioneerLocale } from "../lib/pioneers";
import { SURAHS_114, clampSurahAyahRange } from "../lib/surahs";
import { hydrateAyah, type HydrationResult } from "../lib/quran";
import { loadPersistedSettings, updatePersistedSettings } from "../lib/persistence";
import { loadCaseBoards, pinToSelectedBoard, saveCaseBoards, type CaseBoard, type CasePin } from "../lib/case-board";
import { ActionToast, BoardPickerPopover } from "./BoardPickerPopover";
import { navigate } from "../lib/router";
import { STARTER_TEMPLATES } from "../lib/case-templates";
import { tV08 } from "../lib/i18n-v08";

interface Props {
  entries: Entry[];
  lang: LangCode;
  initialQuery: string;
  initialType: "all" | "ayah" | "hadith";
  showExtendedTiers?: boolean;
}

const ROOT_WONDER_SEEDS = ["Light", "Water", "Orbit", "Embryology"] as const;

/** Search bar + collapsed Filter drawer + 4 Root Wonder Seeds before typing. */
export function SearchView({ entries, lang, initialQuery, initialType, showExtendedTiers = false }: Props) {
  const locale = useLocaleContent(lang);
  const pioneerLoc = usePioneerLocale(lang);
  const persisted = useMemo(() => loadPersistedSettings(), []);
  const [browseMode, setBrowseMode] = useState<"entries" | "ayah-by-ayah">(() =>
    persisted.filters.ayahByAyahSort ? "ayah-by-ayah" : "entries",
  );
  const [query, setQuery] = useState(() => initialQuery || persisted.filters.query || "");
  const [type, setType] = useState<"all" | "ayah" | "hadith">(() =>
    initialType !== "all" ? initialType : (persisted.filters.searchType ?? "all"),
  );
  const [includeExtended, setIncludeExtended] = useState(showExtendedTiers);
  const [onlyGems, setOnlyGems] = useState(() => Boolean(persisted.filters.searchOnlyGems));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [limit, setLimit] = useState(100);

  // Ayah-by-Ayah Surah Browser state (persisted across app close)
  const [surahNum, setSurahNum] = useState<number>(() => {
    const saved = Number(persisted.books.topicId);
    return saved >= 1 && saved <= 114 ? saved : 1;
  });
  const [ayahStart, setAyahStart] = useState<number>(() => Math.max(1, persisted.books.scrollOffset || 1));
  const [surahQuery, setSurahQuery] = useState("");
  const [jumpInput, setJumpInput] = useState("");
  const [hydration, setHydration] = useState<HydrationResult | null>(null);
  const [ayahStatus, setAyahStatus] = useState("");
  const [boards, setBoards] = useState<CaseBoard[]>(() => loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build())));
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
  const PAGE_SIZE = 20;

  useEffect(() => {
    updatePersistedSettings({
      filters: {
        ...loadPersistedSettings().filters,
        query,
        searchType: type,
        ayahByAyahSort: browseMode === "ayah-by-ayah",
        searchOnlyGems: onlyGems,
      },
      books: {
        ...loadPersistedSettings().books,
        topicId: String(surahNum),
        scrollOffset: ayahStart,
      },
    });
  }, [query, type, browseMode, onlyGems, surahNum, ayahStart]);

  const surahRange = useMemo(() => clampSurahAyahRange(surahNum, ayahStart, PAGE_SIZE), [surahNum, ayahStart]);

  useEffect(() => {
    if (browseMode !== "ayah-by-ayah") return;
    let active = true;
    hydrateAyah({ surah: surahRange.surah.number, surahName: surahRange.surah.name, ayahFrom: surahRange.from, ayahTo: surahRange.to }, lang).then((res) => {
      if (active) setHydration(res);
    });
    return () => { active = false; };
  }, [browseMode, surahRange, lang]);

  const visibleAyahRows = useMemo(() => {
    const q = surahQuery.trim().toLowerCase();
    const list = Array.from({ length: surahRange.to - surahRange.from + 1 }, (_, idx) => {
      const ayahNo = surahRange.from + idx;
      const v = hydration?.verses.find((x) => x.ayah === ayahNo);
      return {
        ayah: ayahNo,
        arabic: v?.arabic ?? "",
        translation: v?.translation ?? "",
      };
    });
    if (!q) return list;
    return list.filter(
      (r) => String(r.ayah).includes(q) || r.arabic.includes(q) || r.translation.toLowerCase().includes(q),
    );
  }, [surahRange, hydration, surahQuery]);

  const commitPinToBoard = (
    item: Omit<CasePin, "id" | "x" | "y">,
    targetBoardId: string | null,
    newBoardTitle?: string,
  ) => {
    const currentBoards = loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build()));
    const res = pinToSelectedBoard(currentBoards, targetBoardId, item, newBoardTitle);
    const saved = saveCaseBoards(res.boards);
    setBoards(res.boards);
    updatePersistedSettings({ activeCaseBoardId: res.targetBoard.id });
    setPickerTarget(null);
    if (!saved.ok) {
      setAyahStatus(saved.error);
      return;
    }
    const msg = res.addedCount > 0
      ? `Pinned "${item.title}" to ${res.targetBoard.title}.`
      : `"${item.title}" is already on ${res.targetBoard.title}.`;
    setAyahStatus(msg);
    setToast({ message: msg, boardId: res.targetBoard.id, prevBoards: currentBoards, item });
  };

  const activeFilterCount =
    (type !== "all" ? 1 : 0) +
    (onlyGems ? 1 : 0) +
    (includeExtended !== showExtendedTiers ? 1 : 0);

  const results = useMemo(() => {
    const found = searchEntries(entries, query, locale);
    const byTier = includeExtended
      ? found
      : found.filter((e) => {
          const tier = entryTier(e);
          return tier === "curated" || tier === "qaf-verified";
        });
    const byGem = onlyGems ? byTier.filter((e) => isWave1Gem(e.id)) : byTier;
    return type === "all" ? byGem : byGem.filter((e) => e.type === type);
  }, [entries, query, type, includeExtended, onlyGems, locale]);

  const pioneerMatches = useMemo(
    () => (query.trim() ? searchPioneers(query, pioneerLoc).slice(0, 6) : []),
    [query, pioneerLoc],
  );

  const isPreTyping = !query.trim() && activeFilterCount === 0;
  const visibleLimit = isPreTyping ? 3 : limit;
  const sep = " › "; // bidi mirroring flips it visually in RTL

  return (
    <section>
      <div className="tonight-deck__head">
        <h1 className="lesson-title">{t(lang, "navSearch")}</h1>
        <div className="cb-view-toggle" role="group" aria-label="Search Mode">
          <button
            type="button"
            className="cb-btn"
            aria-pressed={browseMode === "entries"}
            onClick={() => setBrowseMode("entries")}
          >
            {t(lang, "navSearch")}
          </button>
          <button
            type="button"
            className="cb-btn"
            aria-pressed={browseMode === "ayah-by-ayah"}
            onClick={() => setBrowseMode("ayah-by-ayah")}
          >
            Ayah-by-Ayah (114)
          </button>
        </div>
        <a className="chip is-active" href={href.map()}>{t(lang, "neuralMapOpen")}</a>
      </div>

      {browseMode === "ayah-by-ayah" && (
        <div className="panel ayah-browser" aria-label="Ayah-by-Ayah Surah Browser" style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <select
              aria-label="Select Surah"
              className="cb-select"
              value={surahRange.surah.number}
              onChange={(e) => { setSurahNum(Number(e.target.value)); setAyahStart(1); }}
            >
              {SURAHS_114.map((s) => (
                <option key={s.number} value={s.number}>
                  {fmtNum(lang, s.number)}. {s.name} ({fmtNum(lang, s.ayahCount)})
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={surahRange.surah.ayahCount}
              placeholder={`Jump (1-${surahRange.surah.ayahCount})`}
              aria-label="Jump to ayah number"
              className="cb-search"
              style={{ width: 140 }}
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
            />
            <button
              type="button"
              className="cb-btn"
              onClick={() => {
                const n = Number(jumpInput);
                if (n >= 1 && n <= surahRange.surah.ayahCount) setAyahStart(n);
              }}
            >
              Go
            </button>
            <input
              type="search"
              aria-label="Search within Surah"
              placeholder="Filter within surah..."
              className="cb-search"
              value={surahQuery}
              onChange={(e) => setSurahQuery(e.target.value)}
            />
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <strong>
              {surahRange.surah.name} · Ayahs {fmtNum(lang, surahRange.from)}–{fmtNum(lang, surahRange.to)} / {fmtNum(lang, surahRange.surah.ayahCount)}
            </strong>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="cb-btn"
                disabled={surahRange.from <= 1}
                onClick={() => setAyahStart(Math.max(1, surahRange.from - PAGE_SIZE))}
              >
                {isRtl(lang) ? "→" : "←"} Prev
              </button>
              <button
                type="button"
                className="cb-btn"
                disabled={surahRange.to >= surahRange.surah.ayahCount}
                onClick={() => setAyahStart(Math.min(surahRange.surah.ayahCount, surahRange.to + 1))}
              >
                Next {isRtl(lang) ? "←" : "→"}
              </button>
            </div>
          </div>

          {hydration && hydration.state !== "ready" && (
            <div role="status" className="books-alert">
              <strong>Quran Foundation Content Sync:</strong> {hydration.message}
            </div>
          )}
          {hydration?.fallback && (
            <small className="books-muted">{tV08(lang, "enFallbackPill")}</small>
          )}
          {ayahStatus && <p role="status" className="cb-status-msg">{ayahStatus}</p>}

          <div style={{ display: "grid", gap: 8 }}>
            {visibleAyahRows.map((row) => (
              <article key={row.ayah} className="books-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span className="ref-badge">
                    {surahRange.surah.name} {fmtNum(lang, surahRange.surah.number)}:{fmtNum(lang, row.ayah)}
                  </span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="cb-btn"
                      onClick={() => {
                        const cit = `Qur'an ${surahRange.surah.number}:${row.ayah} (${surahRange.surah.name})`;
                        navigator.clipboard?.writeText?.(cit).catch(() => {});
                        setAyahStatus(`Copied: ${cit}`);
                      }}
                    >
                      Copy Citation
                    </button>
                    <div style={{ position: "relative" }}>
                      <button
                        type="button"
                        className="cb-btn"
                        aria-expanded={pickerTarget?.anchorId === `ayah-${row.ayah}`}
                        onClick={() => {
                          setBoards(loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build())));
                          setPickerTarget({
                            anchorId: `ayah-${row.ayah}`,
                            item: {
                              kind: "ayah",
                              title: `${surahRange.surah.name} ${surahRange.surah.number}:${row.ayah}`,
                              body: `Surah ${surahRange.surah.name} (${surahRange.surah.number}:${row.ayah}) — Quran Foundation pointer`,
                              sourceRef: { kind: "ayah", canonicalKey: `ayah:${surahRange.surah.number}:${row.ayah}` },
                            },
                          });
                        }}
                      >
                        + {tV08(lang, "quickPin")}
                      </button>
                      {pickerTarget?.anchorId === `ayah-${row.ayah}` && (
                        <BoardPickerPopover
                          boards={boards}
                          lastUsedBoardId={loadPersistedSettings().activeCaseBoardId ?? undefined}
                          itemCanonicalKey={pickerTarget.item.sourceRef?.canonicalKey}
                          onSelectBoard={(id) => commitPinToBoard(pickerTarget.item, id)}
                          onCreateBoard={(title) => commitPinToBoard(pickerTarget.item, null, title)}
                          onClose={() => setPickerTarget(null)}
                        />
                      )}
                    </div>
                  </div>
                </div>
                {row.arabic && <p dir="rtl" className="books-arabic">{row.arabic}</p>}
                {row.translation ? (
                  <p dir="auto" className="books-body">{row.translation}</p>
                ) : (
                  <p className="books-muted" style={{ margin: "6px 0 0" }}>
                    {hydration?.state === "ready" ? "" : `Surah ${surahRange.surah.number}:${row.ayah} — connect to Quran Foundation Sync to load Arabic & translation.`}
                  </p>
                )}
              </article>
            ))}
          </div>
        </div>
      )}

      {browseMode === "entries" && (<>
      <div className="search-bar">
        <UiIcon name="search" size={18} />
        <input
          type="search" value={query} autoFocus
          placeholder={t(lang, "searchPlaceholder")}
          aria-label={t(lang, "searchPlaceholder")}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          className={`chip search-filter-toggle${filtersOpen || activeFilterCount > 0 ? " is-active" : ""}`}
          aria-expanded={filtersOpen}
          aria-controls="search-filters"
          onClick={() => setFiltersOpen((v) => !v)}
        >
          <UiIcon name="sliders" size={16} />
          <span>{t(lang, "neuralMapFilters")}{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}</span>
        </button>
      </div>

      {filtersOpen && (
        <div id="search-filters" className="filter-row" role="group" aria-label={t(lang, "filterByType")}>
          {([
            ["all", "filterAll"],
            ["ayah", "filterAyahs"],
            ["hadith", "filterHadith"],
          ] as const).map(([value, key]) => (
            <button key={value} className={`filter-pill${type === value ? " is-active" : ""}`}
              onClick={() => setType(value)}>
              {t(lang, key)}
            </button>
          ))}
          <button type="button" className={`filter-pill${onlyGems ? " is-active" : ""}`}
            onClick={() => setOnlyGems((v) => !v)}>
            {t(lang, "lesserKnownSigns")}
          </button>
          <button type="button" className={`filter-pill${includeExtended ? " is-active" : ""}`}
            onClick={() => setIncludeExtended((v) => !v)}>
            {t(lang, "showExtendedTiers")}
          </button>
        </div>
      )}

      {isPreTyping && (
        <div className="search-seeds" aria-label={t(lang, "searchRootSeedsTitle")}>
          <span className="science-box__label">{t(lang, "searchRootSeedsTitle")}</span>
          <div className="related-chips">
            {ROOT_WONDER_SEEDS.map((seed) => (
              <button
                key={seed}
                type="button"
                className="related-chip"
                onClick={() => setQuery(seed)}
              >
                {seed}
              </button>
            ))}
          </div>
        </div>
      )}

      {pioneerMatches.length > 0 && (
        <div className="panel search-pioneers">
          <div className="tonight-deck__head">
            <span className="science-box__label">{t(lang, "pioneersTitle")}</span>
            <a className="link-gold" href={href.pioneers()}>{t(lang, "pioneersViewAll", { n: 50 })}</a>
          </div>
          <div className="related-chips">
            {pioneerMatches.map((p) => (
              <a key={p.id} className="related-chip" href={href.pioneers(p.id)}>
                {pioneerName(p, pioneerLoc)} · {pioneerFields(p, pioneerLoc)[0] ?? p.era}
              </a>
            ))}
          </div>
        </div>
      )}

      <p className="muted result-count">
        {tCount(lang, "resultsCount", results.length)}
        {query.trim() ? ` ${t(lang, "resultsFor", { q: query.trim() })}` : ""}
      </p>

      {results.length === 0 ? (
        <div className="panel empty-state">
          <p>{t(lang, "noMatch")}</p>
        </div>
      ) : (
        <div className="topic-list">
          {results.slice(0, visibleLimit).map((e) => {
            const { science, subcategory, topic } = resolvePath(e.topicPath);
            const path = [
              science ? scienceName(lang, science.id, science.name) : null,
              subcategory ? subcategoryName(lang, subcategory.id, subcategory.name) : null,
              topic ? topicName(locale, topic.id, topic.name) : null,
            ].filter(Boolean).join(sep);
            return (
              <div key={e.id} className="topic-row topic-row--with-pin" style={{ position: "relative" }}>
                <a className="topic-row__link" href={href.entry(e.id)}>
                  <span className="topic-row__main">
                    <span className="ref-badge">{entryReference(e, lang)}</span>
                    <span className="topic-row__title">{entryTitle(locale, e)}</span>
                    <span className="topic-row__desc">
                      {path}
                      {" · "}{strengthLabel(lang, e.strength)}
                    </span>
                  </span>
                  <span className="chev-flip"><UiIcon name="chevR" size={18} /></span>
                </a>
                <button
                  type="button"
                  className="cb-btn"
                  aria-label={`Quick Pin ${entryTitle(locale, e)}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    setBoards(loadCaseBoards(STARTER_TEMPLATES.map((tpl) => tpl.build())));
                    setPickerTarget({
                      anchorId: `entry-${e.id}`,
                      item: {
                        kind: e.type === "hadith" ? "hadith" : "ayah",
                        title: entryTitle(locale, e),
                        subtitle: entryReference(e, lang),
                        body: `${entryReference(e, lang)} — ${path}`,
                        sourceRef: {
                          kind: e.type === "hadith" ? "hadith" : "ayah",
                          canonicalKey: `entry:${e.id}`,
                          entryId: e.id,
                        },
                      },
                    });
                  }}
                >
                  + {tV08(lang, "quickPin")}
                </button>
                {pickerTarget?.anchorId === `entry-${e.id}` && (
                  <BoardPickerPopover
                    boards={boards}
                    lastUsedBoardId={loadPersistedSettings().activeCaseBoardId ?? undefined}
                    itemCanonicalKey={pickerTarget.item.sourceRef?.canonicalKey}
                    onSelectBoard={(id) => commitPinToBoard(pickerTarget.item, id)}
                    onCreateBoard={(title) => commitPinToBoard(pickerTarget.item, null, title)}
                    onClose={() => setPickerTarget(null)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
      {results.length > visibleLimit && (
        <button type="button" className="btn-outline-gold btn-block" onClick={() => setLimit((n) => isPreTyping ? 100 : n + 50)}>
          {t(lang, "loadMore", { n: results.length - visibleLimit })}
        </button>
      )}
      </>)}
      {toast && (
        <ActionToast
          message={toast.message}
          onOpenBoard={() => navigate(`#/case/${encodeURIComponent(toast.boardId)}`)}
          onChangeBoard={() => setPickerTarget({ anchorId: "toast-change", item: toast.item })}
          onUndo={() => {
            saveCaseBoards(toast.prevBoards);
            setBoards(toast.prevBoards);
            setAyahStatus("Undid Quick Pin.");
            setToast(null);
          }}
          onDismiss={() => setToast(null)}
        />
      )}
    </section>
  );
}
