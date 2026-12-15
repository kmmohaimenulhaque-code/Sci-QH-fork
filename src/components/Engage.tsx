import { Component, useEffect, useState, type ReactNode } from "react";
import type { Entry } from "../lib/types";
import { href } from "../lib/router";
import { fmtNum, isRtl, t, type LangCode } from "../lib/i18n";
import { scienceName } from "../lib/i18n-taxonomy";
import { entryExplanation, entryTitle, useLocaleContent } from "../lib/locale-content";
import { entryReference, formatHadithGradeBadge, strengthLabel, taxonomy } from "../lib/taxonomy";
import {
  buildFridayIcs,
  entryTier,
  fridayTafakkurPick,
  hijriToday,
  isFridayInRollover,
  ramadanArc,
  sealFor,
  shelfProgress,
  tonightThreePicks,
} from "../lib/engage";
import { LESSER_KNOWN_GEMS, type GemCategory } from "../lib/gems";
import { PIONEERS, bonusPioneerForNight, pioneerFields, pioneerName, pioneerSummary, pioneersForEntry, usePioneerLocale } from "../lib/pioneers";
import { ShareImageButton } from "./ShareImageButton";
import { UiIcon } from "./icons";

/** Bulletproof: one broken route/card never kills the whole app. */
export class ErrorBoundary extends Component<
  { lang: LangCode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    const { lang } = this.props;
    return (
      <div className="panel empty-state" role="alert">
        <h2 className="lesson-title">{t(lang, "errorTitle")}</h2>
        <p className="muted">{t(lang, "errorBody")}</p>
        <button className="btn-gold" onClick={() => this.setState({ failed: false })}>
          {t(lang, "retry")}
        </button>
      </div>
    );
  }
}

export function RamadanArcBanner({ lang }: { lang: LangCode }) {
  const hijri = hijriToday();
  if (!hijri) return null;
  const arc = ramadanArc(hijri.month, hijri.day);
  if (arc === "outside") return null;
  const key = arc === "beginning" ? "ramadanBeginning"
    : arc === "middle" ? "ramadanMiddle"
    : arc === "last-ten" ? "ramadanLastTen" : "eidLanding";
  return (
    <div className="panel arc-banner" role="status">
      <span aria-hidden="true">☪</span> {t(lang, key)}
    </div>
  );
}

/**
 * Tonight's 3 Wonders Deck (P2): deterministic 3-card finite deck with 04:00
 * local rollover, Prev/Next navigation, inline Mark Read feeding Gold Map,
 * Share PNG with scope line, and a closing card.
 */
