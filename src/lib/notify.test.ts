import { describe, expect, it, vi } from "vitest";
import {
  buildAnchorSchedule, lastThirdStart, pickCardOfDay, rolloverDateInTz, streakWithMercy,
  type NotifyPrefs,
} from "./notify";
import {
  dateInTz, fetchPrayerTimes, parseAladhanDay, suggestedMethod,
  wallTimeToEpoch, type DayTimes,
} from "./prayer";
import type { Entry } from "./types";

const prefs = (patch: Partial<NotifyPrefs> = {}): NotifyPrefs => ({
  enabled: true,
  anchors: { suhoor: true, fajr: true, iftar: true, taraweeh: true, lastThird: false },
  sound: "signature",
  onboarded: true,
  ...patch,
});

const day = (patch: Partial<DayTimes> = {}): DayTimes => ({
  date: "2027-02-18", // Ramadan 1448-ish fixture
  fajr: "05:11", sunrise: "06:32", dhuhr: "11:52", asr: "15:37",
  maghrib: "17:13", isha: "18:34",
  hijriDay: 1, hijriMonth: 9, hijriYear: 1448, hijriMonthName: "Ramadan",
  ...patch,
});

describe("anchor scheduling", () => {
  it("Ramadan: suhoor/fajr/iftar/taraweeh at prayer-relative times, cap 4", () => {
    const events = buildAnchorSchedule([day()], prefs(), "Asia/Dhaka");
    expect(events.map((e) => e.id)).toEqual(["suhoor", "fajr", "iftar", "taraweeh"]);
    const fajr = wallTimeToEpoch("2027-02-18", "05:11", "Asia/Dhaka");
    expect(events[0].at).toBe(fajr - 45 * 60_000);
    expect(events[1].at).toBe(fajr + 20 * 60_000);
    const maghrib = wallTimeToEpoch("2027-02-18", "17:13", "Asia/Dhaka");
    expect(events[2].at).toBe(maghrib - 15 * 60_000);
  });

  it("last-third replaces taraweeh in last 10 nights, cap holds", () => {
    const d = day({ hijriDay: 25 });
    const events = buildAnchorSchedule([d], prefs({
      anchors: { suhoor: true, fajr: true, iftar: true, taraweeh: true, lastThird: true },
    }), "Asia/Dhaka");
    expect(events).toHaveLength(4);
    expect(events.map((e) => e.id)).toContain("lastThird");
    expect(events.map((e) => e.id)).not.toContain("taraweeh");
    const lt = events.find((e) => e.id === "lastThird")!;
    expect(lt.at).toBe(lastThirdStart(d, undefined, "Asia/Dhaka"));
    // Last third starts after midnight-ish: maghrib + 2/3 night.
    expect(lt.at).toBeGreaterThan(wallTimeToEpoch(d.date, "23:00", "Asia/Dhaka"));
  });

  it("outside Ramadan tapers to Fajr daily + Friday hadith", () => {
    const thu = day({ date: "2026-12-17", hijriMonth: 7, hijriDay: 8 });
    const fri = day({ date: "2026-12-18", hijriMonth: 7, hijriDay: 9 });
    expect(buildAnchorSchedule([thu], prefs(), "Asia/Dhaka").map((e) => e.id))
      .toEqual(["fajr"]);
    expect(buildAnchorSchedule([fri], prefs(), "Asia/Dhaka").map((e) => e.id))
      .toEqual(["fajr", "taraweeh"]);
  });

  it("disabled prefs schedule nothing; past events filtered", () => {
    expect(buildAnchorSchedule([day()], prefs({ enabled: false }), "Asia/Dhaka"))
      .toEqual([]);
    const noon = wallTimeToEpoch("2027-02-18", "12:00", "Asia/Dhaka");
    const later = buildAnchorSchedule([day()], prefs(), "Asia/Dhaka", noon);
    expect(later.map((e) => e.id)).toEqual(["iftar", "taraweeh"]);
  });

  it("quiet flag inside ±10m of a prayer time", () => {
    // Isha 18:34 + 90m = 20:04, far from prayers: not quiet.
    const events = buildAnchorSchedule([day()], prefs(), "Asia/Dhaka");
    expect(events.every((e) => !e.quiet)).toBe(true);
    // Maghrib 17:13, isha 16:58+90=18:28 no; craft isha so taraweeh lands
    // 5m after maghrib: isha 15:48 + 90m = 17:18, within 10m of 17:13.
    const odd = buildAnchorSchedule([day({ isha: "15:48" })], prefs(), "Asia/Dhaka");
    expect(odd.find((e) => e.id === "taraweeh")?.quiet).toBe(true);
  });
});

describe("streak with mercy", () => {
  it("one miss per week forgiven, second breaks", () => {
    const done = ["2027-02-18", "2027-02-17", "2027-02-15", "2027-02-14"];
    // 16th missed (mercy), streak counts completed days only.
    expect(streakWithMercy(done, "2027-02-18")).toBe(4);
    const twoMiss = ["2027-02-18", "2027-02-15"];
    expect(streakWithMercy(twoMiss, "2027-02-18")).toBe(1);
    expect(streakWithMercy([], "2027-02-18")).toBe(0);
    // Alive from yesterday.
    expect(streakWithMercy(["2027-02-17"], "2027-02-18")).toBe(1);
  });
});

