import { useEffect, useState } from "react";
import type { Entry } from "../lib/types";
import { href } from "../lib/router";
import {
  daysUntilRefresh, fetchQuranStatus, syncNow, type QuranStatus,
} from "../lib/quran";
import {
  countCachedVerses, getSyncMeta, type Settings, type SyncMeta,
} from "../lib/store";
import { fmtDateTime, fmtDecimal, t, tCount } from "../lib/i18n";
import { UiIcon } from "./icons";
import { CompleteLibraryCard } from "./LibraryView";

interface Props {
  entries: Entry[];
  settings: Settings;
  onSettingsChange: (s: Settings) => void;
}

/**
 * Offline Vault: Content Sync status with 7-day countdown, Sync now
 * (English + Bengali + chosen language), portable full collection
 * export/import, Arabic size. App language itself lives in Settings.
 * Honest unconfigured/offline states, all localised.
 */
export function VaultSettings({ entries, settings, onSettingsChange }: Props) {
  const lang = settings.lang;
  const [meta, setMeta] = useState<SyncMeta | null>(null);
  const [status, setStatus] = useState<QuranStatus | null>(null);
  const [cachedCount, setCachedCount] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);

  async function refresh() {
    const [m, s, c] = await Promise.all([getSyncMeta(), fetchQuranStatus(), countCachedVerses()]);
    setMeta(m); setStatus(s); setCachedCount(c);
  }
  useEffect(() => { refresh(); }, []);

  async function onSync() {
    setSyncing(true);
    const m = await syncNow(lang);
    setMeta(m);
    setCachedCount(await countCachedVerses());
    setSyncing(false);
  }

  const hadithCount = entries.filter((e) => e.type === "hadith").length;
  const ayahCount = entries.filter((e) => e.type === "ayah").length;
  const countdown = meta ? daysUntilRefresh(meta) : null;

  const syncLine = !meta
    ? t(lang, "syncChecking")
    : meta.status === "unconfigured"
      ? t(lang, "syncUnconfigured")
      : meta.lastSyncAt
        ? countdown !== null
          ? tCount(lang, "syncedLine", countdown, {
              date: fmtDateTime(lang, new Date(meta.lastSyncAt)),
            })
          : t(lang, "syncedOnly", { date: fmtDateTime(lang, new Date(meta.lastSyncAt)) })
        : t(lang, "notSyncedYet");

  const statusLine = !status
    ? null
    : status.kind === "configured"
      ? t(lang, "statusConfigured")
      : status.kind === "unconfigured"
        ? t(lang, "statusUnconfigured")
        : status.kind === "offline"
          ? t(lang, "statusOffline")
          : t(lang, "statusHttp", { status: status.httpStatus ?? 0 });

  return (
    <section className="vault-view">
      <h1 className="vault-title">{t(lang, "vaultTitle")}</h1>
      <p className="share-sheet__sub vault-subtitle">{t(lang, "vaultSubtitle")}</p>

      <div className="panel vault-card">
        <div className="vault-card__head">
          <h2>{cachedCount && cachedCount > 0 ? t(lang, "offlineReady") : t(lang, "vault")}</h2>
          <span className="pill-offline">{navigator.onLine ? t(lang, "online") : t(lang, "offline")}</span>
        </div>
        <p>{t(lang, "qfSync")}</p>
        <p className="muted">{syncLine}</p>
        {statusLine && <p className="muted">{statusLine}</p>}
        {meta?.status === "error" && (
          <p className="prayer-error" role="alert">
            {meta.message || t(lang, "syncError")}
          </p>
        )}
        {(meta?.fetchedCount != null || meta?.validatedCount != null || meta?.cachedCount != null) && (
          <p className="muted">
            Fetched {meta.fetchedCount ?? 0} · Validated {meta.validatedCount ?? 0} · Cached {meta.cachedCount ?? 0}
          </p>
        )}
        <p className="muted">
          {cachedCount === null
            ? t(lang, "countingCached")
            : tCount(lang, "cachedVerses", cachedCount)}
        </p>
        <button className="btn-outline-gold btn-block" onClick={onSync} disabled={syncing}>
          <UiIcon name="sync" size={16} /> {syncing ? t(lang, "syncing") : meta?.status === "error" ? "Retry Sync" : t(lang, "syncNow")}
        </button>
        <hr className="hairline" />
        <p className="vault-row">
          <span>{t(lang, "hadithAyahOnDevice", { h: hadithCount, a: ayahCount })}</span>
          <span className="gold-check"><UiIcon name="check" size={16} /></span>
        </p>
      </div>

      <CompleteLibraryCard lang={lang} />

      <div className="panel vault-card">
        <h2>{t(lang, "portableCollection")}</h2>
        <p className="muted">{t(lang, "offlineTransfer")}</p>
        <a className="btn-outline-gold btn-block" href={href.shareCollection}>
          <UiIcon name="upload" size={16} /> {t(lang, "exportPack")}
        </a>
        <a className="btn-outline-gold btn-block" href={href.import}>
          <UiIcon name="download" size={16} /> {t(lang, "importBackup")}
        </a>
      </div>

      <div className="panel vault-card">
        <h2>{t(lang, "languageTypography")}</h2>
        <p className="muted">{t(lang, "languageInSettings")}</p>
        <a className="btn-outline-gold btn-block" href={href.keepsake}>
          {t(lang, "keepsakeTitle")}
        </a>
        <a className="btn-outline-gold btn-block" href={href.settings}>
          <UiIcon name="gear" size={16} /> {t(lang, "openSettings")}
        </a>
        <hr className="hairline" />
        <div className="vault-row vault-row--slider">
          <span>
            {t(lang, "arabicFontSize")}
            <span className="muted block">
              {t(lang, "arabicFontSizeSub", { size: fmtDecimal(lang, settings.arabicSizeRem) })}
            </span>
          </span>
          <input
            type="range" min={1.2} max={2.6} step={0.05} value={settings.arabicSizeRem}
            aria-label={t(lang, "arabicFontSize")} className="gold-range"
            onChange={(e) => onSettingsChange({ ...settings, arabicSizeRem: Number(e.target.value) })}
          />
        </div>
        <p className="arabic-preview" dir="rtl" lang="ar" aria-hidden="true">ع</p>
        <p className="muted">{t(lang, "dariTajikRoadmap")}</p>
        <p className="no-accounts-pill">
          <UiIcon name="lock" size={14} /> {t(lang, "noAccounts")}
        </p>
      </div>
    </section>
  );
}
