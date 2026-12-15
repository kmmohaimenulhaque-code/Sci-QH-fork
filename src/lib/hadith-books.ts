// Sihah Sittah 6-book taxonomy, 32 canonical topics, Arabic diacritic-insensitive
// search & honest ranking, narrator aliases, multi-grader parsing, parallels,
// Unicode-isolated citations, and offline pack LRU cache (sciqh-packs-v1).

import type { HadithGrade } from "./case-board";
import type { PersistedFilterState } from "./persistence";

export type HadithBookId = "bukhari" | "muslim" | "abudawud" | "tirmidhi" | "nasai" | "ibnmajah";

export interface HadithBookMeta {
  id: HadithBookId;
  title: string;
  arabicTitle: string;
  author: string;
  count: number;
  consensusSahih: boolean;
  packFile: string;
}

export const HADITH_BOOKS: HadithBookMeta[] = [
  { id: "bukhari", title: "Sahih al-Bukhari", arabicTitle: "صحيح البخاري", author: "Imam al-Bukhari", count: 7257, consensusSahih: true, packFile: "/packs/complete/bukhari.json" },
  { id: "muslim", title: "Sahih Muslim", arabicTitle: "صحيح مسلم", author: "Imam Muslim", count: 7120, consensusSahih: true, packFile: "/packs/complete/muslim.json" },
  { id: "abudawud", title: "Sunan Abi Dawud", arabicTitle: "سنن أبي داود", author: "Imam Abu Dawud", count: 5266, consensusSahih: false, packFile: "/packs/complete/abudawud.json" },
  { id: "tirmidhi", title: "Jami' at-Tirmidhi", arabicTitle: "جامع الترمذي", author: "Imam at-Tirmidhi", count: 3906, consensusSahih: false, packFile: "/packs/complete/tirmidhi.json" },
  { id: "nasai", title: "Sunan an-Nasa'i", arabicTitle: "سنن النسائي", author: "Imam an-Nasa'i", count: 5546, consensusSahih: false, packFile: "/packs/complete/nasai.json" },
  { id: "ibnmajah", title: "Sunan Ibn Majah", arabicTitle: "سنن ابن ماجه", author: "Imam Ibn Majah", count: 4331, consensusSahih: false, packFile: "/packs/complete/ibnmajah.json" },
];

export interface CanonicalTopic {
  id: string;
  label: string;
  arabicLabel: string;
  isThematicLens: boolean;
  keywords: string[];
}

