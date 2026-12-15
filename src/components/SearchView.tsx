import { useMemo, useState } from "react";
import type { Entry } from "../lib/types";
import { href } from "../lib/router";
import { entryReference, resolvePath, searchEntries, strengthLabel } from "../lib/taxonomy";
import { t, tCount, type LangCode } from "../lib/i18n";
import { scienceName, subcategoryName } from "../lib/i18n-taxonomy";
import { UiIcon } from "./icons";
import { entryTitle, topicName, useLocaleContent } from "../lib/locale-content";
import { entryTier } from "../lib/engage";
import { isWave1Gem } from "../lib/gems";
import { pioneerFields, pioneerName, searchPioneers, usePioneerLocale } from "../lib/pioneers";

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
  const [query, setQuery] = useState(initialQuery);
  const [type, setType] = useState<"all" | "ayah" | "hadith">(initialType);
  const [includeExtended, setIncludeExtended] = useState(showExtendedTiers);
  const [onlyGems, setOnlyGems] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [limit, setLimit] = useState(100);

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
        <a className="chip is-active" href={href.map()}>{t(lang, "neuralMapOpen")}</a>
      </div>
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
              <a key={e.id} className="topic-row" href={href.entry(e.id)}>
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
            );
          })}
        </div>
      )}
      {results.length > visibleLimit && (
        <button type="button" className="btn-outline-gold btn-block" onClick={() => setLimit((n) => isPreTyping ? 100 : n + 50)}>
          {t(lang, "loadMore", { n: results.length - visibleLimit })}
        </button>
      )}
    </section>
  );
}
