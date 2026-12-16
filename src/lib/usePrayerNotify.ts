import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "./types";
import type { Settings } from "./store";
import { t, type LangCode } from "./i18n";
import {
  DEFAULT_PLACE, dateInTz, detectTimezone, fetchPrayerTimes, ipPlace,
  loadPrayerCache, suggestedMethod,
  type DayTimes, type GeoPlace, type PrayerCache, type PrayerDiagnostic,
} from "./prayer";
import {
  armScheduler, buildAnchorSchedule, clearScheduler, isDeepCutDay,
  loadProgress, notificationPermission, pickCardOfDay, recordCardCompletion,
  requestNotificationPermission, rolloverDateInTz, showAnchorNotification, streakWithMercy,
  type AnchorEvent, type PermissionState, type ProgressState,
} from "./notify";

export interface PrayerNotifyState {
  timezone: string;
  place: GeoPlace;
  method: number;
  school: 0 | 1;
  cache: PrayerCache | null;
  stale: boolean;
  calculatedOffline: boolean;
  diagnostic: PrayerDiagnostic | null;
  /** True when fetch failed and no fallback was available. */
  fetchFailed: boolean;
  fetching: boolean;
  today: DayTimes | null;
  permission: PermissionState;
  progress: ProgressState;
  streak: number;
  showFirstCardPrompt: boolean;
  refresh: (force?: boolean) => Promise<void>;
  setPlace: (p: GeoPlace) => void;
  enableNotifications: () => Promise<PermissionState>;
  noteCardCompleted: () => void;
  dismissFirstCardPrompt: () => void;
}

