import { useEffect, useState } from "react";
import type { Entry } from "../lib/types";
import { href } from "../lib/router";
import { entryReference, strengthLabel } from "../lib/taxonomy";
import { hydrateAyah, type HydrationResult, type Lang } from "../lib/quran";
import { fmtAyahRef, fmtNum, fmtRefNumber, isRtl, languageMeta, t } from "../lib/i18n";
import { UiIcon } from "./icons";
import { entryTier } from "../lib/engage";
import { isWave1Gem } from "../lib/gems";
import { pioneerName, pioneerSummary, pioneersForEntry, usePioneerLocale } from "../lib/pioneers";
import { MAX_NOTE_LENGTH, addToKeepsake, deleteEntryNote, getEntryNote, isInKeepsake, removeFromKeepsake, setEntryNote } from "../lib/keepsake";
import { ShareImageButton } from "./ShareImageButton";
import { entryClassicalNote, entryExplanation, entryTitle, isTranslated, useLocaleContent } from "../lib/locale-content";

interface Props {
  entry: Entry;
  /** Chosen app language (Settings). No per-card toggle anymore. */
  lang: Lang;
  related: Entry[];
  bookmarked: boolean;
  onToggleBookmark: (id: string) => void;
  isRead?: boolean;
  onMarkRead?: (id: string) => void;
}

/**
 * Entry card: reference badge, strength pill, RTL Arabic slot, translation
 * in the chosen Settings language (English fallback labelled when Quran
 * Foundation has no translation for it), science explanation box,
 * citations, classical note, related chips, share/bookmark. Ayah text
 * hydrates from the device cache / Content Sync proxy; until then an
 * honest placeholder, never fake text. Curated explanation/hadith text
 * stays English and is labelled as such outside English.
 */
