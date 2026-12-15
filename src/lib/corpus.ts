// Downloadable full-corpus packs (public/packs/<science>.json + manifest.json,
// built by scripts/build-corpus-packs.mjs). A pack is fetched on demand, its
// sha256 verified against the manifest before anything is stored, then its
// entries are merged into IndexedDB via the store helpers. Curated entries
// always win an id collision with corpus entries. Installed-pack records live
// in the kv store so the UI can show what is on-device and whether a newer
// pack is available. No Quran text rides in packs: ayahs are pointers only.
import type { Entry } from "./types";
import { normalizeEntryIdCandidates } from "./router";
import { getAllEntries, kvGet, kvPut, putEntries } from "./store";

/** Provenance tiers a corpus-pack entry can carry (never "curated"). */
export type CorpusTier = "qaf-verified" | "qaf-sampled" | "auto-classified";

/** Entry as shipped in a corpus pack: tier/canonicalId/sourceUrl always set. */
export type CorpusEntry = Entry & {
  tier: CorpusTier;
  canonicalId: string;
  sourceUrl: string;
};

export interface PackManifestEntry {
  science: string;
  file: string; // e.g. "biology.json", relative to the packs directory
  ayahs: number;
  hadith: number;
  total: number;
  bytes: number;
  sha256: string; // hex sha256 of the pack file bytes
}

export interface PackManifest {
  version: 1;
  generatedAt: string; // ISO timestamp
  packs: PackManifestEntry[];
}

export interface PackFile {
  version: 1;
  science: string;
  entries: CorpusEntry[];
}

export interface InstalledPack {
  science: string;
  file: string;
  sha256: string; // checksum of the pack bytes that were installed
  entries: number; // entries in the pack (before curated-wins merging)
  installedAt: string; // ISO timestamp
  manifestGeneratedAt: string;
}

export interface PackStatus {
  science: string;
  installed: boolean;
  /** true/false when the manifest could be checked; null when unknown (offline). */
  upToDate: boolean | null;
  installedPack?: InstalledPack;
  available?: PackManifestEntry;
}

const INSTALLED_KV_KEY = "corpus:installed-packs";
const SHA256_HEX = /^[0-9a-f]{64}$/i;