export function DailyHero({ entries, bookmarks, readIds, lang, onMarkRead }: {
  entries: Entry[];
  bookmarks: string[];
  readIds: string[];
  lang: LangCode;
  onMarkRead?: (id: string) => void;
}) {
  const locale = useLocaleContent(lang);
  const pioneerLoc = usePioneerLocale(lang);
  const picks = tonightThreePicks(entries, bookmarks, readIds);
  const bonus = bonusPioneerForNight(entries, bookmarks, readIds);
  const [index, setIndex] = useState(0);
  if (picks.length === 0) return null;

  const totalCards = picks.length + (bonus ? 1 : 0);
  const isBonus = Boolean(bonus) && index === picks.length;
  const isClosing = index >= totalCards;
  const pick = index < picks.length ? picks[index] : picks[picks.length - 1];
  const isRead = readIds.includes(pick.id);
  const allRead = picks.every((p) => readIds.includes(p.id));
  const title = entryTitle(locale, pick);
  const explanation = entryExplanation(locale, pick);
  const firstRef = pick.hadith?.references[0];
  const gradeBadge = formatHadithGradeBadge(lang, firstRef?.grade, firstRef?.gradedBy);

  return (
    <section className="panel daily-hero tonight-deck" aria-label={t(lang, "tonightWonders")}>
      <div className="tonight-deck__head">
        <div className="science-box__label">{t(lang, "tonightWonders")}</div>
        {!isClosing && (
          <span className="muted tonight-deck__counter">
            <bdi dir="ltr">{t(lang, "tonightCardOf", { i: index + 1, total: totalCards })}</bdi>
          </span>
        )}
      </div>

      {isClosing ? (
        <div className="tonight-deck__closing">
          <h2 className="daily-hero__title">
            {t(lang, "tonightEnoughForToday")}
          </h2>
          <p className="muted">
            {allRead ? t(lang, "tonightAllRead") : t(lang, "tonightComplete")} · {t(lang, "tomorrowTeaser")}
          </p>
          <div className="tonight-deck__actions">
            <button type="button" className="btn-outline-gold" onClick={() => setIndex(0)}>
              {t(lang, "tonightPrev")}
            </button>
            <a className="btn-gold" href={href.map()}>
              {t(lang, "neuralMapOpen")}
            </a>
            <a className="btn-outline-gold" href={href.search()}>
              {t(lang, "tonightContinueExploring")}
            </a>
          </div>
        </div>
      ) : isBonus && bonus ? (
        <>
          <div className="tonight-deck__dots" aria-hidden="true">
            {picks.map((p, i) => (
              <span
                key={p.id}
                className={`tonight-dot${i === index ? " is-active" : ""}${readIds.includes(p.id) ? " is-read" : ""}`}
              />
            ))}
            <span className="tonight-dot is-active is-bonus" />
          </div>
          <div className="tonight-bonus__meta">
            <span className="strength-badge">{t(lang, "bonusPioneerBadge")}</span>
            <span className="muted" dir="ltr">{bonus.dates} · {bonus.region}</span>
          </div>
          <h2 className="daily-hero__title">
            {pioneerName(bonus, pioneerLoc)}
          </h2>
          <p className="muted tonight-deck__ref">{t(lang, "bonusPioneerTitle")} · {pioneerFields(bonus, pioneerLoc).slice(0, 2).join(" · ")}</p>
          <p className="daily-hero__excerpt">{pioneerSummary(bonus, pioneerLoc)}</p>
          <p className="muted">{t(lang, "pioneersPrimarySource")}: {bonus.primarySource}</p>
          <p className="scope-line">{t(lang, "bonusPioneerSub")} {t(lang, "pioneersNote")}</p>
          <div className="tonight-deck__actions">
            <a className="btn-gold" href={href.pioneers(bonus.id)}>{t(lang, "bonusPioneerExplore")}</a>
            <ShareImageButton
              className="btn-outline-gold"
              label={t(lang, "shareImage")}
              downloadLabel={t(lang, "downloadImage")} lang={lang}
              title={pioneerName(bonus, pioneerLoc)}
              reference={`${bonus.dates} · ${bonus.region}`}
              arabic={bonus.arabicName}
              body={`${pioneerSummary(bonus, pioneerLoc)}

${bonus.primarySource}`}
              scopeLine={t(lang, "pioneersNote")}
              badges={[t(lang, "bonusPioneerBadge"), ...pioneerFields(bonus, pioneerLoc).slice(0, 2)]}
            />
          </div>
          <div className="tonight-deck__nav">
            <button
              type="button"
              className="chip"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
            >
              {t(lang, "tonightPrev")}
            </button>
            <button
              type="button"
              className="chip is-active"
              onClick={() => setIndex((i) => i + 1)}
            >
              {t(lang, "tonightComplete")}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="tonight-deck__dots" aria-hidden="true">
            {picks.map((p, i) => (
              <span
                key={p.id}
                className={`tonight-dot${i === index ? " is-active" : ""}${readIds.includes(p.id) ? " is-read" : ""}`}
              />
            ))}
            {bonus && <span className="tonight-dot is-bonus" />}
          </div>
          <p className="muted tonight-deck__ref">{entryReference(pick, lang)}</p>
          <h2 className="daily-hero__title">{title}</h2>
          <p className="daily-hero__excerpt">{explanation}</p>
          <p className="scope-line">{t(lang, "scopeLine")}</p>
          <div className="tonight-deck__actions">
            <a className="btn-gold" href={href.entry(pick.id)}>{t(lang, "openCard")}</a>
            {onMarkRead && (
              <button
                type="button"
                className={`btn-outline-gold${isRead ? " is-active" : ""}`}
                onClick={() => onMarkRead(pick.id)}
                aria-pressed={isRead}
              >
                <UiIcon name="check" size={16} /> {isRead ? t(lang, "markedRead") : t(lang, "markRead")}
              </button>
            )}
            <ShareImageButton
              className="btn-outline-gold"
              label={t(lang, "shareImage")}
              downloadLabel={t(lang, "downloadImage")} lang={lang}
              title={title}
              reference={entryReference(pick, lang)}
              arabic={pick.type === "hadith" ? pick.hadith?.arabic : undefined}
              body={pick.type === "hadith" ? (pick.hadith?.english ?? explanation) : explanation}
              scopeLine={t(lang, "scopeLine")}
              badges={[
                strengthLabel(lang, pick.strength),
                ...(gradeBadge ? [gradeBadge] : []),
                t(lang, entryTier(pick) === "curated" ? "curatedTier" : "qafVerifiedTier"),
              ]}
            />
          </div>
          <div className="tonight-deck__nav">
            <button
              type="button"
              className="chip"
              disabled={index === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
            >
              {t(lang, "tonightPrev")}
            </button>
            <button
              type="button"
              className="chip is-active"
              onClick={() => setIndex((i) => i + 1)}
            >
              {index + 1 >= totalCards ? t(lang, "tonightComplete") : t(lang, "tonightNext")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Wave-1 Lesser-Known Signs (P1b): quarantine, optics, metrology, calendars,
 * hygiene, agriculture — surfaced from existing 515 corpus with attributed grades.
 */
export function LesserKnownSignsSection({ entries, lang }: { entries: Entry[]; lang: LangCode }) {
  const locale = useLocaleContent(lang);
  const pioneerLoc = usePioneerLocale(lang);
  const [cat, setCat] = useState<"all" | GemCategory>("all");
  const [showAll, setShowAll] = useState(false);

  const byId = new Map(entries.map((e) => [e.id, e]));
  const allItems = LESSER_KNOWN_GEMS
    .map((gem) => ({ gem, entry: byId.get(gem.id) }))
    .filter((x): x is { gem: (typeof LESSER_KNOWN_GEMS)[number]; entry: Entry } => Boolean(x.entry));

  if (allItems.length === 0) return null;

  const categories: { id: GemCategory; key: (typeof LESSER_KNOWN_GEMS)[number]["categoryKey"] }[] = [];
  for (const { gem } of allItems) {
    if (!categories.some((c) => c.id === gem.category)) {
      categories.push({ id: gem.category, key: gem.categoryKey });
    }
  }

  const filtered = cat === "all" ? allItems : allItems.filter((x) => x.gem.category === cat);
  const visible = showAll || cat !== "all" ? filtered : filtered.slice(0, 6);

  return (
    <section className="panel gems-section" aria-label={t(lang, "lesserKnownSigns")}>
      <div className="tonight-deck__head">
        <div className="science-box__label">{t(lang, "lesserKnownSigns")}</div>
        <div className="tonight-deck__actions">
          <a className="chip is-active" href={href.keepsake}>{t(lang, "keepsakeTitle")}</a>
          <a className="chip is-active" href={href.halaqah()}>{t(lang, "halaqahOpenBtn")}</a>
        </div>
      </div>
      <p className="muted">{t(lang, "lesserKnownSignsSub")}</p>
      <div className="filter-row">
        <button
          type="button"
          className={`filter-pill${cat === "all" ? " is-active" : ""}`}
          onClick={() => setCat("all")}
        >
          {t(lang, "gemsAllCategories", { n: allItems.length })}
        </button>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`filter-pill${cat === c.id ? " is-active" : ""}`}
            onClick={() => setCat(c.id)}
          >
            {t(lang, c.key)}
          </button>
        ))}
      </div>
      <div className="gems-grid">
        {visible.map(({ gem, entry }) => {
          const ref0 = entry.hadith?.references[0];
          const linkedPioneer = pioneersForEntry(entry)[0];
          return (
            <div key={entry.id} className="gem-card">
              <a className="gem-card__link" href={href.entry(entry.id)}>
                <span className="gem-card__cat">{t(lang, gem.categoryKey)}</span>
                <strong className="gem-card__title">{entryTitle(locale, entry)}</strong>
                <span className="muted gem-card__meta">
                  {entryReference(entry, lang)}
                  {ref0?.grade ? ` · ${ref0.grade} (${ref0.gradedBy})` : ""}
                </span>
              </a>
              {linkedPioneer && (
                <a className="chip gem-card__pioneer" href={href.pioneers(linkedPioneer.id)}>
                  {pioneerName(linkedPioneer, pioneerLoc)}
                </a>
              )}
            </div>
          );
        })}
      </div>
      {cat === "all" && filtered.length > 6 && (
        <button type="button" className="btn-outline-gold btn-block" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t(lang, "gemsShowFewer") : t(lang, "gemsShowAll", { n: filtered.length })}
        </button>
      )}
      <p className="scope-line">{t(lang, "scopeLine")}</p>
    </section>
  );
}

/**
 * Friday Tafakkur (P3): active on Friday in the 04:00-rollover local day,
 * with deterministic pick and offline .ics calendar reminder download.
 */
export function FridayTafakkurBanner({ entries, lang }: { entries: Entry[]; lang: LangCode }) {
  const locale = useLocaleContent(lang);
  if (!isFridayInRollover()) return null;
  const pick = fridayTafakkurPick(entries);
  if (!pick) return null;

  const downloadIcs = () => {
    const ics = buildFridayIcs(pick);
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "friday-tafakkur.ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="panel friday-banner" aria-label={t(lang, "fridayTafakkurTitle")}>
      <div className="science-box__label">{t(lang, "fridayTafakkurTitle")}</div>
      <p className="muted">{t(lang, "fridayTafakkurSub")}</p>
      <h3 className="friday-banner__title">{entryTitle(locale, pick)}</h3>
      <p className="scope-line">{t(lang, "scopeLine")}</p>
      <div className="tonight-deck__actions">
        <a className="btn-gold" href={href.entry(pick.id)}>{t(lang, "openCard")}</a>
        <button type="button" className="btn-outline-gold" onClick={downloadIcs}>
          {t(lang, "fridayAddCalendar")}
        </button>
      </div>
    </section>
  );
}

/**
 * Muslim Pioneers Drawer (P4): attributed historical scholars only.
 */
export function HomePioneersDrawer({ lang }: { lang: LangCode }) {
  const [open, setOpen] = useState(false);
  const pioneerLoc = usePioneerLocale(lang);
  return (
    <section className="panel pioneer-drawer" aria-label={t(lang, "pioneersTitle")}>
      <div className="tonight-deck__head">
        <button type="button" className="link-gold" onClick={() => setOpen((v) => !v)}>
          {t(lang, "pioneersTitle")} {open ? "↑" : isRtl(lang) ? "←" : "→"}
        </button>
        <a className="chip is-active" href={href.pioneers()}>
          {t(lang, "pioneersViewAll", { n: PIONEERS.length })}
        </a>
      </div>
      {open && (
        <div className="pioneer-drawer__body">
          <p className="muted pioneer-drawer__note">{t(lang, "pioneersNote")}</p>
          <ul className="pioneer-list">
            {PIONEERS.slice(0, 6).map((p) => (
              <li key={p.id}>
                <a className="link-gold" href={href.pioneers(p.id)}>
                  <strong>{pioneerName(p, pioneerLoc)}</strong>
                </a>{" "}
                ({p.dates}) — {pioneerSummary(p, pioneerLoc)}{" "}
                <span className="muted">[{p.primarySource}]</span>
              </li>
            ))}
          </ul>
          <a className="btn-outline-gold" href={href.pioneers()}>
            {t(lang, "pioneersViewAll", { n: PIONEERS.length })}
          </a>
        </div>
      )}
    </section>
  );
}

export function Shelves({ entries, readIds, lang, onInstallPack, installedPacks }: {
  entries: Entry[]; readIds: string[]; lang: LangCode;
  onInstallPack?: (scienceId: string) => Promise<void>;
  installedPacks?: string[];
}) {
  const shelves = shelfProgress(entries, readIds);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const visibleSciences = showAll ? taxonomy.sciences : taxonomy.sciences.slice(0, 6);
  return (
    <section className="panel shelves" aria-label={t(lang, "shelves")}>
      <div className="science-box__label">{t(lang, "shelves")}</div>
      {error && <p className="pending-note" role="alert">{error}</p>}
      <div className="shelf-grid">
        {visibleSciences.map((science) => {
          const shelf = shelves.find((s) => s.scienceId === science.id);
          const installed = installedPacks?.includes(science.id);
          return (
            <div key={science.id} className="shelf">
              <a href={href.science(science.id)} className="shelf__name">
                {scienceName(lang, science.id, science.name)}
              </a>
              <div className="shelf__bar" role="progressbar"
                aria-valuenow={shelf?.pct ?? 0} aria-valuemin={0} aria-valuemax={100}
                aria-label={scienceName(lang, science.id, science.name)}>
                <span style={{ width: `${shelf?.pct ?? 0}%` }} />
              </div>
              <span className="muted shelf__meta">
                {t(lang, "shelfProgress", { done: shelf?.read ?? 0, total: shelf?.total ?? 0 })}
                {" · "}<bdi dir="ltr" className="bidi-num">{fmtNum(lang, shelf?.pct ?? 0)}%</bdi>
              </span>
              {onInstallPack && !installed && (
                <button
                  className="chip shelf__install" disabled={busy === science.id}
                  onClick={async () => {
                    setBusy(science.id); setError(null);
                    try { await onInstallPack(science.id); }
                    catch { setError(t(lang, "packChecksumError")); }
                    finally { setBusy(null); }
                  }}
                >
                  {busy === science.id ? t(lang, "packInstalling") : t(lang, "installPack")}
                </button>
              )}
              {installed && <span className="chip is-active">{t(lang, "packInstalled")}</span>}
            </div>
          );
        })}
      </div>
      {taxonomy.sciences.length > 6 && (
        <button type="button" className="btn-outline-gold btn-block" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t(lang, "showFewerShelves") : t(lang, "showAllShelves", { n: taxonomy.sciences.length })}
        </button>
      )}
      <p className="muted">{t(lang, "offlinePackNote")}</p>
    </section>
  );
}