export function EntryCard({ entry, lang, related, bookmarked, onToggleBookmark, isRead, onMarkRead }: Props) {
  const [hydration, setHydration] = useState<HydrationResult | null>(null);
  const [showSources, setShowSources] = useState(false);
  const [showPioneers, setShowPioneers] = useState(false);
  const [inKeepsake, setInKeepsake] = useState(() => isInKeepsake(entry.id));
  const [noteText, setNoteText] = useState(() => getEntryNote(entry.id));
  const [noteSaved, setNoteSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setInKeepsake(isInKeepsake(entry.id));
    setNoteText(getEntryNote(entry.id));
    setNoteSaved(false);
    if (entry.type === "ayah" && entry.ayah) {
      setHydration(null);
      hydrateAyah(entry.ayah, lang).then((r) => { if (!cancelled) setHydration(r); });
    }
    return () => { cancelled = true; };
  }, [entry, lang]);

  const locale = useLocaleContent(lang);
  const pioneerLoc = usePioneerLocale(lang);
  const translated = lang === "en" || isTranslated(locale, entry);
  const title = entryTitle(locale, entry);
  const explanation = entryExplanation(locale, entry);
  const classicalNote = entryClassicalNote(locale, entry);
  const firstRef = entry.hadith?.references[0];
  const grade = firstRef?.grade;
  const gradedBy = firstRef?.gradedBy;
  const gradeBadge = grade
    ? (gradedBy ? `${grade} · ${t(lang, "gradedBy", { scholar: gradedBy })}` : grade)
    : undefined;
  const translationLang = hydration?.translationLang ?? lang;
  const pioneers = pioneersForEntry(entry);

  return (
    <article className="entry-card">
      <div className="entry-card__header">
        <span className="ref-badge" dir="auto">
          {entry.type === "ayah" && entry.ayah
            ? `${t(lang, "surahWord")} ${fmtAyahRef(lang, entry.ayah.surah, entry.ayah.ayahFrom, entry.ayah.ayahTo).replace(":", " : ")}`
            : entryReference(entry, lang)}
        </span>
        <span className="entry-card__badges">
          {isWave1Gem(entry.id) && (
            <span className="strength-badge strength-badge--gem">{t(lang, "lesserKnownBadge")}</span>
          )}
          {gradeBadge && (
            <span className="strength-badge strength-badge--grade">
              <UiIcon name="star" size={12} /> <bdi>{gradeBadge}</bdi>
            </span>
          )}
          <span className="strength-badge">{strengthLabel(lang, entry.strength)}</span>
          <span className={`strength-badge tier-badge tier-badge--${entryTier(entry)}`}>
            {t(lang, entryTier(entry) === "curated" ? "curatedTier"
              : entryTier(entry) === "qaf-verified" ? "qafVerifiedTier"
              : entryTier(entry) === "qaf-sampled" ? "qafSampledTier" : "autoTier")}
          </span>
        </span>
      </div>

      <h3 className="entry-card__title">{title}</h3>
      {entry.type === "ayah" && entry.ayah && (
        <p className="entry-card__subref">
          {entry.ayah.surahName.startsWith("Surah ")
            ? fmtAyahRef(lang, entry.ayah.surah, entry.ayah.ayahFrom, entry.ayah.ayahTo)
            : t(lang, "surahNameRef", {
                name: entry.ayah.surahName,
                ref: fmtAyahRef(lang, entry.ayah.surah, entry.ayah.ayahFrom, entry.ayah.ayahTo),
              })}
        </p>
      )}

      {entry.type === "ayah" ? (
        <>
          {hydration === null ? (
            <div className="arabic-placeholder">{t(lang, "checkingCache")}</div>
          ) : hydration.state === "ready" ? (
            <>
              <div className="arabic-block" dir="rtl" lang="ar">
                {hydration.verses.map((v) => (
                  <span key={v.ayah}>{v.arabic} <span className="ayah-marker">۝{fmtNum(lang, v.ayah)}</span> </span>
                ))}
              </div>
              {hydration.fallback && (
                <p className="translation-fallback-note">
                  {t(lang, "translationFallback", { language: languageMeta(lang).nativeName })}
                </p>
              )}
              {hydration.verses.some((v) => v.translation) ? (
                <p
                  className={`translation-text${translationLang === "bn" ? " is-bengali" : ""}`}
                  dir={isRtl(translationLang) ? "rtl" : "ltr"}
                  lang={translationLang}
                >
                  {hydration.verses.map((v) => v.translation).filter(Boolean).join(" ")}
                </p>
              ) : (
                <p className="translation-text translation-text--missing">
                  {t(lang, "translationMissing")}
                </p>
              )}
            </>
          ) : (
            <div className="arabic-placeholder">
              <span className="arabic-placeholder__title">
                {hydration.state === "offline"
                  ? t(lang, "ayahOfflineTitle")
                  : t(lang, "ayahNotSynced")}
              </span>
              <span>
                {hydration.state === "unconfigured"
                  ? t(lang, "placeholderUnconfigured")
                  : hydration.state === "offline"
                    ? t(lang, "placeholderOffline")
                    : hydration.state === "error"
                      ? t(lang, "placeholderError")
                      : t(lang, "placeholderNotSynced")}
              </span>
              <span className="arabic-placeholder__note">{t(lang, "placeholderNote")}</span>
            </div>
          )}
        </>
      ) : (
        <>
          {entry.hadith?.arabic ? (
            <div className="arabic-block" dir="rtl" lang="ar">{entry.hadith.arabic}</div>
          ) : (
            <div className="arabic-placeholder">
              <span className="arabic-placeholder__title">{t(lang, "referenceOnly")}</span>
              <span>{t(lang, "referenceOnlyBody")}</span>
            </div>
          )}
          {entry.hadith?.english && (
            <>
              {lang !== "en" && (
                <p className="translation-fallback-note">{t(lang, "hadithEnglishNote")}</p>
              )}
              <p className="translation-text" dir="ltr" lang="en">{entry.hadith.english}</p>
            </>
          )}
          {entry.hadith && (
            <ul className="hadith-refs">
              {entry.hadith.references.map((r) => (
                <li key={`${r.book}-${r.number}`}>
                  {r.sourceUrl ? (
                    <a href={r.sourceUrl} target="_blank" rel="noreferrer">
                      {r.book} {fmtRefNumber(lang, r.number)}
                    </a>
                  ) : (
                    <>{r.book} {fmtRefNumber(lang, r.number)}</>
                  )}{" "}— {r.grade} ({r.gradedBy})
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <div className="science-box">
        <div className="science-box__label">{t(lang, "scienceExplanation")}</div>
        {!translated && (
          <p className="translation-fallback-note">{t(lang, "contentEnglishNote")}</p>
        )}
        <p className="science-box__body" dir={translated ? undefined : "ltr"} lang={translated ? lang : "en"}>{explanation}</p>
        {(entry.scienceCitations.length > 0 || classicalNote) && (
          <>
            <button className="link-gold" onClick={() => setShowSources((s) => !s)}>
              {t(lang, "sourcesNote")} {showSources ? "↑" : isRtl(lang) ? "←" : "→"}
            </button>
            {showSources && (
              <div className="sources">
                {entry.scienceCitations.length > 0 && (
                  <ul>{entry.scienceCitations.map((c, i) => <li key={i}>{c}</li>)}</ul>
                )}
                {classicalNote && <p className="classical-note" dir={translated ? undefined : "ltr"} lang={translated ? lang : "en"}>{classicalNote}</p>}
              </div>
            )}
          </>
        )}
      </div>

      {entry.reviewerStatus === "pending" && (
        <p className="pending-note">{t(lang, "pendingNote")}</p>
      )}

      {related.length > 0 && (
        <div>
          <div className="related-label">{t(lang, "relatedEntries")}</div>
          <div className="related-chips">
            {related.map((r) => (
              <a key={r.id} className="related-chip" href={href.entry(r.id)}>{entryTitle(locale, r)}</a>
            ))}
          </div>
        </div>
      )}

      {entryTier(entry) !== "curated" && (
        <p className="pending-note">{t(lang, "tierNote")}</p>
      )}
      {entry.sourceUrl && (
        <p className="source-link-row">
          <a href={entry.sourceUrl} target="_blank" rel="noreferrer">
            {t(lang, "sourceLink")} ↗
          </a>
        </p>
      )}
      <p className="scope-line">
        {t(lang, "scopeLine")} ·{" "}
        <a href="https://github.com/kmmohaimenulhaque-code/sci-qh/issues" target="_blank" rel="noreferrer">
          {t(lang, "reportCorrection")} ↗
        </a>
      </p>
      <div className="entry-card__actions">
        <button
          type="button"
          className={`btn-outline-gold${inKeepsake ? " is-active" : ""}`}
          onClick={() => {
            if (inKeepsake) { removeFromKeepsake(entry.id); setInKeepsake(false); }
            else { addToKeepsake(entry.id); setInKeepsake(true); }
          }}
          aria-pressed={inKeepsake}
        >
          {inKeepsake ? t(lang, "keepsakeAdded") : t(lang, "keepsakeAdd")}
        </button>
        {onMarkRead && (
          <button
            type="button"
            className={`btn-outline-gold${isRead ? " is-active" : ""}`}
            onClick={() => onMarkRead(entry.id)}
            aria-pressed={Boolean(isRead)}
          >
            <UiIcon name="check" size={16} /> {isRead ? t(lang, "markedRead") : t(lang, "markRead")}
          </button>
        )}
        <a className="btn-outline-gold" href={href.map(`entry:${entry.id}`)}>
          {t(lang, "neuralMapViewNode")}
        </a>
        <a className="btn-outline-gold" href={href.shareCard(entry.id)}>
          <UiIcon name="share" size={16} /> {t(lang, "share")}
        </a>
        <ShareImageButton
          className="btn-outline-gold"
          label={t(lang, "shareImage")} downloadLabel={t(lang, "downloadImage")} lang={lang}
          title={title}
          reference={entryReference(entry, lang)}
          arabic={entry.type === "hadith" ? entry.hadith?.arabic
            : hydration?.verses.map((v) => v.arabic).join(" ")}
          body={entry.type === "hadith"
            ? (entry.hadith?.english ?? explanation)
            : (hydration?.verses.map((v) => v.translation).filter(Boolean).join(" ") || explanation)}
          scopeLine={t(lang, "scopeLine")}
          badges={[strengthLabel(lang, entry.strength),
            ...(gradeBadge ? [gradeBadge] : []),
            t(lang, entryTier(entry) === "curated" ? "curatedTier"
              : entryTier(entry) === "qaf-verified" ? "qafVerifiedTier"
              : entryTier(entry) === "qaf-sampled" ? "qafSampledTier" : "autoTier")]}
        />
        <button
          className={`btn-outline-gold${bookmarked ? " is-active" : ""}`}
          onClick={() => onToggleBookmark(entry.id)}
          aria-pressed={bookmarked}
        >
          <UiIcon name="bookmark" size={16} /> {bookmarked ? t(lang, "savedBtn") : t(lang, "bookmark")}
        </button>
      </div>

      <div className="keepsake-note-box no-print">
        <label className="muted" htmlFor={`entry-note-${entry.id}`}>{t(lang, "keepsakeNoteLabel")}</label>
        <textarea
          id={`entry-note-${entry.id}`}
          className="halaqah-input keepsake-textarea"
          rows={2}
          maxLength={MAX_NOTE_LENGTH}
          value={noteText}
          placeholder={t(lang, "keepsakeNotePlaceholder")}
          onChange={(e) => {
            const v = e.target.value.slice(0, MAX_NOTE_LENGTH);
            setNoteText(v);
            setEntryNote(entry.id, v);
            setNoteSaved(true);
          }}
        />
        <div className="tonight-deck__actions">
          {noteSaved && <span className="muted">{t(lang, "keepsakeNoteSaved")}</span>}
          {noteText.trim() && (
            <button type="button" className="chip" onClick={() => { deleteEntryNote(entry.id); setNoteText(""); setNoteSaved(false); }}>
              {t(lang, "keepsakeNoteDelete")}
            </button>
          )}
          <a className="link-gold" href={href.keepsake}>{t(lang, "keepsakeTitle")} →</a>
        </div>
      </div>

      {pioneers.length > 0 && (
        <div className="pioneer-drawer">
          <button type="button" className="link-gold" onClick={() => setShowPioneers((v) => !v)}>
            {t(lang, "pioneersTitle")} — {t(lang, "pioneersToggle")} {showPioneers ? "↑" : isRtl(lang) ? "←" : "→"}
          </button>
          {showPioneers && (
            <div className="pioneer-drawer__body">
              <p className="muted pioneer-drawer__note">{t(lang, "pioneersNote")}</p>
              <ul className="pioneer-list">
                {pioneers.map((p) => (
                  <li key={p.id}>
                    <a className="link-gold" href={href.pioneers(p.id)}>
                      <strong>{pioneerName(p, pioneerLoc)}</strong>
                    </a>{" "}
                    ({p.dates}) — {pioneerSummary(p, pioneerLoc)}{" "}
                    <span className="muted">[{p.primarySource}]</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
