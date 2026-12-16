// Pure-TypeScript offline astronomical prayer-time calculation (Jean Meeus / PrayTimes).
// Zero external dependencies. Used as an automatic offline/API-failure fallback
// so Salah times never fail with a false "connect to the internet" error.
import type { DayTimes, GeoPlace } from "./prayer";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const dsin = (d: number) => Math.sin(d * DEG2RAD);
const dcos = (d: number) => Math.cos(d * DEG2RAD);
const dtan = (d: number) => Math.tan(d * DEG2RAD);
const darcsin = (x: number) => Math.asin(Math.max(-1, Math.min(1, x))) * RAD2DEG;
const darccos = (x: number) => Math.acos(Math.max(-1, Math.min(1, x))) * RAD2DEG;
const darctan2 = (y: number, x: number) => Math.atan2(y, x) * RAD2DEG;
const darccot = (x: number) => Math.atan(1 / x) * RAD2DEG;

function fixAngle(a: number): number {
  const r = a - 360 * Math.floor(a / 360);
  return r < 0 ? r + 360 : r;
}

function fixHour(h: number): number {
  const r = h - 24 * Math.floor(h / 24);
  return r < 0 ? r + 24 : r;
}

interface MethodParams {
  fajrAngle: number;
  ishaAngle?: number;
  ishaMin?: number;
  maghribMin?: number;
}

const METHOD_PARAMS: Record<number, MethodParams> = {
  0: { fajrAngle: 16, ishaAngle: 14 }, // Jafari
  1: { fajrAngle: 18, ishaAngle: 18 }, // Karachi (BD, PK, IN, AF)
  2: { fajrAngle: 15, ishaAngle: 15 }, // ISNA
  3: { fajrAngle: 18, ishaAngle: 17 }, // MWL
  4: { fajrAngle: 18.5, ishaMin: 90 }, // Umm Al-Qura
  5: { fajrAngle: 19.5, ishaAngle: 17.5 }, // Egyptian
  7: { fajrAngle: 17.7, ishaAngle: 14 }, // Tehran
  8: { fajrAngle: 19.5, ishaMin: 90 }, // Gulf
  9: { fajrAngle: 18, ishaAngle: 17.5 }, // Kuwait
  10: { fajrAngle: 18, ishaMin: 90 }, // Qatar
  11: { fajrAngle: 20, ishaAngle: 18 }, // Singapore
  12: { fajrAngle: 12, ishaAngle: 12 }, // France UOIF
  13: { fajrAngle: 18, ishaAngle: 17 }, // Turkey Diyanet
  14: { fajrAngle: 16, ishaAngle: 15 }, // Russia
  15: { fajrAngle: 18, ishaAngle: 18 }, // Moonsighting
  16: { fajrAngle: 18.2, ishaAngle: 18.2 }, // Dubai
  17: { fajrAngle: 20, ishaAngle: 18 }, // JAKIM
  18: { fajrAngle: 18, ishaAngle: 18 }, // Tunisia
  19: { fajrAngle: 18, ishaAngle: 17 }, // Algeria
  20: { fajrAngle: 20, ishaAngle: 18 }, // Kemenag
  21: { fajrAngle: 19, ishaAngle: 17 }, // Morocco
  22: { fajrAngle: 18, ishaMin: 77 }, // Portugal
  23: { fajrAngle: 18, ishaAngle: 18 }, // Jordan
};

const KNOWN_CITY_COORDS: Record<string, { latitude: number; longitude: number }> = {
  rajshahi: { latitude: 24.3745, longitude: 88.6042 },
  dhaka: { latitude: 23.8103, longitude: 90.4125 },
  chattogram: { latitude: 22.3569, longitude: 91.7832 },
  chittagong: { latitude: 22.3569, longitude: 91.7832 },
  sylhet: { latitude: 24.8949, longitude: 91.8687 },
  khulna: { latitude: 22.8456, longitude: 89.5403 },
};

function julianDay(year: number, month: number, day: number): number {
  let y = year;
  let m = month;
  if (m <= 2) { y -= 1; m += 12; }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + b - 1524.5;
}

function sunPosition(jd: number): { decl: number; eqt: number } {
  const d = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * d);
  const q = fixAngle(280.459 + 0.98564736 * d);
  const l = fixAngle(q + 1.915 * dsin(g) + 0.020 * dsin(2 * g));
  const e = 23.439 - 0.00000036 * d;
  const ra = darctan2(dcos(e) * dsin(l), dcos(l)) / 15;
  const eqt = q / 15 - fixHour(ra);
  const decl = darcsin(dsin(e) * dsin(l));
  return { decl, eqt };
}

function sunAngleTime(jd: number, lat: number, angle: number, ccw: boolean): number {
  const { decl, eqt } = sunPosition(jd);
  const noon = fixHour(12 - eqt);
  const num = -dsin(angle) - dsin(decl) * dsin(lat);
  const den = dcos(decl) * dcos(lat);
  const ratio = Math.max(-1, Math.min(1, num / den));
  const t = darccos(ratio) / 15;
  return noon + (ccw ? -t : t);
}