export const CANONICAL_TOPICS_32: CanonicalTopic[] = [
  { id: "faith-iman", label: "Faith & Iman", arabicLabel: "الإيمان", isThematicLens: false, keywords: ["faith", "iman", "belief", "intentions", "shahada"] },
  { id: "knowledge", label: "Knowledge & Learning", arabicLabel: "العلم", isThematicLens: false, keywords: ["knowledge", "scholar", "learn", "wisdom", "ilm"] },
  { id: "purification", label: "Purification (Wudu)", arabicLabel: "الطهارة", isThematicLens: false, keywords: ["ablution", "wudu", "purification", "ghusl", "water"] },
  { id: "prayer", label: "Prayer (Salah)", arabicLabel: "الصلاة", isThematicLens: false, keywords: ["prayer", "salah", "mosque", "prostration", "adhan"] },
  { id: "charity-zakat", label: "Charity & Zakat", arabicLabel: "الزكاة والصدقة", isThematicLens: false, keywords: ["zakat", "charity", "sadaqah", "poor", "wealth"] },
  { id: "fasting-ramadan", label: "Fasting & Ramadan", arabicLabel: "الصيام ورمضان", isThematicLens: false, keywords: ["fast", "fasting", "ramadan", "suhoor", "iftar", "sawm"] },
  { id: "hajj", label: "Hajj & Pilgrimage", arabicLabel: "الحج والعمرة", isThematicLens: false, keywords: ["hajj", "umrah", "kaaba", "pilgrimage", "arafat"] },
  { id: "quran-virtues", label: "Virtues of the Quran", arabicLabel: "فضائل القرآن", isThematicLens: false, keywords: ["quran", "recite", "surah", "verse", "revelation"] },
  { id: "dhikr-dua", label: "Dhikr & Supplication", arabicLabel: "الذكر والدعاء", isThematicLens: false, keywords: ["supplication", "dua", "remembrance", "dhikr", "istighfar"] },
  { id: "patience-trials", label: "Patience & Trials", arabicLabel: "الصبر والابتلاء", isThematicLens: false, keywords: ["patience", "sabr", "trial", "affliction", "reward"] },
  { id: "mercy-compassion", label: "Mercy & Kindness", arabicLabel: "الرحمة والرفق", isThematicLens: false, keywords: ["mercy", "kindness", "compassion", "forgive", "gentle"] },
  { id: "parents-family", label: "Parents & Family", arabicLabel: "البر والأسرة", isThematicLens: false, keywords: ["mother", "father", "parents", "children", "marriage", "family"] },
  { id: "character-adab", label: "Character & Etiquette", arabicLabel: "الأدب والأخلاق", isThematicLens: false, keywords: ["manners", "character", "adab", "modesty", "truthful"] },
  { id: "justice-trust", label: "Justice & Trust", arabicLabel: "العدل والأمانة", isThematicLens: false, keywords: ["justice", "trust", "honest", "oppression", "witness"] },
  { id: "trade-livelihood", label: "Trade & Livelihood", arabicLabel: "البيوع والرزق", isThematicLens: false, keywords: ["trade", "buy", "sell", "debt", "lawful"] },
  { id: "food-drink", label: "Food & Drink", arabicLabel: "الأطعمة والأشربة", isThematicLens: false, keywords: ["food", "eat", "drink", "honey", "dates"] },
  { id: "travel", label: "Travel & Journey", arabicLabel: "السفر", isThematicLens: false, keywords: ["travel", "journey", "mount", "mosque"] },
  { id: "repentance", label: "Repentance (Tawbah)", arabicLabel: "التوبة", isThematicLens: false, keywords: ["repent", "tawbah", "forgive", "sin"] },
  { id: "brotherhood", label: "Brotherhood & Neighbors", arabicLabel: "الأخوة والجوار", isThematicLens: false, keywords: ["neighbor", "brother", "muslim", "greet", "salam"] },
  { id: "funeral-hereafter", label: "Hereafter & Death", arabicLabel: "الجنائز والآخرة", isThematicLens: false, keywords: ["funeral", "grave", "paradise", "resurrection"] },
  { id: "dreams", label: "True Dreams", arabicLabel: "الرؤيا", isThematicLens: false, keywords: ["dream", "vision", "sleep"] },
  { id: "medicine-healing", label: "Medicine & Healing", arabicLabel: "الطب والشفاء", isThematicLens: true, keywords: ["medicine", "cure", "heal", "fever", "black seed", "cupping"] },
  { id: "astronomy-cosmos", label: "Cosmos & Heavens", arabicLabel: "الكون والنجوم", isThematicLens: true, keywords: ["sun", "moon", "star", "eclipse", "heaven", "sky"] },
  { id: "earth-mountains", label: "Earth & Mountains", arabicLabel: "الأرض والجبال", isThematicLens: true, keywords: ["earth", "mountain", "earthquake", "uhud", "rock"] },
  { id: "water-rain", label: "Water & Rain", arabicLabel: "الماء والمطر", isThematicLens: true, keywords: ["rain", "cloud", "wind", "river", "sea", "well"] },
  { id: "animals-ecology", label: "Animals & Ecology", arabicLabel: "الحيوان والبيئة", isThematicLens: true, keywords: ["animal", "bird", "tree", "plant", "agriculture", "camel"] },
  { id: "creation-embryo", label: "Creation & Human Life", arabicLabel: "الخلق والإنسان", isThematicLens: true, keywords: ["creation", "womb", "clay", "adam", "soul"] },
  { id: "time-signs", label: "Time & Signs", arabicLabel: "الزمن والآيات", isThematicLens: true, keywords: ["hour", "time", "night", "day", "dawn"] },
  { id: "light-sight", label: "Light & Vision", arabicLabel: "النور والبصر", isThematicLens: true, keywords: ["light", "nur", "darkness", "eye", "sight"] },
  { id: "charity-waqf", label: "Endowment & Community", arabicLabel: "الوقف والمجتمع", isThematicLens: false, keywords: ["waqf", "endowment", "mosque", "community"] },
  { id: "leadership", label: "Leadership & Counsel", arabicLabel: "الإمارة والشورى", isThematicLens: false, keywords: ["ruler", "leader", "shura", "counsel", "shepherd"] },
  { id: "gratitude", label: "Gratitude (Shukr)", arabicLabel: "الشكر", isThematicLens: false, keywords: ["grateful", "gratitude", "thank", "blessing"] },
];

