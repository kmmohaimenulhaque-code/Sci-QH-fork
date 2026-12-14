import { useEffect, useMemo, useState } from "react";
import type { Entry } from "../lib/types";
import { fmtNum, t, type LangCode } from "../lib/i18n";
import { href } from "../lib/router";
import { dataUrlToBlob, saveImageBlob } from "../lib/share-image";
import { entryReference } from "../lib/taxonomy";
import { entryTitle, useLocaleContent } from "../lib/locale-content";
import { LESSER_KNOWN_GEMS } from "../lib/gems";
import {
  HALAQAH_MAX_ENTRIES,
  HALAQAH_MIN_ENTRIES,
  STARTER_HALAQAH_PACKS,
  decodeHalaqahPack,
  encodeHalaqahPack,
  generateHalaqahQrDataUrl,
  halaqahShareUrl,
} from "../lib/halaqah";
import { UiIcon } from "./icons";
import { pioneerName, pioneersForEntry, usePioneerLocale } from "../lib/pioneers";
import { addToKeepsake, isInKeepsake, removeFromKeepsake } from "../lib/keepsake";

interface Props {
  entries: Entry[];
  lang: LangCode;
  token?: string;
}

export function HalaqahView({ entries, lang, token }: Props) {
  const locale = useLocaleContent(lang);
  const pioneerLoc = usePioneerLocale(lang);
  const decoded = useMemo(
    () => (token ? decodeHalaqahPack(token, entries) : null),
    [token, entries],
  );

  const starter0 = STARTER_HALAQAH_PACKS[0];
  const starterTitle = (p: (typeof STARTER_HALAQAH_PACKS)[number]) =>
    lang === "fa" ? p.titleFa : lang === "bn" ? p.titleBn : p.titleEn;

  const [packTitle, setPackTitle] = useState<string>(() =>
    decoded?.ok ? decoded.title : starterTitle(starter0),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    decoded?.ok ? decoded.entries.map((e) => e.id) : starter0.entryIds,
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [keepsakeTick, setKeepsakeTick] = useState(0);

  useEffect(() => {
    if (decoded?.ok) {
      setPackTitle(decoded.title);
      setSelectedIds(decoded.entries.map((e) => e.id));
    }
  }, [decoded]);

  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const orderedEntries = useMemo(
    () => selectedIds.map((id) => byId.get(id)).filter((e): e is Entry => Boolean(e)),
    [selectedIds, byId],
  );

  const origin = typeof window !== "undefined" ? window.location.origin : "https://sciqh.vercel.app";
  const shareUrl = useMemo(
    () => halaqahShareUrl(packTitle, selectedIds, origin),
    [packTitle, selectedIds, origin],
  );

  useEffect(() => {
    let cancelled = false;
    if (selectedIds.length < HALAQAH_MIN_ENTRIES) {
      setQrDataUrl(null);
      return;
    }
    generateHalaqahQrDataUrl(shareUrl)
      .then((url) => { if (!cancelled) setQrDataUrl(url); })
      .catch(() => { if (!cancelled) setQrDataUrl(null); });
    return () => { cancelled = true; };
  }, [shareUrl, selectedIds.length]);

  const gemPool = useMemo(
    () => LESSER_KNOWN_GEMS.map((g) => byId.get(g.id)).filter((e): e is Entry => Boolean(e)),
    [byId],
  );

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= HALAQAH_MAX_ENTRIES) return prev;
      return [...prev, id];
    });
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* fallback ignored */
    }
  };

  const downloadQr = () => {
    if (!qrDataUrl) return;
    const fileName = `halaqah-${encodeHalaqahPack(packTitle, selectedIds).slice(0, 12)}-qr.png`;
    saveImageBlob(dataUrlToBlob(qrDataUrl), fileName, { title: packTitle }).catch(() => undefined);
  };

  return (
    <section className="halaqah-view">
      <a className="link-gold" href={href.home}>← {t(lang, "navHome")}</a>
      <h1 className="lesson-title">{t(lang, "halaqahTitle")}</h1>
      <p className="muted">{t(lang, "halaqahSub")}</p>

      {decoded?.empty && (
        <div className="panel pending-note" role="alert">
          {t(lang, "halaqahEmptyNotice")}
        </div>
      )}
      {decoded && decoded.invalidIds.length > 0 && (
        <div className="panel pending-note" role="status">
          {t(lang, "halaqahInvalidNotice", { n: decoded.invalidIds.length })}
        </div>
      )}
      {decoded?.oversized && (
        <div className="panel pending-note" role="status">
          {t(lang, "halaqahOversizedNotice", { max: HALAQAH_MAX_ENTRIES })}
        </div>
      )}

      {/* Starter Packs */}
      <div className="panel">
        <div className="science-box__label">{t(lang, "halaqahStarterPacks")}</div>
        <div className="filter-row">
          {STARTER_HALAQAH_PACKS.map((sp) => (
            <button
              key={sp.id}
              type="button"
              className="filter-pill"
              onClick={() => {
                setPackTitle(starterTitle(sp));
                setSelectedIds(sp.entryIds);
                window.location.hash = href.halaqah(encodeHalaqahPack(starterTitle(sp), sp.entryIds));
              }}
            >
              {starterTitle(sp)}
            </button>
          ))}
        </div>
      </div>

      {/* Active Pack + Local QR & Share URL */}
      <div className="panel halaqah-share-panel">
        <h2 className="daily-hero__title" dir="auto">{packTitle || "Halaqah Pack"}</h2>
        <p className="muted">
          {t(lang, "halaqahMinMaxNote", {
            count: selectedIds.length,
            max: HALAQAH_MAX_ENTRIES,
            min: HALAQAH_MIN_ENTRIES,
          })}
        </p>

        {orderedEntries.length > 0 && (
          <ol className="halaqah-list">
            {orderedEntries.map((e, idx) => {
              const ref0 = e.hadith?.references[0];
              return (
                <li key={e.id} className="halaqah-item">
                  <div className="halaqah-item__head">
                    <span className="ref-badge" dir="auto">
                      {fmtNum(lang, idx + 1)}. {entryReference(e, lang)}
                    </span>
                    {ref0?.grade && (
                      <span className="strength-badge strength-badge--grade">
                        <bdi>{ref0.grade} · {t(lang, "gradedBy", { scholar: ref0.gradedBy })}</bdi>
                      </span>
                    )}
                  </div>
                  <div className="tonight-deck__head">
                    <a className="halaqah-item__title" href={href.entry(e.id)}>
                      {entryTitle(locale, e)}
                    </a>
                    <button
                      type="button"
                      className={`chip${isInKeepsake(e.id) ? " is-active" : ""}`}
                      data-tick={keepsakeTick}
                      onClick={() => {
                        if (isInKeepsake(e.id)) removeFromKeepsake(e.id);
                        else addToKeepsake(e.id);
                        setKeepsakeTick((n) => n + 1);
                      }}
                    >
                      {isInKeepsake(e.id) ? t(lang, "keepsakeAdded") : t(lang, "keepsakeAdd")}
                    </button>
                  </div>
                  {pioneersForEntry(e).length > 0 && (
                    <div className="related-chips">
                      {pioneersForEntry(e).slice(0, 3).map((p) => (
                        <a key={p.id} className="chip" href={href.pioneers(p.id)}>
                          {pioneerName(p, pioneerLoc)}
                        </a>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <p className="scope-line">
          {t(lang, "scopeLine")} ·{" "}
          <a href="https://github.com/kmmohaimenulhaque-code/sci-qh/issues" target="_blank" rel="noreferrer">
            {t(lang, "reportCorrection")} ↗
          </a>
        </p>

        {qrDataUrl && (
          <div className="halaqah-qr-box">
            <img src={qrDataUrl} alt={packTitle} width={220} height={220} className="halaqah-qr-img" />
            <div className="tonight-deck__actions">
              <button type="button" className="btn-gold" onClick={copyUrl}>
                <UiIcon name="share" size={16} /> {copied ? t(lang, "halaqahUrlCopied") : t(lang, "halaqahCopyUrl")}
              </button>
              <button type="button" className="btn-outline-gold" onClick={downloadQr}>
                {t(lang, "halaqahDownloadQr")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Build-Your-Own Pack */}
      <div className="panel">
        <div className="science-box__label">{t(lang, "halaqahBuilder")}</div>
        <label className="muted" htmlFor="halaqah-title-input">{t(lang, "halaqahPackTitleLabel")}</label>
        <input
          id="halaqah-title-input"
          type="text"
          className="halaqah-input"
          value={packTitle}
          placeholder={t(lang, "halaqahPackTitlePlaceholder")}
          onChange={(e) => setPackTitle(e.target.value)}
        />
        <p className="muted">
          {t(lang, "halaqahSelectEntries", { min: HALAQAH_MIN_ENTRIES, max: HALAQAH_MAX_ENTRIES })}
        </p>
        <div className="halaqah-picker">
          {gemPool.map((e) => {
            const active = selectedIds.includes(e.id);
            return (
              <button
                key={e.id}
                type="button"
                className={`filter-pill${active ? " is-active" : ""}`}
                onClick={() => toggleId(e.id)}
              >
                {active ? "✓ " : "+ "}{entryTitle(locale, e)}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