export function usePrayerNotify(
  settings: Settings,
  updateSettings: (s: Settings) => void,
  entries: Entry[] | null,
  lang: LangCode,
): PrayerNotifyState {
  const [cache, setCache] = useState<PrayerCache | null>(null);
  const [stale, setStale] = useState(false);
  const [calculatedOffline, setCalculatedOffline] = useState(false);
  const [diagnostic, setDiagnostic] = useState<PrayerDiagnostic | null>(null);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [permission, setPermission] = useState<PermissionState>(() => notificationPermission());
  const [progress, setProgress] = useState<ProgressState>({
    completedDates: [], mapHijriYear: null, mapDays: [],
  });
  const [promptDismissed, setPromptDismissed] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const timezone = settings.prayer.timezoneOverride ?? detectTimezone();
  const place: GeoPlace = settings.prayer.place ?? cache?.place ?? DEFAULT_PLACE;
  const suggested = suggestedMethod(place.countryCode);
  const method = settings.prayer.method ?? suggested.method;
  const school = settings.prayer.school ?? suggested.school;

  const today = useMemo(() => {
    if (!cache) return null;
    const d = dateInTz(new Date(), timezone);
    return cache.days.find((x) => x.date === d) ?? null;
  }, [cache, timezone]);

  const refresh = useCallback(async (force = false) => {
    const s = settingsRef.current;
    const tz = s.prayer.timezoneOverride ?? detectTimezone();
    let p: GeoPlace | null = s.prayer.place;
    if (!p) {
      const cached = await loadPrayerCache();
      p = cached?.place ?? (await ipPlace()) ?? DEFAULT_PLACE;
      if (p.source !== "default") {
        updateSettings({ ...s, prayer: { ...s.prayer, place: p, lastTimezone: tz } });
      }
    }
    const sug = suggestedMethod(p.countryCode);
    setFetching(true);
    try {
      const result = await fetchPrayerTimes(
        p, s.prayer.method ?? sug.method, s.prayer.school ?? sug.school, tz,
        { force },
      );
      if (result.status === "ok") {
        setCache(result.cache);
        setStale(result.stale);
        setCalculatedOffline(Boolean(result.calculatedOffline));
        setDiagnostic(result.diagnostic ?? null);
        setFetchFailed(result.stale);
      } else {
        setCache(result.cache);
        setStale(!!result.cache);
        setCalculatedOffline(false);
        setDiagnostic(result.diagnostic);
        setFetchFailed(true);
      }
    } finally {
      setFetching(false);
    }
  }, [updateSettings]);

  // Boot + timezone-change rebuild + online refetch.
  useEffect(() => {
    loadProgress().then(setProgress).catch(() => undefined);
    loadPrayerCache().then((c) => { if (c) setCache(c); }).catch(() => undefined);
    refresh().catch(() => undefined);
    const onOnline = () => { refresh().catch(() => undefined); };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh().catch(() => undefined);
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Travel: detected timezone changed since last open -> refetch/rebuild.
    if (settings.prayer.lastTimezone && settings.prayer.lastTimezone !== timezone
      && !settings.prayer.timezoneOverride) {
      updateSettings({
        ...settings,
        prayer: { ...settings.prayer, lastTimezone: timezone },
      });
      refresh(true).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timezone]);

  const fire = useCallback((e: AnchorEvent) => {
    const s = settingsRef.current;
    const list = entriesRef.current ?? [];
    const card = pickCardOfDay(list, e.date, e.id, s.bookmarks);
    const titleKey = {
      suhoor: "notifSuhoorTitle", fajr: "notifFajrTitle", iftar: "notifIftarTitle",
      taraweeh: "notifTaraweehTitle", lastThird: "notifLastThirdTitle",
    }[e.id] as Parameters<typeof t>[1];
    const tomorrow = pickCardOfDay(list, e.date, "fajr", s.bookmarks);
    const body = e.id === "taraweeh"
      ? t(lang, "notifTaraweehBody", {
          title: card?.title ?? "", next: tomorrow?.title ?? "",
        })
      : t(lang, {
          suhoor: "notifSuhoorBody", fajr: "notifFajrBody", iftar: "notifIftarBody",
          lastThird: "notifLastThirdBody",
        }[e.id] as Parameters<typeof t>[1], { title: card?.title ?? "" });
    const deep = isDeepCutDay(e.date, e.id) ? ` · ${t(lang, "deepCutLabel")}` : "";
    showAnchorNotification({
      title: t(lang, titleKey) + deep,
      body,
      url: card ? `#/entry/${card.id}` : "#/",
      silent: e.quiet,
      sound: s.notify.sound,
      anchor: e.id,
    }).catch(() => undefined);
  }, [lang]);

  // (Re)arm scheduler whenever prefs/cache/timezone/permission change.
  useEffect(() => {
    if (!settings.notify.enabled || !cache || permission !== "granted") {
      clearScheduler();
      return;
    }
    const events = buildAnchorSchedule(cache.days, settings.notify, timezone, Date.now());
    armScheduler(events, fire);
    return clearScheduler;
  }, [settings.notify, cache, timezone, permission, fire]);

  const setPlace = useCallback((p: GeoPlace) => {
    const s = settingsRef.current;
    const sug = suggestedMethod(p.countryCode);
    updateSettings({
      ...s,
      prayer: {
        ...s.prayer, place: p,
        method: s.prayer.method, school: s.prayer.school,
        lastTimezone: detectTimezone(),
      },
    });
    void sug;
    setTimeout(() => refresh(true).catch(() => undefined), 50);
  }, [refresh, updateSettings]);

  const enableNotifications = useCallback(async (): Promise<PermissionState> => {
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result === "granted") {
      const s = settingsRef.current;
      updateSettings({
        ...s,
        notify: { ...s.notify, enabled: true, onboarded: true },
      });
      refresh().catch(() => undefined);
    }
    return result;
  }, [refresh, updateSettings]);

  const noteCardCompleted = useCallback(() => {
    recordCardCompletion(timezone, today)
      .then(setProgress)
      .catch(() => undefined);
  }, [timezone, today]);

  const streak = useMemo(
    () => streakWithMercy(progress.completedDates, rolloverDateInTz(new Date(), timezone)),
    [progress, timezone],
  );

  const showFirstCardPrompt = !promptDismissed
    && !settings.notify.enabled
    && permission === "default"
    && progress.completedDates.length >= 1;

  return {
    timezone, place, method, school, cache, stale, calculatedOffline, diagnostic, fetchFailed, fetching,
    today, permission, progress, streak, showFirstCardPrompt,
    refresh, setPlace, enableNotifications, noteCardCompleted,
    dismissFirstCardPrompt: () => setPromptDismissed(true),
  };
}