export function SealBadge({ entries, readIds, pathPrefix, lang, scope }: {
  entries: Entry[]; readIds: string[]; pathPrefix: string[];
  lang: LangCode; scope: "topic" | "subcategory";
}) {
  const seal = sealFor(entries, readIds, pathPrefix);
  if (seal.total === 0) return null;
  return (
    <p className={`seal-row${seal.complete ? " is-complete" : ""}`} role="status">
      <span className="seal-medal" aria-hidden="true">{seal.complete ? "✦" : "○"}</span>
      {seal.complete
        ? t(lang, scope === "topic" ? "topicComplete" : "subcategoryComplete")
        : `${t(lang, "shelfProgress", { done: seal.done, total: seal.total })}`}
    </p>
  );
}

export function PrivacyPanel({ lang, onExportAll }: {
  lang: LangCode; onExportAll: () => void;
}) {
  return (
    <section className="panel" aria-label={t(lang, "privacy")}>
      <div className="science-box__label">{t(lang, "privacy")}</div>
      <p className="muted">{t(lang, "privacyBody")}</p>
      <button className="btn-outline-gold" onClick={onExportAll}>
        {t(lang, "exportAllData")}
      </button>
    </section>
  );
}

/** Read-state hook: persisted read entry ids (seals/shelves/daily). */
export function useReadIds(): [string[], (id: string) => void] {
  const [readIds, setReadIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("sci-qh-read") ?? "[]"); }
    catch { return []; }
  });
  const markRead = (id: string) => {
    setReadIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      try { localStorage.setItem("sci-qh-read", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  useEffect(() => {
    import("../lib/store").then(({ kvGet }) =>
      kvGet<string[]>("readIds").then((saved) => {
        if (saved && saved.length > readIds.length) setReadIds(saved);
      }).catch(() => undefined),
    ).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [readIds, markRead];
}
