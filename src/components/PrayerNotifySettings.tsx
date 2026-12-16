import { useState } from "react";
import type { Settings } from "../lib/store";
import { fmtDateTime, fmtNum, t, type LangCode } from "../lib/i18n";
import {
  CALC_METHODS, devicePlace, searchCities, type GeoPlace,
} from "../lib/prayer";
import {
  playAnchorSound, type AnchorId, type SoundChoice,
} from "../lib/notify";
import type { PrayerNotifyState } from "../lib/usePrayerNotify";

interface Props {
  settings: Settings;
  onSettingsChange: (s: Settings) => void;
  pn: PrayerNotifyState;
}

const ANCHORS: { id: AnchorId; labelKey: Parameters<typeof t>[1] }[] = [
  { id: "suhoor", labelKey: "anchorSuhoor" },
  { id: "fajr", labelKey: "anchorFajr" },
  { id: "iftar", labelKey: "anchorIftar" },
  { id: "taraweeh", labelKey: "anchorTaraweeh" },
  { id: "lastThird", labelKey: "anchorLastThird" },
];

const TIMEZONES = [
  "Asia/Dhaka", "Asia/Kolkata", "Asia/Karachi", "Asia/Dubai", "Asia/Riyadh",
  "Asia/Kuala_Lumpur", "Asia/Jakarta", "Asia/Singapore", "Asia/Tokyo",
  "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Moscow",
  "Africa/Cairo", "America/New_York", "America/Chicago", "America/Los_Angeles",
  "America/Sao_Paulo", "Australia/Sydney", "UTC",
];

