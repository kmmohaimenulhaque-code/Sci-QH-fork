import { useMemo, useState } from "react";
import type { Entry } from "../lib/types";
import { fmtNum, isRtl, t, type LangCode } from "../lib/i18n";
import { href } from "../lib/router";
import { entryReference } from "../lib/taxonomy";
import { entryTitle, useLocaleContent } from "../lib/locale-content";
import { addToKeepsake, isInKeepsake, removeFromKeepsake } from "../lib/keepsake";
import {
  PIONEERS,
  pioneerById,
  pioneerFields,
  pioneerName,
  pioneerSummary,
  searchPioneers,
  uniqueEras,
  uniqueFields,
  uniqueRegions,
  usePioneerLocale,
  type PioneerCore,
} from "../lib/pioneers";
import { ShareImageButton } from "./ShareImageButton";
import { UiIcon } from "./icons";

interface Props {
  entries: Entry[];
  lang: LangCode;
  selectedId?: string;
}

export function PioneersView({ entries, lang, selectedId }: Props) {
  const pioneerLoc = usePioneerLocale(lang);
  const locale = useLocaleContent(lang);
  const [query, setQuery] = useState("");
  const [field, setField] = useState("all");
  const [era, setEra] = useState("all");
  const [region, setRegion] = useState("all");
  const [keepsakeTick, setKeepsakeTick] = useState(0);

  const byEntryId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const eras = useMemo(() => uniqueEras(), []);
  const regions = useMemo(() => uniqueRegions(), []);
  const fields = useMemo(() => uniqueFields(pioneerLoc), [pioneerLoc]);

  const selected = selectedId ? pioneerById(selectedId) : undefined;

  const filtered = useMemo(
    () => searchPioneers(query, pioneerLoc, { field, era, region }),
    [query, pioneerLoc, field, era, region],
  );

  // Group filtered pioneers by era for the historical timeline
  const timelineGroups = useMemo(() => {
    const map = new Map<string, PioneerCore[]>();
    for (const p of filtered) {
      const arr = map.get(p.era) ?? [];
      arr.push(p);
      map.set(p.era, arr);
    }
    return [...map.entries()];
  }, [filtered]);

  if (selected) {
    const name = pioneerName(selected, pioneerLoc);
    const pFields = pioneerFields(selected, pioneerLoc);
    const summary = pioneerSummary(selected, pioneerLoc);
    const linkedEntries = selected.linkedEntryIds
      .map((id) => byEntryId.get(id))
      .filter((e): e is Entry => Boolean(e));
    const relatedPioneers = selected.relatedPioneerIds
      .map((id) => pioneerById(id))
      .filter((p): p is PioneerCore => Boolean(p));

    return (
      <section className="pioneers-view" aria-label={name}>
        <div className="pioneers-nav-row">
          <a className="link-gold" href={href.pioneers()}>
            {isRtl(lang) ? "→" : "←"} {t(lang, "pioneersTitle")}
          </a>
          <a className="link-gold" href={href.home}>{t(lang, "navHome")}</a>
        </div>

        <article className="panel pioneers-detail">
          <div className="pioneers-detail__head">
            <div>
              <span className="strength-badge">{selected.era}</span>
              <span className="muted pioneers-detail__region">{selected.region}</span>
            </div>
            <span className="muted" dir="ltr">{selected.dates}</span>
          </div>

          <h1 className="lesson-title">{name}</h1>
          <p className="pioneers-arabic-name" dir="rtl" lang="ar">{selected.arabicName}</p>

          <div className="filter-row">
            {pFields.map((f) => (
              <span key={f} className="chip is-active">{f}</span>
            ))}
          </div>

          <p className="pioneers-summary">{summary}</p>

          <div className="pioneers-section">
            <h2 className="science-box__label">{t(lang, "pioneersWorks")}</h2>
            <ul className="pioneer-list">
              {selected.works.map((w) => <li key={w}>{w}</li>)}
            </ul>
          </div>

          <div className="pioneers-section">
            <h2 className="science-box__label">{t(lang, "pioneersSources")}</h2>
            <ul className="pioneer-list">
              <li>
                <strong>{t(lang, "pioneersPrimarySource")}:</strong> {selected.primarySource}
              </li>
              <li>
                <strong>{t(lang, "pioneersSecondarySource")}:</strong> {selected.secondarySource}
              </li>
            </ul>
          </div>

          <p className="scope-line">{t(lang, "pioneersNote")}</p>

          <div className="tonight-deck__actions">
            <a className="btn-gold" href={href.map(`pioneer:${selected.id}`)}>{t(lang, "neuralMapViewNode")}</a>
            <ShareImageButton
              className="btn-outline-gold"
              label={t(lang, "shareImage")}
              downloadLabel={t(lang, "downloadImage")} lang={lang}
              title={name}
              reference={`${selected.dates} · ${selected.region}`}
              arabic={selected.arabicName}
              body={`${summary}\n\n${selected.primarySource}`}
              scopeLine={t(lang, "pioneersNote")}
              badges={[t(lang, "bonusPioneerBadge"), ...pFields.slice(0, 2)]}
            />
          </div>
        </article>

        {relatedPioneers.length > 0 && (
          <div className="panel pioneers-section">
            <h2 className="science-box__label">{t(lang, "pioneersRelated")}</h2>
            <div className="related-chips">
              {relatedPioneers.map((rp) => (
                <a key={rp.id} className="related-chip" href={href.pioneers(rp.id)}>
                  {pioneerName(rp, pioneerLoc)} ({rp.dates})
                </a>
              ))}
            </div>
          </div>
        )}

        {linkedEntries.length > 0 && (
          <div className="panel pioneers-section" data-keepsake-tick={keepsakeTick}>
            <h2 className="science-box__label">{t(lang, "pioneersLinkedEntries")}</h2>
            <div className="topic-list">
              {linkedEntries.map((e) => {
                const saved = isInKeepsake(e.id);
                return (
                  <div key={e.id} className="topic-row pioneers-entry-row">
                    <a className="topic-row__main" href={href.entry(e.id)}>
                      <span className="ref-badge">{entryReference(e, lang)}</span>
                      <span className="topic-row__title">{entryTitle(locale, e)}</span>
                    </a>
                    <button
                      type="button"
                      className={`chip${saved ? " is-active" : ""}`}
                      onClick={() => {
                        if (saved) removeFromKeepsake(e.id);
                        else addToKeepsake(e.id);
                        setKeepsakeTick((n) => n + 1);
                      }}
                    >
                      {saved ? t(lang, "keepsakeAdded") : t(lang, "keepsakeAdd")}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="pioneers-view" aria-label={t(lang, "pioneersTitle")}>
      <div className="pioneers-nav-row">
        <a className="link-gold" href={href.home}>
          {isRtl(lang) ? "→" : "←"} {t(lang, "navHome")}
        </a>
        <span className="muted">
          {t(lang, "pioneersCount", { n: fmtNum(lang, filtered.length) as unknown as number })}
        </span>
      </div>

      <h1 className="lesson-title">{t(lang, "pioneersTitle")}</h1>
      <p className="muted">{t(lang, "pioneersNote")}</p>

      <div className="search-bar">
        <UiIcon name="search" size={18} />
        <input
          type="search"
          value={query}
          placeholder={t(lang, "pioneersSearchPlaceholder")}
          aria-label={t(lang, "pioneersSearchPlaceholder")}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="pioneers-filters">
        <select
          className="halaqah-input"
          value={field}
          aria-label={t(lang, "pioneersAllFields", { n: fields.length })}
          onChange={(e) => setField(e.target.value)}
        >
          <option value="all">{t(lang, "pioneersAllFields", { n: fields.length })}</option>
          {fields.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>

        <select
          className="halaqah-input"
          value={era}
          aria-label={t(lang, "pioneersAllEras")}
          onChange={(e) => setEra(e.target.value)}
        >
          <option value="all">{t(lang, "pioneersAllEras")}</option>
          {eras.map((er) => <option key={er} value={er}>{er}</option>)}
        </select>

        <select
          className="halaqah-input"
          value={region}
          aria-label={t(lang, "pioneersAllRegions")}
          onChange={(e) => setRegion(e.target.value)}
        >
          <option value="all">{t(lang, "pioneersAllRegions")}</option>
          {regions.map((rg) => <option key={rg} value={rg}>{rg}</option>)}
        </select>

        {(query || field !== "all" || era !== "all" || region !== "all") && (
          <button
            type="button"
            className="chip"
            onClick={() => { setQuery(""); setField("all"); setEra("all"); setRegion("all"); }}
          >
            {t(lang, "pioneersClearFilters")}
          </button>
        )}
      </div>

      <div className="pioneers-timeline-head">
        <h2 className="science-box__label">{t(lang, "pioneersTimeline")}</h2>
        <span className="muted">{filtered.length} / {PIONEERS.length}</span>
      </div>

      {timelineGroups.length === 0 ? (
        <div className="panel empty-state">
          <p>{t(lang, "pioneersNoMatch")}</p>
        </div>
      ) : (
        <div className="pioneers-timeline">
          {timelineGroups.map(([eraLabel, list]) => (
            <div key={eraLabel} className="pioneers-era-group">
              <div className="pioneers-era-badge">{eraLabel}</div>
              <div className="pioneers-grid">
                {list.map((p) => {
                  const pFields = pioneerFields(p, pioneerLoc);
                  return (
                    <a key={p.id} className="panel pioneer-card" href={href.pioneers(p.id)}>
                      <div className="pioneer-card__top">
                        <strong className="pioneer-card__name">{pioneerName(p, pioneerLoc)}</strong>
                        <span className="muted pioneer-card__dates" dir="ltr">{p.dates}</span>
                      </div>
                      <p className="pioneer-card__region muted">{p.region}</p>
                      <div className="pioneer-card__fields">
                        {pFields.slice(0, 3).map((f) => (
                          <span key={f} className="strength-badge">{f}</span>
                        ))}
                      </div>
                      <p className="pioneer-card__summary">{pioneerSummary(p, pioneerLoc)}</p>
                    </a>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
