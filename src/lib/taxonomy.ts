import taxonomyJson from "../data/taxonomy.json";
import entriesJson from "../data/entries.json";
import type { Entry, EntriesFile, Science, Subcategory, Taxonomy, Topic } from "./types";
import { fmtAyahRef, fmtRefNumber, t, type LangCode } from "./i18n";
import type { LocaleContent } from "./locale-content";

export const taxonomy = taxonomyJson as Taxonomy;
export const bundledEntries: Entry[] = (entriesJson as EntriesFile).entries;

export function findScience(id: string): Science | undefined {
  return taxonomy.sciences.find((s) => s.id === id);
}
export function findSubcategory(science: Science, id: string): Subcategory | undefined {
  return science.subcategories.find((s) => s.id === id);
}
export function findTopic(sub: Subcategory, id: string): Topic | undefined {
  return sub.topics.find((t) => t.id === id);
}

export interface PathNames { science?: Science; subcategory?: Subcategory; topic?: Topic }
export function resolvePath([scienceId, subId, topicId]: [string, string, string]): PathNames {
  const science = findScience(scienceId);
  const subcategory = science ? findSubcategory(science, subId) : undefined;
  const topic = subcategory ? findTopic(subcategory, topicId) : undefined;
  return { science, subcategory, topic };
}

export interface Counts { ayahs: number; hadith: number; total: number }
export function countEntries(entries: Entry[], pred: (e: Entry) => boolean): Counts {
  let ayahs = 0, hadith = 0;
  for (const e of entries) if (pred(e)) (e.type === "ayah" ? ayahs++ : hadith++);
  return { ayahs, hadith, total: ayahs + hadith };
}
export const scienceCounts = (entries: Entry[], scienceId: string) =>
  countEntries(entries, (e) => e.topicPath[0] === scienceId);
export const subcategoryCounts = (entries: Entry[], scienceId: string, subId: string) =>
  countEntries(entries, (e) => e.topicPath[0] === scienceId && e.topicPath[1] === subId);
export const topicCounts = (entries: Entry[], scienceId: string, subId: string, topicId: string) =>
  countEntries(entries, (e) => e.topicPath[0] === scienceId && e.topicPath[1] === subId && e.topicPath[2] === topicId);

/** Localised reference, e.g. "Surah Ar-Rahman ৫৫:৭" in Bengali numerals.
 *  Surah/book names are proper names and stay as curated. */
export function entryReference(e: Entry, lang: LangCode = "en"): string {
  if (e.type === "ayah" && e.ayah) {
    const ref = fmtAyahRef(lang, e.ayah.surah, e.ayah.ayahFrom, e.ayah.ayahTo);
    return t(lang, "surahNameRef", { name: e.ayah.surahName, ref });
  }
  if (e.hadith) {
    return e.hadith.references
      .map((r) => `${r.book} ${fmtRefNumber(lang, r.number)}`)
      .join(" · ");
  }
  return e.title;
}

export const STRENGTH_LABEL: Record<Entry["strength"], string> = {
  "direct-mention": "Direct Mention",
  "clear-allusion": "Clear Allusion",
  reflection: "Reflection",
};

export function strengthLabel(lang: LangCode, strength: Entry["strength"]): string {
  return t(
    lang,
    strength === "direct-mention"
      ? "strengthDirect"
      : strength === "clear-allusion"
        ? "strengthClear"
        : "strengthReflection",
  );
}

/** Normalise Arabic/Persian variants (ك->ک, ي/ى->ی, Alef, diacritics, ZWNJ, Eastern digits). */
export function normalizeArabicPersian(s: string): string {
  return s
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/\u0643/g, "\u06A9")
    .replace(/[\u064A\u0649]/g, "\u06CC")
    .replace(/[\u0622\u0623\u0625]/g, "\u0627")
    .replace(/\u200C/g, " ")
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase();
}

/** Search references, keywords, topics, titles, explanations, citations (with optional locale). */
export function searchEntries(
  entries: Entry[],
  query: string,
  locale?: LocaleContent | null,
): Entry[] {
  const q = normalizeArabicPersian(query.trim());
  if (!q) return entries;
  const terms = q.split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    const { science, subcategory, topic } = resolvePath(e.topicPath);
    const locEntry = locale?.entries[e.id];
    const locTopic = topic ? locale?.topics[topic.id] ?? "" : "";
    const haystack = normalizeArabicPersian([
      e.title, e.explanation, e.classicalNote ?? "", entryReference(e),
      locEntry?.title ?? "", locEntry?.explanation ?? "", locEntry?.classicalNote ?? "",
      science?.name ?? "", subcategory?.name ?? "", topic?.name ?? "", locTopic,
      e.ayah ? `${e.ayah.surah}:${e.ayah.ayahFrom} ${e.ayah.surahName}` : "",
      e.hadith ? e.hadith.references.map((r) => `${r.book} ${r.number} ${r.grade}`).join(" ") : "",
      ...e.scienceCitations,
    ].join(" "));
    return terms.every((term) => haystack.includes(term));
  });
}

export function isWeakHadithGrade(grade?: string): boolean {
  if (!grade) return false;
  return /da.?if|weak|ضعیف|ضعيف|دঈফ|ज़ईफ़/i.test(grade);
}

export function formatHadithGradeBadge(
  lang: LangCode,
  grade?: string,
  gradedBy?: string,
): string | undefined {
  if (!grade) return undefined;
  const label = isWeakHadithGrade(grade) ? t(lang, "neuralMapWeakKeptTag") : grade;
  return gradedBy ? `${label} · ${t(lang, "gradedBy", { scholar: gradedBy })}` : label;
}