export interface CorpusOptions {
  /** Directory the packs are served from. Default: `${BASE_URL}packs/`. */
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

function packsBaseUrl(opts?: CorpusOptions): string {
  const base = opts?.baseUrl ?? `${import.meta.env.BASE_URL ?? "/"}packs/`;
  return base.endsWith("/") ? base : `${base}/`;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Validate + narrow an unknown JSON value to a PackManifest. Throws on bad shape. */
export function parseManifest(raw: unknown): PackManifest {
  if (!isObj(raw)) throw new Error("corpus manifest: not an object");
  if (raw.version !== 1) throw new Error(`corpus manifest: unsupported version ${String(raw.version)}`);
  if (typeof raw.generatedAt !== "string" || !raw.generatedAt) {
    throw new Error("corpus manifest: missing generatedAt");
  }
  if (!Array.isArray(raw.packs)) throw new Error("corpus manifest: packs must be an array");
  const packs = raw.packs.map((p, i) => {
    const at = `corpus manifest packs[${i}]`;
    if (!isObj(p)) throw new Error(`${at}: not an object`);
    if (typeof p.science !== "string" || !p.science) throw new Error(`${at}: missing science`);
    if (typeof p.file !== "string" || !p.file) throw new Error(`${at}: missing file`);
    for (const k of ["ayahs", "hadith", "total", "bytes"] as const) {
      if (!isNum(p[k]) || (p[k] as number) < 0) throw new Error(`${at}: ${k} must be a non-negative number`);
    }
    if (typeof p.sha256 !== "string" || !SHA256_HEX.test(p.sha256)) {
      throw new Error(`${at}: sha256 must be 64 hex chars`);
    }
    return {
      science: p.science,
      file: p.file,
      ayahs: p.ayahs as number,
      hadith: p.hadith as number,
      total: p.total as number,
      bytes: p.bytes as number,
      sha256: p.sha256.toLowerCase(),
    };
  });
  return { version: 1, generatedAt: raw.generatedAt, packs };
}

/** Validate + narrow an unknown JSON value to a PackFile. Throws on bad shape. */
export function parsePackFile(raw: unknown): PackFile {
  if (!isObj(raw)) throw new Error("corpus pack: not an object");
  if (raw.version !== 1) throw new Error(`corpus pack: unsupported version ${String(raw.version)}`);
  if (typeof raw.science !== "string" || !raw.science) throw new Error("corpus pack: missing science");
  if (!Array.isArray(raw.entries)) throw new Error("corpus pack: entries must be an array");
  for (const [i, e] of raw.entries.entries()) {
    if (!isObj(e) || typeof e.id !== "string" || !e.id) {
      throw new Error(`corpus pack entries[${i}]: missing id`);
    }
    if (e.type !== "ayah" && e.type !== "hadith") {
      throw new Error(`corpus pack entries[${i}]: bad type ${String(e.type)}`);
    }
    if (!Array.isArray(e.topicPath) || e.topicPath.length !== 3) {
      throw new Error(`corpus pack entries[${i}]: topicPath must be a triple`);
    }
  }
  return { version: 1, science: raw.science, entries: raw.entries as CorpusEntry[] };
}

export async function sha256HexBytes(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  const buf = bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer;
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** True iff the bytes hash to the expected sha256 hex (case-insensitive). */
export async function verifyChecksum(
  bytes: Uint8Array | ArrayBuffer,
  expected: string,
): Promise<boolean> {
  if (!SHA256_HEX.test(expected)) return false;
  return (await sha256HexBytes(bytes)) === expected.toLowerCase();
}

function isCurated(e: Entry): boolean {
  return e.tier === undefined || e.tier === "curated";
}

/**
 * Merge incoming entries into existing, deduped by id. Curated entries
 * (tier absent or "curated") always win over corpus entries with the same
 * id, whichever side they arrive on; on a tie the existing entry wins.
 * Order: existing order first, then genuinely new incoming entries.
 */
export function mergeEntries<T extends Entry>(existing: T[], incoming: T[]): T[] {
  const byId = new Map<string, T>();
  const order: string[] = [];
  for (const e of existing) {
    if (!byId.has(e.id)) order.push(e.id);
    byId.set(e.id, e);
  }
  for (const e of incoming) {
    const current = byId.get(e.id);
    if (!current) {
      order.push(e.id);
      byId.set(e.id, e);
    } else if (isCurated(e) && !isCurated(current)) {
      byId.set(e.id, e);
    }
  }
  return order.map((id) => byId.get(id) as T);
}

function looksLikeHtml(bytes: Uint8Array, contentType: string | null): boolean {
  if (contentType && contentType.toLowerCase().includes("text/html")) return true;
  const head = new TextDecoder().decode(bytes.slice(0, 64)).trimStart().toLowerCase();
  return head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<");
}

function withCacheBust(url: string): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}cb=${Date.now()}`;
}

async function fetchBytesWithRetry(
  url: string,
  fetchFn: typeof fetch,
  label: string,
): Promise<Uint8Array> {
  const attempt = async (targetUrl: string, bust: boolean): Promise<Uint8Array> => {
    const res = await fetchFn(targetUrl, bust ? { cache: "no-store" } : undefined);
    if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
    const ct = typeof res.headers?.get === "function" ? res.headers.get("content-type") : null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (looksLikeHtml(bytes, ct)) {
      throw new Error(`${label}: received HTML instead of JSON`);
    }
    return bytes;
  };
  try {
    return await attempt(url, false);
  } catch {
    return await attempt(withCacheBust(url), true);
  }
}

let manifestCache: { baseUrl: string; promise: Promise<PackManifest> } | null = null;

/** Fetch (and cache per base URL) the pack manifest. Pass force to refetch. */
export function fetchManifest(
  opts?: CorpusOptions & { force?: boolean },
): Promise<PackManifest> {
  const baseUrl = packsBaseUrl(opts);
  if (!opts?.force && manifestCache?.baseUrl === baseUrl) return manifestCache.promise;
  const fetchFn = opts?.fetchFn ?? fetch;
  const promise = (async () => {
    const bytes = await fetchBytesWithRetry(`${baseUrl}manifest.json`, fetchFn, "corpus manifest");
    return parseManifest(JSON.parse(new TextDecoder().decode(bytes)));
  })();
  manifestCache = { baseUrl, promise };
  // A failed fetch must not poison the cache; the next call retries.
  promise.catch(() => {
    if (manifestCache?.promise === promise) manifestCache = null;
  });
  return promise;
}

async function readInstalled(): Promise<Record<string, InstalledPack>> {
  return (await kvGet<Record<string, InstalledPack>>(INSTALLED_KV_KEY)) ?? {};
}

/** Science ids of packs installed on this device, sorted. */
export async function listInstalledPacks(): Promise<string[]> {
  return Object.keys(await readInstalled()).sort();
}

/** Full installed-pack records (checksum, counts, timestamps), sorted by science. */
export async function listInstalledPackRecords(): Promise<InstalledPack[]> {
  const installed = await readInstalled();
  return Object.values(installed).sort((a, b) => a.science.localeCompare(b.science));
}

/**
 * Download one science pack, verify its sha256 against the manifest, and
 * store its entries (curated entries already on-device win id collisions).
 * Nothing is stored if the checksum does not match. Returns the entries
 * actually stored, so callers can merge them into in-memory state.
 */
export async function installPack(
  science: string,
  opts?: CorpusOptions,
): Promise<CorpusEntry[]> {
  const baseUrl = packsBaseUrl(opts);
  const fetchFn = opts?.fetchFn ?? fetch;
  let manifest = await fetchManifest(opts);
  let pack = manifest.packs.find((p) => p.science === science);
  if (!pack) throw new Error(`corpus pack: unknown science "${science}"`);

  let bytes = await fetchBytesWithRetry(`${baseUrl}${pack.file}`, fetchFn, `corpus pack ${science}`);
  if (!(await verifyChecksum(bytes, pack.sha256))) {
    // Stale manifest/pack cache mismatch: force-refresh both once before failing.
    manifest = await fetchManifest({ ...opts, force: true });
    pack = manifest.packs.find((p) => p.science === science);
    if (!pack) throw new Error(`corpus pack: unknown science "${science}"`);
    const freshRes = await fetchFn(withCacheBust(`${baseUrl}${pack.file}`), { cache: "no-store" });
    if (!freshRes.ok) throw new Error(`corpus pack ${science}: HTTP ${freshRes.status}`);
    const ct = typeof freshRes.headers?.get === "function" ? freshRes.headers.get("content-type") : null;
    bytes = new Uint8Array(await freshRes.arrayBuffer());
    if (looksLikeHtml(bytes, ct)) {
      throw new Error(`corpus pack ${science}: received HTML instead of JSON`);
    }
    if (!(await verifyChecksum(bytes, pack.sha256))) {
      throw new Error(`corpus pack ${science}: checksum mismatch, nothing installed`);
    }
  }
  const parsed = parsePackFile(JSON.parse(new TextDecoder().decode(bytes)));
  if (parsed.science !== science) {
    throw new Error(`corpus pack ${science}: file contains "${parsed.science}"`);
  }

  const existing = await getAllEntries();
  const merged = mergeEntries<Entry>(existing, parsed.entries);
  const incoming = new Set<Entry>(parsed.entries);
  const toStore = merged.filter((e) => incoming.has(e));
  await putEntries(toStore);

  const record: InstalledPack = {
    science,
    file: pack.file,
    sha256: pack.sha256,
    entries: parsed.entries.length,
    installedAt: new Date().toISOString(),
    manifestGeneratedAt: manifest.generatedAt,
  };
  const installed = await readInstalled();
  installed[science] = record;
  await kvPut(INSTALLED_KV_KEY, installed);

  // Return all merged entries belonging to this pack (existing IDB + newly stored)
  // so repeated resolveCorpusEntry calls remain idempotent.
  const packIdSet = new Set(parsed.entries.map((e) => e.id));
  return merged.filter((e) => packIdSet.has(e.id)) as CorpusEntry[];
}

/**
 * Installed/available status for one science. When the manifest cannot be
 * fetched (offline), upToDate is null rather than throwing, so the UI can
 * still show what is installed. Pass a manifest to avoid a fetch.
 */
export async function packStatus(
  science: string,
  opts?: CorpusOptions & { manifest?: PackManifest },
): Promise<PackStatus> {
  const installedPack = (await readInstalled())[science];
  let available: PackManifestEntry | undefined;
  try {
    const manifest = opts?.manifest ?? (await fetchManifest(opts));
    available = manifest.packs.find((p) => p.science === science);
  } catch {
    available = undefined;
  }
  return {
    science,
    installed: installedPack !== undefined,
    upToDate:
      installedPack && available ? installedPack.sha256 === available.sha256 : null,
    ...(installedPack ? { installedPack } : {}),
    ...(available ? { available } : {}),
  };
}

export const KNOWN_CORPUS_SCIENCES = [
  "computer-science",
  "astronomy",
  "biology",
  "chemistry",
  "ecology",
  "engineering",
  "geology",
  "mathematics",
  "medicine",
  "neuroscience",
  "physics",
  "psychology",
] as const;

/** Infer science id from a corpus shard/pack entry id suffix (`...-<science>`). */
export function inferScienceFromEntryId(id: string): string | null {
  for (const sci of KNOWN_CORPUS_SCIENCES) {
    if (id.endsWith(`-${sci}`)) return sci;
  }
  return null;
}

export type ResolveEntryResult =
  | { status: "found"; entry: CorpusEntry; science: string; packEntries: CorpusEntry[] }
  | { status: "not-found" }
  | { status: "error"; science: string; error: string };

/**
 * Lazy resolver for `#/entry/:id` when an entry is not yet in memory:
 * infers the science pack, installs/verifies it (SHA-256 + IndexedDB merge),
 * and returns the matched entry or an honest not-found / network-error state.
 */
export async function resolveCorpusEntry(
  id: string,
  opts?: CorpusOptions,
): Promise<ResolveEntryResult> {
  const candidates = normalizeEntryIdCandidates(id);
  const candidateSet = new Set(candidates);
  let science: string | null = null;
  for (const cand of candidates) {
    science = inferScienceFromEntryId(cand);
    if (science) break;
  }
  if (!science) return { status: "not-found" };
  try {
    const packEntries = await installPack(science, opts);
    const entry = packEntries.find((e) => candidateSet.has(e.id));
    if (!entry) return { status: "not-found" };
    return { status: "found", entry, science, packEntries };
  } catch (err) {
    return {
      status: "error",
      science,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