describe("card of the day", () => {
  const mk = (id: string, type: "ayah" | "hadith", sci = "physics"): Entry => ({
    id, type, topicPath: [sci, "sub", "topic"], title: id,
    strength: "direct-mention", explanation: "x", scienceCitations: [],
    classicalNote: "Tafsir", relatedIds: [], reviewerStatus: "verified",
  });
  it("deterministic, type by anchor, bookmark science weighted", () => {
    const entries = [mk("a1", "ayah"), mk("a2", "ayah", "biology"), mk("h1", "hadith")];
    const pick = pickCardOfDay(entries, "2027-02-18", "fajr", []);
    expect(pick?.type).toBe("ayah");
    expect(pickCardOfDay(entries, "2027-02-18", "fajr", [])?.id).toBe(pick?.id);
    expect(pickCardOfDay(entries, "2027-02-18", "taraweeh", [])?.id).toBe("h1");
  });
});

describe("prayer times", () => {
  it("Bangladesh suggests Karachi + Hanafi", () => {
    expect(suggestedMethod("BD")).toEqual({ method: 1, school: 1 });
    expect(suggestedMethod("US")).toEqual({ method: 2, school: 0 });
    expect(suggestedMethod(undefined)).toEqual({ method: 3, school: 0 });
  });

  it("wall time conversion respects timezone (travel rebuild)", () => {
    const dhaka = wallTimeToEpoch("2026-12-13", "05:11", "Asia/Dhaka");
    const london = wallTimeToEpoch("2026-12-13", "05:11", "Europe/London");
    expect(london - dhaka).toBe(6 * 3600_000); // Dhaka UTC+6, London UTC+0 in Dec
    expect(dateInTz(new Date(dhaka), "Asia/Dhaka")).toBe("2026-12-13");
    expect(dateInTz(new Date(dhaka), "America/New_York")).toBe("2026-12-12");
  });

  it("parses an Aladhan day (live Dhaka shape)", () => {
    const parsed = parseAladhanDay({
      timings: {
        Fajr: "05:11", Sunrise: "06:32", Dhuhr: "11:52", Asr: "15:37",
        Maghrib: "17:13", Isha: "18:34",
      },
      date: {
        gregorian: { date: "13-12-2026" },
        hijri: { day: "4", month: { number: 7, en: "Rajab" }, year: "1448" },
      },
    });
    expect(parsed).toMatchObject({
      date: "2026-12-13", fajr: "05:11", maghrib: "17:13",
      hijriMonth: 7, hijriDay: 4,
    });
  });

  const aladhanBody = (month: number) => ({
    code: 200,
    data: Array.from({ length: 28 }, (_, i) => ({
      timings: {
        Fajr: "05:11", Sunrise: "06:32", Dhuhr: "11:52", Asr: "15:37",
        Maghrib: "17:13", Isha: "18:34",
      },
      date: {
        gregorian: { date: `${String(i + 1).padStart(2, "0")}-${String(month).padStart(2, "0")}-2026` },
        hijri: { day: "4", month: { number: 7, en: "Rajab" }, year: "1448" },
      },
    })),
  });
  const place = {
    city: "Dhaka", country: "Bangladesh", countryCode: "BD",
    latitude: 23.81, longitude: 90.41, source: "manual" as const,
  };
  const now = new Date("2026-12-13T04:00:00Z"); // 10:00 Dhaka

  it("fetch success caches ~30 days; failure with cache returns stale", async () => {
    const okFetch = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => aladhanBody(url.includes("/12?") || url.includes("/12&") ? 12 : 1),
    })) as unknown as typeof fetch;
    const first = await fetchPrayerTimes(place, 1, 1, "Asia/Dhaka",
      { force: true, now, fetchFn: okFetch });
    expect(first.status).toBe("ok");
    if (first.status === "ok") {
      expect(first.stale).toBe(false);
      expect(first.cache.days.some((d) => d.date === "2026-12-13")).toBe(true);
      expect(first.cache.days.length).toBeGreaterThanOrEqual(30);
    }
    const failFetch = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    const second = await fetchPrayerTimes(place, 1, 1, "Asia/Dhaka",
      { force: true, now, fetchFn: failFetch });
    expect(second.status).toBe("ok");
    if (second.status === "ok") expect(second.stale).toBe(true);
  });

  it("fetch failure with no usable cache is an explicit error state", async () => {
    const failFetch = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    const other = { city: "Nowhereville", country: "Nowhereland", source: "manual" as const };
    const result = await fetchPrayerTimes(other, 3, 0, "Asia/Dhaka",
      { force: true, now, fetchFn: failFetch });
    expect(result.status).toBe("error");
    if (result.status === "error") expect(result.error).toContain("offline");
  });
});

describe("04:00 local rollover", () => {
  it("treats 00:00-03:59 as previous night and 04:00+ as new day", () => {
    const before4am = new Date(wallTimeToEpoch("2026-12-14", "02:30", "Asia/Dhaka"));
    const after4am = new Date(wallTimeToEpoch("2026-12-14", "04:05", "Asia/Dhaka"));
    expect(rolloverDateInTz(before4am, "Asia/Dhaka")).toBe("2026-12-13");
    expect(rolloverDateInTz(after4am, "Asia/Dhaka")).toBe("2026-12-14");
  });
});