export interface ParsedHadithItem {
  id: string;
  canonicalKey: string;
  bookId: HadithBookId;
  kitabNumber: number | null;
  hadithNumber: string;
  kitabSlug: string;
  arabic: string;
  english: string;
  narrator: string | null;
  grade: HadithGrade;
  gradedBy: string | null;
  allGrades: Array<{ scholar: string; grade: string }>;
  sunnahUrl: string;
  scienceId: string | null;
  topicId: string | null;
}

export interface RawCompleteHadithRow {
  i: string;
  en: string;
  ar: string;
  r?: Array<[string, number | null, number | string | null, Array<[string, string]>, string?]>;
  s?: string;
  tp?: string;
}

export function normalizeArabicForSearch(input: string): string {
  return input
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "") // strip tashkeel & quranic marks
    .replace(/\u0640/g, "") // strip tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractPrimaryNarrator(enText: string): string | null {
  const m = enText.match(/^(?:Narrated|It was narrated from|It was narrated on the authority of)\s+([^:]{2,48}):/i);
  if (m) return m[1].replace(/['`]/g, "").trim();
  const m2 = enText.match(/^([^:]{2,40})\s+narrated(?:\s+that)?:/i);
  if (m2) return m2[1].replace(/['`]/g, "").trim();
  return null;
}

export function normalizeGradeLabel(raw: string): HadithGrade {
  const s = raw.toLowerCase();
  if (s.includes("sahih")) return "Sahih";
  if (s.includes("hasan")) return "Hasan";
  if (s.includes("da'if") || s.includes("daif") || s.includes("weak") || s.includes("mawdu")) return "Da'if";
  return "Ungraded";
}

export function parseCompleteHadithRow(bookId: HadithBookId, row: RawCompleteHadithRow, indexFallback: number): ParsedHadithItem {
  const ref = row.r?.[0];
  const kitabNum = typeof ref?.[1] === "number" ? ref[1] : null;
  const numRaw = ref?.[2] !== null && ref?.[2] !== undefined ? String(ref[2]) : `row-${indexFallback + 1}`;
  const rawGrades = Array.isArray(ref?.[3]) ? ref![3] : [];
  const allGrades = rawGrades.map(([scholar, grade]) => ({ scholar, grade }));

  let grade: HadithGrade = "Ungraded";
  let gradedBy: string | null = null;
  if (bookId === "bukhari" || bookId === "muslim") {
    grade = "Sahih";
    gradedBy = "Consensus";
  } else if (allGrades.length > 0) {
    grade = normalizeGradeLabel(allGrades[0].grade);
    gradedBy = allGrades[0].scholar;
  }

  const kitabSlug = kitabNum !== null ? `kitab-${kitabNum}` : "kitab-general";
  return {
    id: row.i,
    canonicalKey: `hadith:${bookId}:${numRaw}`,
    bookId,
    kitabNumber: kitabNum,
    hadithNumber: numRaw,
    kitabSlug,
    arabic: row.ar || "",
    english: row.en || "",
    narrator: extractPrimaryNarrator(row.en || ""),
    grade,
    gradedBy,
    allGrades,
    sunnahUrl: ref?.[4] || `https://sunnah.com/${bookId}:${numRaw}`,
    scienceId: row.s && row.s !== "none" ? row.s : null,
    topicId: row.tp || null,
  };
}

export function parseInstantRef(query: string):
  | { kind: "ayah"; surah: number; ayah: number }
  | { kind: "hadith"; bookId: HadithBookId; number: string }
  | null {
  const q = query.trim().toLowerCase();
  const ayahMatch = q.match(/^(\d{1,3}):(\d{1,3})$/);
  if (ayahMatch) {
    const surah = Number(ayahMatch[1]);
    const ayah = Number(ayahMatch[2]);
    if (surah >= 1 && surah <= 114 && ayah >= 1 && ayah <= 286) {
      return { kind: "ayah", surah, ayah };
    }
  }
  const bookAliases: Record<string, HadithBookId> = {
    bukhari: "bukhari",
    muslim: "muslim",
    abudawud: "abudawud",
    "abu dawud": "abudawud",
    tirmidhi: "tirmidhi",
    nasai: "nasai",
    "ibn majah": "ibnmajah",
    ibnmajah: "ibnmajah",
  };
  for (const [alias, id] of Object.entries(bookAliases)) {
    const m = q.match(new RegExp(`^${alias}\\s+#?([0-9]+[a-z]?)$`, "i"));
    if (m) return { kind: "hadith", bookId: id, number: m[1] };
  }
  return null;
}

export function filterAndRankHadiths(
  items: ParsedHadithItem[],
  filters: PersistedFilterState,
  pinnedKeys: Set<string>,
): ParsedHadithItem[] {
  const qRaw = filters.query.trim();
  const qNormAr = qRaw ? normalizeArabicForSearch(qRaw) : "";
  const qLower = qRaw.toLowerCase();
  const instant = qRaw ? parseInstantRef(qRaw) : null;

  const gradeRank: Record<HadithGrade, number> = {
    Sahih: 4,
    Hasan: 3,
    Ungraded: 2,
    Unverified: 1,
    "Da'if": 0,
  };

  const matchedTopics = filters.topics
    .map((tid) => CANONICAL_TOPICS_32.find((t) => t.id === tid))
    .filter((t): t is CanonicalTopic => Boolean(t));

  const scored: Array<{ item: ParsedHadithItem; score: number }> = [];
  for (const item of items) {
    if (filters.sources.length > 0 && !filters.sources.includes(item.bookId)) continue;
    if (filters.grades.length > 0 && !filters.grades.includes(item.grade)) continue;
    if (filters.science12.length > 0 && (!item.scienceId || !filters.science12.includes(item.scienceId))) continue;
    if (filters.narrator && !(item.narrator || "").toLowerCase().includes(filters.narrator.toLowerCase())) continue;
    if (filters.boardStatus === "pinned" && !pinnedKeys.has(item.canonicalKey)) continue;
    if (filters.boardStatus === "unpinned" && pinnedKeys.has(item.canonicalKey)) continue;

    if (matchedTopics.length > 0) {
      const hay = `${item.english} ${item.topicId || ""}`.toLowerCase();
      const hit = matchedTopics.some((top) => top.keywords.some((kw) => hay.includes(kw)));
      if (!hit) continue;
    }

    let score = gradeRank[item.grade] * 0.1;
    if (qRaw) {
      if (instant?.kind === "hadith" && item.bookId === instant.bookId && item.hadithNumber === instant.number) {
        score += 100;
      } else {
        const enLower = item.english.toLowerCase();
        const arNorm = normalizeArabicForSearch(item.arabic);
        const narrLower = (item.narrator || "").toLowerCase();
        if (enLower.includes(qLower) || (qNormAr && arNorm.includes(qNormAr))) {
          score += 20;
        } else if (narrLower.includes(qLower)) {
          score += 10;
        } else {
          const tokens = qLower.split(/\s+/).filter((w) => w.length >= 2);
          const tokHits = tokens.filter((tk) => enLower.includes(tk)).length;
          if (tokHits === 0) continue;
          score += tokHits * 2;
        }
      }
    }
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}

// --- Parallel Narrations (Conservative Matn Similarity) ---

function arabicShingles(ar: string): Set<string> {
  const words = normalizeArabicForSearch(ar).split(/\s+/).filter(Boolean);
  if (words.length < 10) return new Set();
  const out = new Set<string>();
  for (let i = 0; i <= words.length - 4; i++) {
    out.add(words.slice(i, i + 4).join(" "));
  }
  return out;
}

export function findParallelNarrations(
  target: ParsedHadithItem,
  pool: ParsedHadithItem[],
  limit = 6,
): Array<{ item: ParsedHadithItem; similarity: number }> {
  const targetShingles = arabicShingles(target.arabic);
  if (targetShingles.size === 0) return [];
  const results: Array<{ item: ParsedHadithItem; similarity: number }> = [];
  for (const cand of pool) {
    if (cand.canonicalKey === target.canonicalKey) continue;
    const candShingles = arabicShingles(cand.arabic);
    if (candShingles.size === 0) continue;
    let intersection = 0;
    for (const s of targetShingles) {
      if (candShingles.has(s)) intersection++;
    }
    const union = targetShingles.size + candShingles.size - intersection;
    const sim = union > 0 ? intersection / union : 0;
    if (sim >= 0.78) {
      results.push({ item: cand, similarity: sim });
    }
  }
  results.sort((a, b) => b.similarity - a.similarity);
  return results.slice(0, limit);
}

// --- Unicode-Isolated Citation Formatter (LTR/RTL chat safe) ---

export function formatCopyCitation(item: ParsedHadithItem): string {
  const meta = HADITH_BOOKS.find((b) => b.id === item.bookId);
  const title = meta?.title ?? item.bookId;
  const arTitle = meta?.arabicTitle ?? "";
  const gradeTag = item.gradedBy ? `${item.grade} (${item.gradedBy})` : item.grade;
  return `\u2066${title} ${item.hadithNumber}\u2069 · \u2067${arTitle}\u2069 · ${gradeTag}`;
}
