// Hash routing: works offline, inside Tauri, and for QR deep links.
//   #/                                            home (12-science grid)
//   #/s/:scienceId                                science -> subcategories
//   #/s/:scienceId/:subId                         subcategory -> topics
//   #/s/:scienceId/:subId/:topicId                topic -> entry cards
//   #/entry/:id                                   single entry
//   #/search?q=&type=all|ayah|hadith              search
//   #/import                                      .qscience / QR-frame import
//   #/vault                                       offline vault & sync
//   #/settings                                    app settings (language…)
//   #/share/card/:entryId                         share sheet (QR/file/link)
//   #/share/topic/:scienceId/:subId/:topicId
//   #/share/subcategory/:scienceId/:subId
//   #/share/science/:scienceId
//   #/share/collection                            whole collection
import { useEffect, useState } from "react";

export type Route =
  | { name: "home" }
  | { name: "science"; scienceId: string }
  | { name: "subcategory"; scienceId: string; subId: string }
  | { name: "topic"; scienceId: string; subId: string; topicId: string }
  | { name: "entry"; id: string }
  | { name: "search"; q: string; type: "all" | "ayah" | "hadith" }
  | { name: "import" }
  | { name: "vault" }
  | { name: "library" }
  | { name: "settings" }
  | { name: "halaqah"; token?: string }
  | { name: "keepsake" }
  | { name: "pioneers"; id?: string }
  | { name: "map"; focus?: string }
  | { name: "cases" }
  | { name: "case"; caseId: string; view?: "board" | "map" | "list"; pinId?: string }
  | { name: "books"; bookId?: string; kitabSlug?: string }
  | { name: "hadith"; bookId: string; number: string }
  | { name: "share"; scope: "card" | "topic" | "subcategory" | "science" | "collection"; ids: string[] }
  | { name: "not-found"; path: string };

export function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Produce ordered candidate entry IDs for tolerant lookup (exact -> single/double
 * decoded -> stripped `entry:` prefix) without masking genuinely unknown IDs.
 */
export function normalizeEntryIdCandidates(rawId: string): string[] {
  const seen = new Set<string>();
  const add = (v: string) => {
    const trimmed = v.trim();
    if (!trimmed) return;
    if (!seen.has(trimmed)) seen.add(trimmed);
    if (trimmed.startsWith("entry:")) {
      const stripped = trimmed.slice("entry:".length);
      if (stripped && !seen.has(stripped)) seen.add(stripped);
    }
  };
  add(rawId);
  const once = safeDecodeSegment(rawId);
  add(once);
  const twice = safeDecodeSegment(once);
  add(twice);
  return [...seen];
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, "") || "/";
  const [pathPart, queryPart] = raw.split("?");
  const seg = pathPart.split("/").filter(Boolean).map(safeDecodeSegment);
  const query = new URLSearchParams(queryPart ?? "");
  if (seg.length === 0) return { name: "home" };
  if (seg[0] === "s") {
    if (seg.length === 2) return { name: "science", scienceId: seg[1] };
    if (seg.length === 3) return { name: "subcategory", scienceId: seg[1], subId: seg[2] };
    if (seg.length === 4) return { name: "topic", scienceId: seg[1], subId: seg[2], topicId: seg[3] };
  }
  if (seg[0] === "entry" && seg.length === 2) return { name: "entry", id: seg[1] };
  if (seg[0] === "search") {
    const t = query.get("type");
    return { name: "search", q: query.get("q") ?? "", type: t === "ayah" || t === "hadith" ? t : "all" };
  }
  if (seg[0] === "import") return { name: "import" };
  if (seg[0] === "vault") return { name: "vault" };
  if (seg[0] === "library") return { name: "library" };
  if (seg[0] === "settings") return { name: "settings" };
  if (seg[0] === "halaqah") return { name: "halaqah", token: seg[1] };
  if (seg[0] === "keepsake") return { name: "keepsake" };
  if (seg[0] === "pioneers") return { name: "pioneers", id: seg[1] };
  if (seg[0] === "map") return { name: "map", focus: query.get("focus") ?? undefined };
  if (seg[0] === "cases") return { name: "cases" };
  if (seg[0] === "case" && seg.length === 2) {
    const v = query.get("view");
    return {
      name: "case",
      caseId: seg[1],
      view: v === "map" || v === "list" ? v : "board",
      pinId: query.get("pin") ?? undefined,
    };
  }
  if (seg[0] === "books") {
    return { name: "books", bookId: seg[1], kitabSlug: seg[2] };
  }
  if (seg[0] === "hadith" && seg.length === 3) {
    return { name: "hadith", bookId: seg[1], number: seg[2] };
  }
  if (seg[0] === "share") {
    if (seg[1] === "card" && seg.length === 3) return { name: "share", scope: "card", ids: [seg[2]] };
    if (seg[1] === "science" && seg.length === 3) return { name: "share", scope: "science", ids: [seg[2]] };
    if (seg[1] === "subcategory" && seg.length === 4) return { name: "share", scope: "subcategory", ids: [seg[2], seg[3]] };
    if (seg[1] === "topic" && seg.length === 5) return { name: "share", scope: "topic", ids: [seg[2], seg[3], seg[4]] };
    if (seg[1] === "collection" && seg.length === 2) return { name: "share", scope: "collection", ids: [] };
  }
  return { name: "not-found", path: raw };
}

export function navigate(path: string): void {
  window.location.hash = path.startsWith("#") ? path : `#${path}`;
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export const href = {
  home: "#/",
  science: (s: string) => `#/s/${s}`,
  subcategory: (s: string, sub: string) => `#/s/${s}/${sub}`,
  topic: (s: string, sub: string, t: string) => `#/s/${s}/${sub}/${t}`,
  entry: (id: string) => `#/entry/${encodeURIComponent(id)}`,
  search: (q = "", type = "all") => `#/search?q=${encodeURIComponent(q)}&type=${type}`,
  import: "#/import",
  vault: "#/vault",
  library: "#/library",
  settings: "#/settings",
  halaqah: (token?: string) => (token ? `#/halaqah/${token}` : "#/halaqah"),
  keepsake: "#/keepsake",
  pioneers: (id?: string) => (id ? `#/pioneers/${encodeURIComponent(id)}` : "#/pioneers"),
  map: (focus?: string) => (focus ? `#/map?focus=${encodeURIComponent(focus)}` : "#/map"),
  cases: "#/cases",
  caseBoard: (caseId: string, view: "board" | "map" | "list" = "board") =>
    view === "board" ? `#/case/${encodeURIComponent(caseId)}` : `#/case/${encodeURIComponent(caseId)}?view=${view}`,
  books: (bookId?: string, kitabSlug?: string) =>
    bookId ? (kitabSlug ? `#/books/${bookId}/${kitabSlug}` : `#/books/${bookId}`) : "#/books",
  hadith: (bookId: string, number: string) => `#/hadith/${encodeURIComponent(bookId)}/${encodeURIComponent(number)}`,
  shareCard: (id: string) => `#/share/card/${encodeURIComponent(id)}`,
  shareTopic: (s: string, sub: string, t: string) => `#/share/topic/${s}/${sub}/${t}`,
  shareSubcategory: (s: string, sub: string) => `#/share/subcategory/${s}/${sub}`,
  shareScience: (s: string) => `#/share/science/${s}`,
  shareCollection: "#/share/collection",
};