function fmtTime(lang: LangCode, hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${fmtNum(lang, h)}:${fmtNum(lang, m).padStart(2, "0")}`;
}

export function PrayerNotifySettings({ settings, onSettingsChange, pn }: Props) {
  const lang = settings.lang;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeoPlace[]>([]);
  const [locError, setLocError] = useState<string | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const notify = settings.notify;
  const prayer = settings.prayer;

  const setNotify = (patch: Partial<typeof notify>) =>
    onSettingsChange({ ...settings, notify: { ...notify, ...patch } });
  const setPrayer = (patch: Partial<typeof prayer>) => {
    onSettingsChange({ ...settings, prayer: { ...prayer, ...patch } });
    setTimeout(() => pn.refresh(true).catch(() => undefined), 50);
  };

  const sourceLabel = t(lang, {
    manual: "locSourceManual", device: "locSourceDevice", ip: "locSourceIp",
    cached: "locSourceCached", default: "locSourceDefault",
  }[pn.place.source] as Parameters<typeof t>[1]);

  const doSearch = async () => {
    if (!query.trim()) return;
    try {
      setResults(await searchCities(query.trim()));
      setLocError(null);
    } catch (err) {
      setResults([]);
      setLocError(err instanceof Error ? err.message : "City search failed");
    }
  };

  const doDevice = async () => {
    try {
      const p = await devicePlace();
      pn.setPlace({ ...p, city: pn.place.city, country: pn.place.country, countryCode: pn.place.countryCode });
      setLocError(null);
    } catch (err) {
      setLocError(err instanceof Error ? err.message : "Device location failed");
    }
  };

  const today = pn.today;
  const suhoorEnd = today
    ? (() => {
        const [h, m] = today.fajr.split(":").map(Number);
        const total = h * 60 + m - prayer.suhoorBufferMin;
        return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
      })()
    : null;

  const timeRows: { label: string; value: string }[] = today ? [
    { label: t(lang, "suhoorEnds"), value: suhoorEnd ?? "" },
    { label: t(lang, "fajr"), value: today.fajr },
    { label: t(lang, "sunrise"), value: today.sunrise },
    { label: t(lang, "dhuhr"), value: today.dhuhr },
    { label: t(lang, "asr"), value: today.asr },
    { label: t(lang, "maghribIftar"), value: today.maghrib },
    { label: t(lang, "isha"), value: today.isha },
  ] : [];

  return (
    <>
      <div className="panel vault-card">
        <h2>{t(lang, "prayerTimes")}</h2>
        <p className="muted">{t(lang, "prayerTimesSub")}</p>

        <div className="vault-row">
          <span>
            {t(lang, "location")}
            <span className="muted block">
              {pn.place.city}{pn.place.country ? `, ${pn.place.country}` : ""} · {sourceLabel}
            </span>
          </span>
          <button className="btn-outline-gold" onClick={doDevice}>
            {t(lang, "useDeviceLocation")}
          </button>
        </div>
        <p className="muted">{t(lang, "locationReason")}</p>
        <div className="city-search">
          <input
            value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={t(lang, "citySearchPlaceholder")}
            aria-label={t(lang, "citySearchPlaceholder")}
            onKeyDown={(e) => { if (e.key === "Enter") doSearch(); }}
          />
          <button className="btn-outline-gold" onClick={doSearch}>{t(lang, "searchBtn")}</button>
        </div>
        {results.length > 0 && (
          <div className="language-list">
            {results.map((r, i) => (
              <button key={i} className="language-row" onClick={() => { pn.setPlace(r); setResults([]); }}>
                <span>{r.city}, {r.country}</span>
              </button>
            ))}
          </div>
        )}
        {locError && <p className="prayer-error" role="alert">{locError}</p>}

        <label className="vault-row">
          <span>{t(lang, "timezone")}</span>
          <select
            value={prayer.timezoneOverride ?? ""}
            onChange={(e) => setPrayer({ timezoneOverride: e.target.value || null })}
          >
            <option value="">{t(lang, "timezoneAuto", { tz: pn.timezone })}</option>
            {TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
          </select>
        </label>
        <label className="vault-row">
          <span>{t(lang, "calcMethod")}</span>
          <select
            value={pn.method}
            onChange={(e) => setPrayer({ method: Number(e.target.value) })}
          >
            {CALC_METHODS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="vault-row">
          <span>{t(lang, "asrMadhab")}</span>
          <select
            value={pn.school}
            onChange={(e) => setPrayer({ school: Number(e.target.value) as 0 | 1 })}
          >
            <option value={1}>{t(lang, "madhabHanafi")}</option>
            <option value={0}>{t(lang, "madhabShafi")}</option>
          </select>
        </label>
        <label className="vault-row">
          <span>{t(lang, "suhoorBuffer")}</span>
          <select
            value={prayer.suhoorBufferMin}
            onChange={(e) => setPrayer({ suhoorBufferMin: Number(e.target.value) as 5 | 10 | 15 })}
          >
            {[5, 10, 15].map((n) => (
              <option key={n} value={n}>{t(lang, "minutesShort", { n })}</option>
            ))}
          </select>
        </label>

        {(pn.calculatedOffline || pn.cache?.source === "local-calc") && (
          <p className="muted" role="status">
            <span className="pill-offline">Calculated offline</span>
          </p>
        )}
        {(pn.fetchFailed || pn.diagnostic) && (
          <div className="prayer-error" role="alert">
            <p>
              {pn.cache && pn.stale
                ? t(lang, "prayerStaleCache", {
                    date: fmtDateTime(lang, new Date(pn.cache.fetchedAt)),
                  })
                : pn.diagnostic
                  ? `${pn.diagnostic.code}: ${pn.diagnostic.message}`
                  : t(lang, "prayerConnectError")}
            </p>
            {pn.diagnostic && (
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
                <button
                  type="button"
                  className="btn-outline-gold"
                  onClick={() => pn.refresh(true).catch(() => undefined)}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="btn-outline-gold"
                  onClick={() => {
                    const text = `${pn.diagnostic?.kind} | ${pn.diagnostic?.code} | ${pn.diagnostic?.message}`;
                    navigator.clipboard?.writeText(text).then(() => setCopiedDiag(true)).catch(() => undefined);
                  }}
                >
                  {copiedDiag ? "Copied" : "Copy diagnostic"}
                </button>
              </div>
            )}
          </div>
        )}
        {today ? (
          <>
            <p className="muted">
              {t(lang, "hijriLine", {
                day: fmtNum(lang, today.hijriDay),
                month: today.hijriMonthName,
                year: fmtNum(lang, today.hijriYear),
              })}
              {" · "}
              {today.hijriMonth === 9
                ? t(lang, "ramadanDayLine", { n: today.hijriDay })
                : t(lang, "outsideRamadan")}
            </p>
            <div className="prayer-grid" aria-label={t(lang, "todayTimes")}>
              {timeRows.map((r) => (
                <div key={r.label} className="prayer-cell">
                  <span className="muted">{r.label}</span>
                  <strong>{fmtTime(lang, r.value)}</strong>
                </div>
              ))}
            </div>
            {pn.cache && (
              <p className="muted">
                {t(lang, "timesUpdated", {
                  date: fmtDateTime(lang, new Date(pn.cache.fetchedAt)),
                })}
              </p>
            )}
          </>
        ) : (
          !pn.fetchFailed && <p className="muted">{t(lang, "prayerNoTimes")}</p>
        )}
        <button
          className="btn-outline-gold btn-block" disabled={pn.fetching}
          onClick={() => pn.refresh(true).catch(() => undefined)}
        >
          {pn.fetching ? t(lang, "fetchingTimes") : t(lang, "fetchTimesNow")}
        </button>
      </div>

      <div className="panel vault-card">
        <h2>{t(lang, "notifications")}</h2>
        <p className="muted">{t(lang, "notificationsSub")}</p>
        <p className="muted"><strong>{t(lang, "anchorPickerTitle")}</strong> — {t(lang, "anchorPickerSub")}</p>

        {pn.permission === "unsupported" ? (
          <p className="prayer-error" role="alert">{t(lang, "notifUnsupported")}</p>
        ) : notify.enabled && pn.permission === "granted" ? (
          <p className="muted">✓ {t(lang, "notifOn")}</p>
        ) : (
          <button className="btn-outline-gold btn-block" onClick={() => pn.enableNotifications()}>
            {t(lang, "enableNotifications")}
          </button>
        )}
        {pn.permission === "denied" && (
          <p className="prayer-error" role="alert">{t(lang, "notifDenied")}</p>
        )}

        {ANCHORS.map(({ id, labelKey }) => (
          <label key={id} className="vault-row">
            <span>
              {t(lang, labelKey)}
              {id === "lastThird" && (
                <span className="muted block">{t(lang, "anchorLastThirdSub")}</span>
              )}
            </span>
            <input
              type="checkbox" className="gold-toggle"
              checked={notify.anchors[id]}
              onChange={(e) => setNotify({
                anchors: { ...notify.anchors, [id]: e.target.checked },
                onboarded: true,
              })}
            />
          </label>
        ))}

        <div className="vault-row">
          <span>{t(lang, "soundLabel")}</span>
          <span className="sound-choices">
            {(["signature", "beep", "silent"] as SoundChoice[]).map((s) => (
              <button
                key={s}
                className={`chip${notify.sound === s ? " is-active" : ""}`}
                onClick={() => setNotify({ sound: s })}
              >
                {t(lang, { signature: "soundSignature", beep: "soundBeep", silent: "soundSilent" }[s] as Parameters<typeof t>[1])}
              </button>
            ))}
            <button
              className="btn-outline-gold"
              onClick={() => playAnchorSound(notify.sound === "silent" ? "signature" : notify.sound, "iftar")}
            >
              {t(lang, "previewSound")}
            </button>
          </span>
        </div>
        <p className="muted">{t(lang, "notifWebNote")}</p>

        <h3>{t(lang, "ramadanMap")}</h3>
        <div className="ramadan-map" aria-label={t(lang, "ramadanMap")}>
          {Array.from({ length: 30 }, (_, i) => i + 1).map((day) => {
            const done = pn.progress.mapDays.includes(day);
            const isToday = today?.hijriMonth === 9 && today.hijriDay === day;
            return (
              <span
                key={day}
                className={`ramadan-cell${done ? " is-done" : ""}${isToday ? " is-today" : ""}`}
              >
                {fmtNum(lang, day)}
              </span>
            );
          })}
        </div>
        <p className="muted">
          {t(lang, "nightsLit", { n: pn.progress.mapDays.length })} · {t(lang, "mercyNote")}
        </p>
        <p className="muted">
          {today?.hijriMonth === 9
            ? t(lang, "ramadanDayLine", { n: today.hijriDay })
            : t(lang, "mapHint")}
        </p>
      </div>
    </>
  );
}