function asrTime(jd: number, lat: number, factor: 1 | 2): number {
  const { decl, eqt } = sunPosition(jd);
  const noon = fixHour(12 - eqt);
  const angle = -darccot(factor + dtan(Math.abs(lat - decl)));
  const num = -dsin(angle) - dsin(decl) * dsin(lat);
  const den = dcos(decl) * dcos(lat);
  const ratio = Math.max(-1, Math.min(1, num / den));
  return noon + darccos(ratio) / 15;
}

export function tzOffsetHours(date: string, timezone: string): number {
  try {
    const [y, m, d] = date.split("-").map(Number);
    const utcNoon = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit",
    }).formatToParts(utcNoon);
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const localMs = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"));
    return (localMs - utcNoon.getTime()) / 3600_000;
  } catch {
    return 0;
  }
}

function formatHour(h: number): string {
  const norm = fixHour(h + 0.5 / 60); // round to nearest minute
  const hrs = Math.floor(norm);
  const mins = Math.floor((norm - hrs) * 60);
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

const HIJRI_MONTHS = [
  "Muharram", "Safar", "Rabi' al-awwal", "Rabi' al-thani",
  "Jumada al-ula", "Jumada al-akhira", "Rajab", "Sha'ban",
  "Ramadan", "Shawwal", "Dhu al-Qi'dah", "Dhu al-Hijjah",
];

function approxHijri(year: number, month: number, day: number) {
  const jd = Math.floor(julianDay(year, month, day) + 0.5);
  const l0 = jd - 1948440 + 10632;
  const n = Math.floor((l0 - 1) / 10631);
  const l1 = l0 - 10631 * n + 354;
  const j = Math.floor((10985 - l1) / 5316) * Math.floor((50 * l1) / 17719) +
    Math.floor(l1 / 5670) * Math.floor((43 * l1) / 15238);
  const l2 = l1 - Math.floor((30 - j) / 15) * Math.floor((17719 * j) / 50) -
    Math.floor(j / 16) * Math.floor((15238 * j) / 43) + 29;
  const hijriMonth = Math.floor((24 * l2) / 709);
  const hijriDay = l2 - Math.floor((709 * hijriMonth) / 24);
  const hijriYear = 30 * n + j - 30;
  return {
    hijriDay,
    hijriMonth,
    hijriYear,
    hijriMonthName: HIJRI_MONTHS[hijriMonth - 1] ?? "",
  };
}

export function resolvePlaceCoords(place: GeoPlace): { latitude: number; longitude: number } | null {
  if (typeof place.latitude === "number" && typeof place.longitude === "number") {
    return { latitude: place.latitude, longitude: place.longitude };
  }
  const hit = KNOWN_CITY_COORDS[place.city.trim().toLowerCase()];
  return hit ?? null;
}

export function computeLocalPrayerDay(
  date: string,
  latitude: number,
  longitude: number,
  timezone: string,
  method = 1,
  school: 0 | 1 = 1,
): DayTimes {
  const [y, m, d] = date.split("-").map(Number);
  const tz = tzOffsetHours(date, timezone);
  const jd = julianDay(y, m, d) - longitude / (15 * 24);
  const mp = METHOD_PARAMS[method] ?? METHOD_PARAMS[3];

  const { eqt } = sunPosition(jd + 0.5);
  const shift = tz - longitude / 15;
  const dhuhrH = fixHour(12 - eqt) + shift;
  const sunriseH = sunAngleTime(jd + 0.25, latitude, 0.833, true) + shift;
  const sunsetH = sunAngleTime(jd + 0.75, latitude, 0.833, false) + shift;
  const fajrH = sunAngleTime(jd + 0.2, latitude, mp.fajrAngle, true) + shift;
  const asrH = asrTime(jd + 0.65, latitude, school === 1 ? 2 : 1) + shift;
  const maghribH = mp.maghribMin ? sunsetH + mp.maghribMin / 60 : sunsetH;
  const ishaH = mp.ishaMin
    ? maghribH + mp.ishaMin / 60
    : sunAngleTime(jd + 0.8, latitude, mp.ishaAngle ?? 18, false) + shift;

  return {
    date,
    fajr: formatHour(fajrH),
    sunrise: formatHour(sunriseH),
    dhuhr: formatHour(dhuhrH),
    asr: formatHour(asrH),
    maghrib: formatHour(maghribH),
    isha: formatHour(ishaH),
    ...approxHijri(y, m, d),
  };
}

export function computeLocalPrayerMonth(
  place: GeoPlace,
  today: string,
  timezone: string,
  method: number,
  school: 0 | 1,
  daysCount = 30,
): DayTimes[] | null {
  const coords = resolvePlaceCoords(place);
  if (!coords) return null;
  const [y, mo, d] = today.split("-").map(Number);
  const out: DayTimes[] = [];
  for (let i = 0; i < daysCount; i++) {
    const dt = new Date(Date.UTC(y, mo - 1, d + i)).toISOString().slice(0, 10);
    out.push(computeLocalPrayerDay(dt, coords.latitude, coords.longitude, timezone, method, school));
  }
  return out;
}
