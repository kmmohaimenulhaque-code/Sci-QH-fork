// Prayer times via the free Aladhan API (no key required), cached 30 days
// in IndexedDB. Times are wall-clock in the location's timezone; anchors
// convert them to epoch instants with Intl, so travel/timezone changes
// rebuild the schedule correctly. Fetch failure is NEVER silent: callers
// get an explicit error state to localise ("connect to the internet"),
// plus stale-cache metadata when cached times are shown instead.
import { kvGet, kvPut } from "./store";
import { computeLocalPrayerMonth } from "./prayer-calc";

export interface GeoPlace {
  city: string;
  country: string; // ISO-ish country name/code as known
  countryCode?: string;
  latitude?: number;
  longitude?: number;
  source: "manual" | "device" | "ip" | "cached" | "default";
}

export interface DayTimes {
  /** Gregorian date in the location timezone, YYYY-MM-DD. */
  date: string;
  fajr: string; sunrise: string; dhuhr: string; asr: string;
  maghrib: string; isha: string; // "HH:MM" wall clock
  hijriDay: number;
  hijriMonth: number; // 1-12, 9 = Ramadan
  hijriYear: number;
  hijriMonthName: string;
}

export type PrayerErrorKind = "offline" | "timeout" | "http" | "parse" | "empty" | "network";

export interface PrayerDiagnostic {
  kind: PrayerErrorKind;
  code: string;
  message: string;
}

export interface PrayerCache {
  place: GeoPlace;
  method: number;
  school: 0 | 1; // 0 Shafi'i Asr, 1 Hanafi Asr
  timezone: string;
  fetchedAt: string; // ISO instant of the successful fetch
  days: DayTimes[];
  source?: "api" | "local-calc";
}

export type PrayerFetchResult =
  | {
      status: "ok";
      cache: PrayerCache;
      stale: boolean;
      calculatedOffline?: boolean;
      diagnostic?: PrayerDiagnostic;
    }
  | {
      status: "error";
      cache: PrayerCache | null;
      error: string;
      diagnostic: PrayerDiagnostic;
    };

export const CALC_METHODS: { id: number; name: string }[] = [
  { id: 1, name: "Karachi" },
  { id: 3, name: "Muslim World League" },
  { id: 2, name: "ISNA (North America)" },
  { id: 4, name: "Umm Al-Qura (Makkah)" },
  { id: 5, name: "Egyptian Authority" },
  { id: 7, name: "Tehran" },
  { id: 0, name: "Jafari (Qum)" },
  { id: 8, name: "Gulf" },
  { id: 9, name: "Kuwait" },
  { id: 10, name: "Qatar" },
  { id: 11, name: "Singapore" },
  { id: 12, name: "France (UOIF)" },
  { id: 13, name: "Turkey (Diyanet)" },
  { id: 14, name: "Russia" },
  { id: 15, name: "Moonsighting Committee" },
  { id: 16, name: "Dubai" },
  { id: 17, name: "Malaysia (JAKIM)" },
  { id: 18, name: "Tunisia" },
  { id: 19, name: "Algeria" },
  { id: 20, name: "Indonesia (Kemenag)" },
  { id: 21, name: "Morocco" },
  { id: 22, name: "Portugal" },
  { id: 23, name: "Jordan" },
];

/** Country -> suggested calculation method + Asr school. */
export function suggestedMethod(countryCode?: string): { method: number; school: 0 | 1 } {
  const cc = (countryCode ?? "").toUpperCase();
  if (["BD", "PK", "IN", "AF"].includes(cc)) return { method: 1, school: 1 }; // Karachi + Hanafi
  if (["US", "CA"].includes(cc)) return { method: 2, school: 0 };
  if (["SA"].includes(cc)) return { method: 4, school: 0 };
  if (["EG", "SD", "LY"].includes(cc)) return { method: 5, school: 0 };
  if (["IR"].includes(cc)) return { method: 7, school: 0 };
  if (["AE", "OM", "BH"].includes(cc)) return { method: 8, school: 0 };
  if (["KW"].includes(cc)) return { method: 9, school: 0 };
  if (["QA"].includes(cc)) return { method: 10, school: 0 };
  if (["SG"].includes(cc)) return { method: 11, school: 0 };
  if (["FR"].includes(cc)) return { method: 12, school: 0 };
  if (["TR"].includes(cc)) return { method: 13, school: 1 };
  if (["RU"].includes(cc)) return { method: 14, school: 1 };
  if (["MY"].includes(cc)) return { method: 17, school: 0 };
  if (["TN"].includes(cc)) return { method: 18, school: 0 };
  if (["DZ"].includes(cc)) return { method: 19, school: 0 };
  if (["ID"].includes(cc)) return { method: 20, school: 0 };
  if (["MA"].includes(cc)) return { method: 21, school: 0 };
  if (["PT"].includes(cc)) return { method: 22, school: 0 };
  if (["JO"].includes(cc)) return { method: 23, school: 0 };
  return { method: 3, school: 0 }; // MWL default
}

/** Device timezone via Intl — no permission needed. */
export function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** YYYY-MM-DD for an instant as seen in `tz`. */
export function dateInTz(instant: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Epoch ms for a wall-clock "YYYY-MM-DD" + "HH:MM" in timezone `tz`. */
export function wallTimeToEpoch(date: string, hhmm: string, tz: string): number {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  // Start from the naive UTC guess, then correct by the tz offset at that
  // instant (two passes settle DST edges).
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const seen = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(guess));
    const g = (t: string) => Number(seen.find((p) => p.type === t)?.value ?? 0);
    const seenUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
    guess += Date.UTC(y, mo - 1, d, h, mi) - seenUtc;
  }
  return guess;
}

export function addDays(date: string, n: number): string {
  const [y, mo, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

const cleanTime = (s: unknown): string => {
  const m = typeof s === "string" ? s.match(/(\d{1,2}):(\d{2})/) : null;
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "00:00";
};

interface AladhanDay {
  timings: Record<string, string>;
  date: {
    gregorian: { date: string }; // DD-MM-YYYY
    hijri: { day: string; month: { number: number; en: string }; year: string };
  };
}

export function parseAladhanDay(raw: AladhanDay): DayTimes {
  const [dd, mm, yyyy] = raw.date.gregorian.date.split("-");
  return {
    date: `${yyyy}-${mm}-${dd}`,
    fajr: cleanTime(raw.timings.Fajr),
    sunrise: cleanTime(raw.timings.Sunrise),
    dhuhr: cleanTime(raw.timings.Dhuhr),
    asr: cleanTime(raw.timings.Asr),
    maghrib: cleanTime(raw.timings.Maghrib),
    isha: cleanTime(raw.timings.Isha),
    hijriDay: Number(raw.date.hijri.day),
    hijriMonth: raw.date.hijri.month.number,
    hijriYear: Number(raw.date.hijri.year),
    hijriMonthName: raw.date.hijri.month.en,
  };
}

const CACHE_KEY = "prayerCache";

export async function loadPrayerCache(): Promise<PrayerCache | null> {
  return (await kvGet<PrayerCache>(CACHE_KEY)) ?? null;
}

class PrayerRequestError extends Error {
  readonly kind: PrayerErrorKind;
  readonly code: string;
  constructor(kind: PrayerErrorKind, code: string, message: string) {
    super(message);
    this.kind = kind;
    this.code = code;
  }
}

export function classifyPrayerError(err: unknown): PrayerDiagnostic {
  if (err instanceof PrayerRequestError) {
    return { kind: err.kind, code: err.code, message: err.message };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { kind: "offline", code: "DEVICE_OFFLINE", message: "Device reports offline." };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (err instanceof Error && err.name === "AbortError") {
    return { kind: "timeout", code: "ALADHAN_TIMEOUT", message: "Prayer API timed out after 10s." };
  }
  return {
    kind: "network",
    code: "ALADHAN_NETWORK_ERROR",
    message: msg ? `Prayer API unreachable (${msg}).` : "Prayer API unreachable (DNS/TLS/CORS).",
  };
}

async function fetchMonth(
  place: GeoPlace, method: number, school: 0 | 1, year: number, month: number,
  fetchFn: typeof fetch,
): Promise<DayTimes[]> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new PrayerRequestError("offline", "DEVICE_OFFLINE", "Device reports offline.");
  }
  const base = "https://api.aladhan.com/v1";
  const q = `method=${method}&school=${school}`;
  const url = place.latitude != null && place.longitude != null
    ? `${base}/calendar/${year}/${month}?latitude=${place.latitude}&longitude=${place.longitude}&${q}`
    : `${base}/calendarByCity/${year}/${month}?city=${encodeURIComponent(place.city)}&country=${encodeURIComponent(place.country)}&${q}`;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 10_000) : null;
  let res: Response;
  try {
    res = await fetchFn(url, {
      headers: { accept: "application/json" },
      signal: ctrl ? ctrl.signal : undefined,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new PrayerRequestError("timeout", "ALADHAN_TIMEOUT", "Prayer API timed out after 10s.");
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new PrayerRequestError("network", "ALADHAN_NETWORK_ERROR", `Prayer API unreachable (${msg}).`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) {
    throw new PrayerRequestError("http", `ALADHAN_HTTP_${res.status}`, `Aladhan API returned HTTP ${res.status}.`);
  }
  let body: { code?: number; data?: AladhanDay[] };
  try {
    body = (await res.json()) as { code?: number; data?: AladhanDay[] };
  } catch {
    throw new PrayerRequestError("parse", "ALADHAN_PARSE_ERROR", "Aladhan API returned invalid JSON.");
  }
  if (body.code !== 200 || !Array.isArray(body.data) || body.data.length === 0) {
    throw new PrayerRequestError("empty", "ALADHAN_EMPTY_DATA", "Aladhan API returned no prayer times.");
  }
  return body.data.map(parseAladhanDay);
}

/**
 * Fetch ~30 days (this month + next) when online; on failure return the
 * cached copy flagged stale, or fall back to pure-TS local astronomical
 * calculation (labelled "Calculated offline") when coordinates are known.
 */
export async function fetchPrayerTimes(
  place: GeoPlace,
  method: number,
  school: 0 | 1,
  timezone: string,
  opts: { force?: boolean; now?: Date; fetchFn?: typeof fetch } = {},
): Promise<PrayerFetchResult> {
  const now = opts.now ?? new Date();
  const fetchFn = opts.fetchFn ?? fetch;
  const cached = await loadPrayerCache();
  const today = dateInTz(now, timezone);
  const cacheUsable = cached
    && cached.method === method && cached.school === school
    && cached.place.city === place.city && cached.place.country === place.country
    && cached.days.some((d) => d.date === today);
  if (cacheUsable && !opts.force
    && cached.source !== "local-calc"
    && dateInTz(new Date(cached.fetchedAt), timezone) === today) {
    return { status: "ok", cache: cached, stale: false };
  }
  try {
    const [y, mo] = today.split("-").map(Number);
    const next = mo === 12 ? { y: y + 1, mo: 1 } : { y, mo: mo + 1 };
    const [a, b] = await Promise.all([
      fetchMonth(place, method, school, y, mo, fetchFn),
      fetchMonth(place, method, school, next.y, next.mo, fetchFn),
    ]);
    const days = [...a, ...b]
      .filter((d, i, arr) => arr.findIndex((x) => x.date === d.date) === i)
      .sort((x, z) => x.date.localeCompare(z.date));
    if (!days.some((d) => d.date === today)) {
      throw new PrayerRequestError("empty", "ALADHAN_NO_TODAY", "Aladhan response omitted today.");
    }
    const cache: PrayerCache = {
      place, method, school, timezone,
      fetchedAt: now.toISOString(), days, source: "api",
    };
    await kvPut(CACHE_KEY, cache);
    return { status: "ok", cache, stale: false };
  } catch (err) {
    const diagnostic = classifyPrayerError(err);
    if (cacheUsable && cached) {
      return {
        status: "ok",
        cache: cached,
        stale: cached.source !== "local-calc",
        calculatedOffline: cached.source === "local-calc",
        diagnostic,
      };
    }
    const localDays = computeLocalPrayerMonth(place, today, timezone, method, school, 30);
    if (localDays && localDays.length > 0) {
      const localCache: PrayerCache = {
        place, method, school, timezone,
        fetchedAt: now.toISOString(), days: localDays, source: "local-calc",
      };
      return {
        status: "ok",
        cache: localCache,
        stale: false,
        calculatedOffline: true,
        diagnostic,
      };
    }
    return { status: "error", cache: cached, error: diagnostic.message, diagnostic };
  }
}

/** City search via Open-Meteo geocoding (free, no key). */
export async function searchCities(query: string, fetchFn: typeof fetch = fetch): Promise<GeoPlace[]> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Geocoding HTTP ${res.status}`);
  const body = (await res.json()) as {
    results?: { name: string; country?: string; country_code?: string; latitude: number; longitude: number }[];
  };
  return (body.results ?? []).map((r) => ({
    city: r.name,
    country: r.country ?? r.country_code ?? "",
    countryCode: r.country_code,
    latitude: r.latitude,
    longitude: r.longitude,
    source: "manual" as const,
  }));
}

/** IP-city fallback (online only, no key). Best-effort. */
export async function ipPlace(fetchFn: typeof fetch = fetch): Promise<GeoPlace | null> {
  try {
    const res = await fetchFn("https://ipwho.is/");
    if (!res.ok) return null;
    const b = (await res.json()) as {
      success?: boolean; city?: string; country?: string; country_code?: string;
      latitude?: number; longitude?: number;
    };
    if (!b.success || !b.city) return null;
    return {
      city: b.city, country: b.country ?? "", countryCode: b.country_code,
      latitude: b.latitude, longitude: b.longitude, source: "ip",
    };
  } catch {
    return null;
  }
}

/** Device geolocation. Rejects with a readable reason; caller localises. */
export function devicePlace(): Promise<GeoPlace> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("geolocation-unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        city: "", country: "",
        latitude: pos.coords.latitude, longitude: pos.coords.longitude,
        source: "device",
      }),
      (err) => reject(new Error(err.code === 1 ? "geolocation-denied" : "geolocation-failed")),
      { timeout: 10000, maximumAge: 3600_000 },
    );
  });
}

export const DEFAULT_PLACE: GeoPlace = {
  city: "Dhaka", country: "Bangladesh", countryCode: "BD",
  latitude: 23.8103, longitude: 90.4125, source: "default",
};
