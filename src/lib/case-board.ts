// Case Board core engine: spatial-grid culling, 50-delta undo/redo,
// custom #RRGGBB wire contrast/halos, local upload security,
// .qcase.json/.qcase.zip Safe Merge, Obsidian .canvas v1.0 interop,
// Markdown export, and Study-Space-scoped reverse index.

import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import type { StudySpaceId } from "./persistence";

export type PinKind =
  | "ayah"
  | "hadith"
  | "curated"
  | "classical-anchor"
  | "personal-note"
  | "image"
  | "pdf"
  | "link";

export type WireProvenance = "fact" | "suggested" | "personal";

export type HadithGrade = "Sahih" | "Hasan" | "Da'if" | "Ungraded" | "Unverified";

export interface SourceRef {
  kind: "ayah" | "hadith" | "curated";
  canonicalKey: string;
  book?: string;
  number?: string;
  kitab?: string;
  bab?: string;
  narrator?: string;
  grade?: HadithGrade;
  gradedBy?: string;
  entryId?: string;
}

export interface CaseAttachment {
  id: string;
  kind: "image" | "pdf";
  name: string;
  mime: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
  byteSize: number;
  dataUrl: string;
  thumbnailUrl?: string;
  altText: string;
}

export type PortSide = "top" | "right" | "bottom" | "left";

export interface CasePin {
  id: string;
  kind: PinKind;
  title: string;
  subtitle?: string;
  body: string;
  userNote?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  locked?: boolean;
  zIndex?: number;
  grade?: HadithGrade;
  gradedBy?: string;
  sourceRef?: SourceRef;
  attachment?: CaseAttachment;
  externalUrl?: string;
  altText?: string;
  authorLabel?: string;
  isUnverifiedOffline?: boolean;
  renumberedFrom?: string;
}

export interface CaseString {
  id: string;
  fromPinId: string;
  toPinId: string;
  fromSide?: PortSide;
  toSide?: PortSide;
  provenance: WireProvenance;
  color: string;
  alpha: number;
  thickness: number;
  curve: "curved" | "straight";
  arrow: boolean;
  label?: string;
  authorLabel?: string;
  controlOffset?: { x: number; y: number };
}

export interface CaseFrame {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  locked?: boolean;
}

export interface CaseBoard {
  id: string;
  title: string;
  spaceId: StudySpaceId;
  isTemplateFork: boolean;
  templateOriginId?: string;
  honestyBanner?: string;
  camera: { x: number; y: number; zoom: number };
  frames: CaseFrame[];
  pins: CasePin[];
  wires: CaseString[];
  updatedAt: string;
}

export const BOARD_CASUAL_ADVISORY_PINS = 150;
export const BOARD_CASUAL_ADVISORY_WIRES = 500;
export const STRAIGHT_LINE_FIRST_PAINT_WIRE_THRESHOLD = 300;
export const BULK_IMPORT_PIN_CAP = 15;
export const BOARD_MEDIA_CAP_BYTES = 25 * 1024 * 1024;
export const BOARD_IMAGE_CAP_COUNT = 15;
export const BOARD_IMAGE_MAX_BYTES = 1.5 * 1024 * 1024;
export const BOARD_PDF_CAP_COUNT = 2;
export const BOARD_PDF_MAX_BYTES = 10 * 1024 * 1024;
export const MAX_UNDO_DELTAS = 50;
export const ZOOM_MIN = 0.35;
export const ZOOM_MAX = 2.5;
export const LOD_COLLAPSE_ZOOM = 0.55;
export const SPATIAL_CELL_SIZE = 256;

export const CASE_BOARDS_STORAGE_KEY = "sciqh_case_boards_v2";

// --- Colour & Contrast Utilities ---

export function normalizeHex(raw: string): string | null {
  const s = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHex(hex) ?? "#000000";
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16),
  ];
}

function relLuminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatioHex(fgHex: string, bgHex: string): number {
  const l1 = relLuminance(hexToRgb(fgHex));
  const l2 = relLuminance(hexToRgb(bgHex));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function needsWireHalo(wireHex: string, surfaceBgHex: string): boolean {
  return contrastRatioHex(wireHex, surfaceBgHex) < 3.0;
}

export function shouldUseStraightWireFastPath(wireCount: number, zoom: number): boolean {
  return wireCount > STRAIGHT_LINE_FIRST_PAINT_WIRE_THRESHOLD && zoom < 0.7;
}

// --- 256px Spatial Grid for O(visible) culling ---

export class SpatialGrid {
  private cells = new Map<string, Set<string>>();

  clear(): void {
    this.cells.clear();
  }

  insert(id: string, x: number, y: number, w = 220, h = 140): void {
    const x0 = Math.floor(x / SPATIAL_CELL_SIZE);
    const y0 = Math.floor(y / SPATIAL_CELL_SIZE);
    const x1 = Math.floor((x + w) / SPATIAL_CELL_SIZE);
    const y1 = Math.floor((y + h) / SPATIAL_CELL_SIZE);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const key = `${cx}:${cy}`;
        let set = this.cells.get(key);
        if (!set) {
          set = new Set();
          this.cells.set(key, set);
        }
        set.add(id);
      }
    }
  }

  query(vx: number, vy: number, vw: number, vh: number, margin = 160): Set<string> {
    const out = new Set<string>();
    const x0 = Math.floor((vx - margin) / SPATIAL_CELL_SIZE);
    const y0 = Math.floor((vy - margin) / SPATIAL_CELL_SIZE);
    const x1 = Math.floor((vx + vw + margin) / SPATIAL_CELL_SIZE);
    const y1 = Math.floor((vy + vh + margin) / SPATIAL_CELL_SIZE);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const set = this.cells.get(`${cx}:${cy}`);
        if (set) {
          for (const id of set) out.add(id);
        }
      }
    }
    return out;
  }
}

export function buildBoardSpatialGrid(board: CaseBoard): SpatialGrid {
  const grid = new SpatialGrid();
  for (const pin of board.pins) {
    grid.insert(pin.id, pin.x, pin.y, pin.width ?? 220, pin.height ?? 140);
  }
  return grid;
}

// --- 50-Delta Undo / Redo Stack ---

export interface BoardDeltaEntry {
  boardJson: string;
  label: string;
}

export interface BoardDeltaStack {
  past: Array<BoardDeltaEntry | string>;
  future: Array<BoardDeltaEntry | string>;
}

function unwrapDeltaEntry(entry: BoardDeltaEntry | string): BoardDeltaEntry {
  return typeof entry === "string" ? { boardJson: entry, label: "Edit" } : entry;
}

export function peekUndoLabel(stack: BoardDeltaStack): string | null {
  if (stack.past.length === 0) return null;
  return unwrapDeltaEntry(stack.past[stack.past.length - 1]).label;
}

export function peekRedoLabel(stack: BoardDeltaStack): string | null {
  if (stack.future.length === 0) return null;
  return unwrapDeltaEntry(stack.future[0]).label;
}

export function pushBoardUndoSnapshot(stack: BoardDeltaStack, board: CaseBoard, label = "Edit"): BoardDeltaStack {
  const entry: BoardDeltaEntry = { boardJson: JSON.stringify(board), label };
  const past = [...stack.past, entry];
  if (past.length > MAX_UNDO_DELTAS) past.shift();
  return { past, future: [] };
}

export function undoBoard(stack: BoardDeltaStack, current: CaseBoard): { board: CaseBoard; stack: BoardDeltaStack; label: string } | null {
  if (stack.past.length === 0) return null;
  const past = [...stack.past];
  const prev = unwrapDeltaEntry(past.pop()!);
  const future = [{ boardJson: JSON.stringify(current), label: prev.label }, ...stack.future].slice(0, MAX_UNDO_DELTAS);
  return {
    board: JSON.parse(prev.boardJson) as CaseBoard,
    stack: { past, future },
    label: prev.label,
  };
}

export function redoBoard(stack: BoardDeltaStack, current: CaseBoard): { board: CaseBoard; stack: BoardDeltaStack; label: string } | null {
  if (stack.future.length === 0) return null;
  const future = [...stack.future];
  const next = unwrapDeltaEntry(future.shift()!);
  const past = [...stack.past, { boardJson: JSON.stringify(current), label: next.label }].slice(-MAX_UNDO_DELTAS);
  return {
    board: JSON.parse(next.boardJson) as CaseBoard,
    stack: { past, future },
    label: next.label,
  };
}

// --- Security: Magic-Byte Sniffing & Link Validation ---

export function sniffAllowedMediaMime(bytes: Uint8Array): CaseAttachment["mime"] | null {
  if (bytes.length < 12) return null;
  // Reject SVG/HTML/XML masquerading as images
  const headText = new TextDecoder().decode(bytes.slice(0, 64)).trimStart().toLowerCase();
  if (headText.startsWith("<svg") || headText.startsWith("<!doctype") || headText.startsWith("<html") || headText.startsWith("<?xml")) {
    return null;
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // PDF: %PDF-
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return "application/pdf";
  }
  return null;
}

export function validateAttachmentBudget(
  board: CaseBoard,
  incomingKind: "image" | "pdf",
  incomingBytes: number,
): { ok: true } | { ok: false; reason: string } {
  let totalBytes = incomingBytes;
  let imageCount = incomingKind === "image" ? 1 : 0;
  let pdfCount = incomingKind === "pdf" ? 1 : 0;
  for (const p of board.pins) {
    if (!p.attachment) continue;
    totalBytes += p.attachment.byteSize;
    if (p.attachment.kind === "image") imageCount++;
    if (p.attachment.kind === "pdf") pdfCount++;
  }
  if (incomingKind === "image" && incomingBytes > BOARD_IMAGE_MAX_BYTES) {
    return { ok: false, reason: "Image exceeds 1.5 MB post-compression cap." };
  }
  if (incomingKind === "pdf" && incomingBytes > BOARD_PDF_MAX_BYTES) {
    return { ok: false, reason: "PDF exceeds 10 MB cap." };
  }
  if (imageCount > BOARD_IMAGE_CAP_COUNT) {
    return { ok: false, reason: "Board image limit (15) reached." };
  }
  if (pdfCount > BOARD_PDF_CAP_COUNT) {
    return { ok: false, reason: "Board PDF limit (2) reached." };
  }
  if (totalBytes > BOARD_MEDIA_CAP_BYTES) {
    return { ok: false, reason: "Board media budget (25 MB) exceeded." };
  }
  return { ok: true };
}

const TRUSTED_SCHOLAR_DOMAINS = new Set(["quran.com", "sunnah.com", "dorar.net", "quran.foundation"]);

export function sanitizePinExternalUrl(raw: string): { ok: true; url: string; trusted: boolean } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, reason: "Only https:// or http:// links are permitted." };
    }
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    return { ok: true, url: parsed.toString(), trusted: TRUSTED_SCHOLAR_DOMAINS.has(host) };
  } catch {
    return { ok: false, reason: "Invalid URL." };
  }
}

// --- Pin Dedupe, Bulk Cap & Study-Space-Scoped Reverse Index ---

export function addPinsWithDedupe(
  board: CaseBoard,
  incoming: Omit<CasePin, "id" | "x" | "y">[],
): { board: CaseBoard; addedCount: number; skippedDuplicates: number; cappedOut: number } {
  const existingKeys = new Set(
    board.pins.map((p) => p.sourceRef?.canonicalKey).filter((k): k is string => Boolean(k)),
  );
  const limited = incoming.slice(0, BULK_IMPORT_PIN_CAP);
  const cappedOut = Math.max(0, incoming.length - BULK_IMPORT_PIN_CAP);
  const nextPins = [...board.pins];
  let addedCount = 0;
  let skippedDuplicates = 0;
  const overlapsExisting = (cx: number, cy: number): boolean =>
    nextPins.some((ep) => {
      const ew = ep.width ?? 220;
      const eh = ep.height ?? 130;
      return cx < ep.x + ew + 30 && cx + 220 + 30 > ep.x && cy < ep.y + eh + 30 && cy + 130 + 30 > ep.y;
    });

  const findFreeSlot = (idx: number): { x: number; y: number } => {
    for (let step = 0; step < 64; step++) {
      const slot = idx + step;
      const cx = 60 + (slot % 4) * 260;
      const cy = 60 + Math.floor(slot / 4) * 180;
      if (!overlapsExisting(cx, cy)) return { x: cx, y: cy };
    }
    return { x: 60 + (idx % 4) * 260, y: 60 + Math.floor(idx / 4) * 180 };
  };

  for (const item of limited) {
    const cKey = item.sourceRef?.canonicalKey;
    if (cKey && existingKeys.has(cKey)) {
      skippedDuplicates++;
      continue;
    }
    if (cKey) existingKeys.add(cKey);
    const pos = findFreeSlot(nextPins.length);
    nextPins.push({
      ...item,
      id: `pin-${Date.now()}-${addedCount}-${Math.random().toString(36).slice(2, 6)}`,
      x: pos.x,
      y: pos.y,
    });
    addedCount++;
  }

  return {
    board: { ...board, pins: nextPins, updatedAt: new Date().toISOString() },
    addedCount,
    skippedDuplicates,
    cappedOut,
  };
}

export function buildPinReverseIndex(
  boards: CaseBoard[],
  spaceId: StudySpaceId,
): Map<string, Array<{ caseId: string; title: string; pinId: string }>> {
  const index = new Map<string, Array<{ caseId: string; title: string; pinId: string }>>();
  for (const b of boards) {
    if (b.spaceId !== spaceId) continue;
    for (const p of b.pins) {
      const key = p.sourceRef?.canonicalKey;
      if (!key) continue;
      const list = index.get(key) ?? [];
      list.push({ caseId: b.id, title: b.title, pinId: p.id });
      index.set(key, list);
    }
  }
  return index;
}

// --- Opt-In Local AI Keyword Suggestions (Off on Fiqh/Rulings) ---

const FIQH_RULING_BLOCKLIST = /\b(fatwa|halal|haram|divorce|talaq|inheritance|mirath|riba|zakat|blood money|hudud)\b/i;

export function suggestLocalWireConnections(
  board: CaseBoard,
  optInEnabled: boolean,
): Array<{ fromPinId: string; toPinId: string; sharedKeyword: string }> {
  if (!optInEnabled) return [];
  const existingPairs = new Set(
    board.wires.flatMap((w) => [`${w.fromPinId}|${w.toPinId}`, `${w.toPinId}|${w.fromPinId}`]),
  );
  const out: Array<{ fromPinId: string; toPinId: string; sharedKeyword: string }> = [];
  const tokenize = (p: CasePin) => {
    const raw = `${p.title} ${p.body}`;
    if (FIQH_RULING_BLOCKLIST.test(raw)) return new Set<string>();
    return new Set(
      raw
        .toLowerCase()
        .replace(/[^a-z0-9\u0600-\u06ff\u0980-\u09ff\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 5),
    );
  };
  const tokenMap = new Map(board.pins.map((p) => [p.id, tokenize(p)]));
  for (let i = 0; i < board.pins.length; i++) {
    for (let j = i + 1; j < board.pins.length; j++) {
      const a = board.pins[i];
      const b = board.pins[j];
      if (existingPairs.has(`${a.id}|${b.id}`)) continue;
      const ta = tokenMap.get(a.id)!;
      const tb = tokenMap.get(b.id)!;
      for (const word of ta) {
        if (tb.has(word)) {
          out.push({ fromPinId: a.id, toPinId: b.id, sharedKeyword: word });
          break;
        }
      }
      if (out.length >= 8) return out;
    }
  }
  return out;
}

// --- v0.8.5 QF Pointer Migration (Strip Legacy Hydrated Quran Text on Load & Export) ---

export function isAyahPin(pin: Partial<CasePin> | null | undefined): boolean {
  if (!pin || typeof pin !== "object") return false;
  if (pin.sourceRef?.kind === "ayah") return true;
  if (typeof pin.sourceRef?.canonicalKey === "string" && pin.sourceRef.canonicalKey.startsWith("ayah:")) return true;
  return pin.kind === "ayah";
}

export function stripLegacyAyahBody(pin: CasePin): CasePin {
  if (!pin || typeof pin !== "object") return pin;
  if (!isAyahPin(pin)) return pin;
  const key = typeof pin.sourceRef?.canonicalKey === "string" ? pin.sourceRef.canonicalKey : "";
  const ref = key.startsWith("ayah:") ? key.slice(5) : "";
  const safeTitle = typeof pin.title === "string" && pin.title.trim() ? pin.title.trim() : (ref ? `Surah ${ref}` : "Ayah");
  const pointerBody = ref && !safeTitle.includes(ref)
    ? `${safeTitle} (${ref}) — Quran Foundation pointer`
    : `${safeTitle} — Quran Foundation pointer`;
  if (pin.body === pointerBody) return pin;
  return {
    ...pin,
    body: pointerBody,
  };
}

export function sanitizeBoardAyahPointers(board: CaseBoard): CaseBoard {
  if (!board || typeof board !== "object" || !Array.isArray(board.pins)) return board;
  let changed = false;
  const nextPins = board.pins.map((p) => {
    if (!p || typeof p !== "object") return p;
    const cleaned = stripLegacyAyahBody(p);
    if (cleaned !== p) changed = true;
    return cleaned;
  });
  return changed ? { ...board, pins: nextPins } : board;
}

// --- .qcase.zip Export & Zero-Trust Safe Merge ---

export function exportCaseZip(board: CaseBoard, includeAuthorLabels = false): Uint8Array {
  const ptrSafe = sanitizeBoardAyahPointers(board);
  const sanitizedBoard: CaseBoard = {
    ...ptrSafe,
    pins: ptrSafe.pins.map((p) => ({
      ...p,
      authorLabel: includeAuthorLabels ? p.authorLabel : undefined,
    })),
    wires: ptrSafe.wires.map((w) => ({
      ...w,
      authorLabel: includeAuthorLabels ? w.authorLabel : undefined,
    })),
  };
  return zipSync({
    "manifest.json": strToU8(
      JSON.stringify({
        format: "qcase",
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        attribution: "Sci-QH Case Board (CC BY 4.0 curation; Unlicense hadith; QF runtime Quran)",
      }),
    ),
    "board.json": strToU8(JSON.stringify(sanitizedBoard, null, 2)),
  });
}

export function importAndVerifyCaseZip(
  bytes: Uint8Array,
  verifyCorpusPin?: (ref: SourceRef) => { verified: boolean; grade?: HadithGrade; gradedBy?: string },
): { ok: true; board: CaseBoard } | { ok: false; error: string } {
  try {
    if (bytes.byteLength > 30 * 1024 * 1024) {
      return { ok: false, error: "Archive exceeds 30 MB limit." };
    }
    const files = unzipSync(bytes);
    const names = Object.keys(files);
    if (names.length > 150) return { ok: false, error: "Too many files in .qcase.zip." };
    let totalBytes = 0;
    for (const name of names) {
      if (name.includes("..") || name.startsWith("/")) {
        return { ok: false, error: "Path traversal rejected." };
      }
      totalBytes += files[name].byteLength;
    }
    if (totalBytes > 30 * 1024 * 1024) {
      return { ok: false, error: "Zip bomb guard: uncompressed size exceeds 30 MB." };
    }
    if (bytes.byteLength > 0 && totalBytes / bytes.byteLength > 20) {
      return { ok: false, error: "Zip bomb guard: compression ratio exceeds 20:1." };
    }
    if (!files["board.json"]) return { ok: false, error: "Missing board.json." };
    const raw = JSON.parse(strFromU8(files["board.json"])) as CaseBoard;

    // Zero-trust re-hydration / quarantine for corpus pins and wires
    const verifiedPinIds = new Set<string>();
    const safePins: CasePin[] = (raw.pins ?? []).map((p) => {
      if (p.sourceRef && (p.sourceRef.kind === "hadith" || p.sourceRef.kind === "ayah")) {
        const check = verifyCorpusPin?.(p.sourceRef);
        if (check?.verified) {
          verifiedPinIds.add(p.id);
          return {
            ...p,
            grade: check.grade ?? p.grade,
            gradedBy: check.gradedBy ?? p.gradedBy,
            isUnverifiedOffline: false,
          };
        }
        // Quarantine offline/unverified pins: strip spoofed Sahih or Fact claims!
        return {
          ...p,
          grade: "Unverified",
          gradedBy: undefined,
          isUnverifiedOffline: true,
        };
      }
      if (p.kind === "personal-note") {
        return { ...p, grade: undefined, gradedBy: undefined, sourceRef: undefined };
      }
      return p;
    });

    const safeWires: CaseString[] = (raw.wires ?? []).map((w) => {
      const canStayFact =
        w.provenance === "fact" &&
        verifiedPinIds.has(w.fromPinId) &&
        verifiedPinIds.has(w.toPinId);
      return {
        ...w,
        provenance: w.provenance === "fact" && !canStayFact ? "personal" : w.provenance,
        color: normalizeHex(w.color) ?? "#d4af37",
      };
    });

    return {
      ok: true,
      board: sanitizeBoardAyahPointers({
        ...raw,
        pins: safePins,
        wires: safeWires,
        updatedAt: new Date().toISOString(),
      }),
    };
  } catch {
    return { ok: false, error: "Invalid .qcase.zip file." };
  }
}

export function safeMergeCaseBoards(localBoard: CaseBoard, incomingBoard: CaseBoard): CaseBoard {
  const existingKeys = new Set(
    localBoard.pins.map((p) => p.sourceRef?.canonicalKey ?? p.id),
  );
  const idMap = new Map<string, string>();
  const mergedPins = [...localBoard.pins];

  for (const p of incomingBoard.pins) {
    const key = p.sourceRef?.canonicalKey ?? p.id;
    const match = localBoard.pins.find((lp) => (lp.sourceRef?.canonicalKey ?? lp.id) === key);
    if (match) {
      idMap.set(p.id, match.id);
    } else if (!existingKeys.has(key)) {
      const newId = `pin-m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      idMap.set(p.id, newId);
      existingKeys.add(key);
      mergedPins.push({ ...p, id: newId });
    }
  }

  const existingEdgeKeys = new Set(
    localBoard.wires.map((w) => `${w.fromPinId}|${w.toPinId}|${w.provenance}`),
  );
  const mergedWires = [...localBoard.wires];
  for (const w of incomingBoard.wires) {
    const fromId = idMap.get(w.fromPinId) ?? w.fromPinId;
    const toId = idMap.get(w.toPinId) ?? w.toPinId;
    const edgeKey = `${fromId}|${toId}|${w.provenance}`;
    if (!existingEdgeKeys.has(edgeKey)) {
      existingEdgeKeys.add(edgeKey);
      mergedWires.push({
        ...w,
        id: `w-m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fromPinId: fromId,
        toPinId: toId,
      });
    }
  }

  return {
    ...localBoard,
    pins: mergedPins,
    wires: mergedWires,
    updatedAt: new Date().toISOString(),
  };
}

// --- Obsidian JSON Canvas v1.0 Interop ---

export interface JsonCanvasV1 {
  nodes: Array<{
    id: string;
    type: "text" | "link" | "group";
    x: number;
    y: number;
    width: number;
    height: number;
    text?: string;
    url?: string;
    label?: string;
    color?: string;
  }>;
  edges: Array<{
    id: string;
    fromNode: string;
    toNode: string;
    color?: string;
    label?: string;
  }>;
}

export function exportToObsidianCanvas(board: CaseBoard): JsonCanvasV1 {
  const ptrSafe = sanitizeBoardAyahPointers(board);
  const nodes: JsonCanvasV1["nodes"] = [
    ...ptrSafe.frames.map((f) => ({
      id: f.id,
      type: "group" as const,
      x: f.x,
      y: f.y,
      width: f.width,
      height: f.height,
      label: f.title,
      color: f.color,
    })),
    ...ptrSafe.pins.map((p) => ({
      id: p.id,
      type: "text" as const,
      x: p.x,
      y: p.y,
      width: p.width ?? 220,
      height: p.height ?? 140,
      text: `**${p.title}**\n${p.subtitle ? `_${p.subtitle}_\n` : ""}${p.body}${p.sourceRef ? `\n\nref: ${p.sourceRef.canonicalKey}` : ""}`,
    })),
  ];
  const edges: JsonCanvasV1["edges"] = ptrSafe.wires.map((w) => ({
    id: w.id,
    fromNode: w.fromPinId,
    toNode: w.toPinId,
    color: w.color,
    label: w.label,
  }));
  return { nodes, edges };
}

export function importFromObsidianCanvas(canvas: JsonCanvasV1, title = "Imported Canvas"): CaseBoard {
  const frames: CaseFrame[] = [];
  const pins: CasePin[] = [];
  for (const n of canvas.nodes ?? []) {
    if (n.type === "group") {
      frames.push({
        id: n.id,
        title: n.label || "Group",
        x: n.x ?? 0,
        y: n.y ?? 0,
        width: n.width ?? 320,
        height: n.height ?? 240,
        color: normalizeHex(n.color || "") ?? "#334155",
      });
    } else {
      const rawText = n.text || n.url || "Imported Note";
      const lines = rawText.split("\n");
      const pinTitle = lines[0].replace(/\*\*/g, "").slice(0, 80) || "Note";
      pins.push({
        id: n.id,
        kind: "personal-note",
        title: pinTitle,
        body: lines.slice(1).join("\n") || rawText,
        x: n.x ?? 0,
        y: n.y ?? 0,
        width: n.width ?? 220,
        height: n.height ?? 140,
      });
    }
  }
  const wires: CaseString[] = (canvas.edges ?? []).map((e) => ({
    id: e.id,
    fromPinId: e.fromNode,
    toPinId: e.toNode,
    provenance: "personal",
    color: normalizeHex(e.color || "") ?? "#d4af37",
    alpha: 0.9,
    thickness: 2,
    curve: "curved",
    arrow: true,
    label: e.label,
  }));
  return {
    id: `case-canvas-${Date.now()}`,
    title,
    spaceId: "personal",
    isTemplateFork: false,
    camera: { x: 0, y: 0, zoom: 1 },
    frames,
    pins,
    wires,
    updatedAt: new Date().toISOString(),
  };
}

export function exportCaseMarkdown(board: CaseBoard): string {
  const ptrSafe = sanitizeBoardAyahPointers(board);
  const lines: string[] = [`# ${ptrSafe.title}`, ""];
  if (ptrSafe.honestyBanner) lines.push(`> ${ptrSafe.honestyBanner}`, "");
  lines.push("## Pins", "");
  for (const p of ptrSafe.pins) {
    const badge = p.grade ? ` [${p.grade}]` : "";
    const ref = p.sourceRef ? ` (${p.sourceRef.canonicalKey})` : "";
    lines.push(`- **${p.title}**${badge}${ref}: ${p.body.replace(/\n+/g, " ")}`);
  }
  lines.push("", "## Connections", "");
  const pinById = new Map(ptrSafe.pins.map((p) => [p.id, p.title]));
  for (const w of ptrSafe.wires) {
    lines.push(
      `- ${pinById.get(w.fromPinId) ?? w.fromPinId} -> ${pinById.get(w.toPinId) ?? w.toPinId} [${w.provenance}${w.label ? `: ${w.label}` : ""}]`,
    );
  }
  lines.push("", "---", "_Study & reflection workspace — consult qualified scholars for religious rulings._");
  return lines.join("\n");
}

// --- Local Storage Board Repository ---

export function loadCaseBoards(fallbackStarterBoards: CaseBoard[] = []): CaseBoard[] {
  try {
    const raw = localStorage.getItem(CASE_BOARDS_STORAGE_KEY);
    if (!raw) return fallbackStarterBoards;
    const parsed = JSON.parse(raw) as CaseBoard[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.map((b) => sanitizeBoardAyahPointers(b)) : fallbackStarterBoards;
  } catch {
    return fallbackStarterBoards;
  }
}

export function saveCaseBoards(boards: CaseBoard[]): { ok: true } | { ok: false; error: string } {
  try {
    localStorage.setItem(CASE_BOARDS_STORAGE_KEY, JSON.stringify(boards));
    return { ok: true };
  } catch (err) {
    const isQuota = err instanceof Error && /quota/i.test(`${err.name} ${err.message}`);
    return {
      ok: false,
      error: isQuota
        ? "Browser storage quota exceeded — remove large images or export .qcase.zip."
        : "Unable to save Case Boards to local storage.",
    };
  }
}

export function computePinPerimeterAnchor(
  fromPin: Pick<CasePin, "x" | "y" | "width" | "height">,
  toPin: Pick<CasePin, "x" | "y" | "width" | "height">,
): { x1: number; y1: number; x2: number; y2: number } {
  const fw = fromPin.width ?? 220;
  const fh = fromPin.height ?? 116;
  const tw = toPin.width ?? 220;
  const th = toPin.height ?? 116;
  const fcX = fromPin.x + fw / 2;
  const fcY = fromPin.y + fh / 2;
  const tcX = toPin.x + tw / 2;
  const tcY = toPin.y + th / 2;
  const dx = tcX - fcX;
  const dy = tcY - fcY;
  if (dx === 0 && dy === 0) return { x1: fcX, y1: fcY, x2: tcX, y2: tcY };
  const s1 = Math.min(
    dx !== 0 ? (fw / 2) / Math.abs(dx) : Infinity,
    dy !== 0 ? (fh / 2) / Math.abs(dy) : Infinity,
  );
  const s2 = Math.min(
    dx !== 0 ? (tw / 2) / Math.abs(dx) : Infinity,
    dy !== 0 ? (th / 2) / Math.abs(dy) : Infinity,
  );
  return {
    x1: Math.round(fcX + dx * s1),
    y1: Math.round(fcY + dy * s1),
    x2: Math.round(tcX - dx * s2),
    y2: Math.round(tcY - dy * s2),
  };
}

// --- v0.8.4 Direct Manipulation, Wire Fanning, Hyperlinks & Board Picker ---

export function deletePinAtomic(board: CaseBoard, pinId: string): CaseBoard {
  return {
    ...board,
    pins: board.pins.filter((p) => p.id !== pinId),
    wires: board.wires.filter((w) => w.fromPinId !== pinId && w.toPinId !== pinId),
    updatedAt: new Date().toISOString(),
  };
}

export function duplicatePin(board: CaseBoard, pinId: string): { board: CaseBoard; newPin: CasePin | null } {
  const orig = board.pins.find((p) => p.id === pinId);
  if (!orig) return { board, newPin: null };
  const maxZ = board.pins.reduce((m, p) => Math.max(m, p.zIndex ?? 0), 0);
  const copy: CasePin = {
    ...orig,
    id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    x: orig.x + 28,
    y: orig.y + 28,
    locked: false,
    zIndex: Math.min(10, maxZ + 1),
  };
  return {
    board: {
      ...board,
      pins: [...board.pins, copy],
      updatedAt: new Date().toISOString(),
    },
    newPin: copy,
  };
}

export function deleteWireAtomic(board: CaseBoard, wireId: string): CaseBoard {
  return {
    ...board,
    wires: board.wires.filter((w) => w.id !== wireId),
    updatedAt: new Date().toISOString(),
  };
}

export function computeParallelWireOffsets(wires: CaseString[]): Map<string, { ox: number; oy: number }> {
  const groups = new Map<string, CaseString[]>();
  for (const w of wires) {
    const key = w.fromPinId < w.toPinId ? `${w.fromPinId}|${w.toPinId}` : `${w.toPinId}|${w.fromPinId}`;
    const list = groups.get(key) ?? [];
    list.push(w);
    groups.set(key, list);
  }
  const out = new Map<string, { ox: number; oy: number }>();
  for (const list of groups.values()) {
    if (list.length === 1) {
      out.set(list[0].id, { ox: 0, oy: -28 });
      continue;
    }
    const mid = (list.length - 1) / 2;
    list.forEach((w, idx) => {
      const rank = idx - mid;
      const sign = rank === 0 ? 1 : Math.sign(rank);
      const mag = Math.abs(rank) < 0.1 ? 14 : Math.round(rank * 36);
      out.set(w.id, { ox: Math.round(rank * 18), oy: sign === 0 ? -28 : mag * -1 - 12 });
    });
  }
  return out;
}

export function computePinPortAnchor(
  fromPin: Pick<CasePin, "x" | "y" | "width" | "height">,
  toPin: Pick<CasePin, "x" | "y" | "width" | "height">,
  fromSide?: PortSide,
  toSide?: PortSide,
): { x1: number; y1: number; x2: number; y2: number } {
  const fallback = computePinPerimeterAnchor(fromPin, toPin);
  const portCoord = (pin: Pick<CasePin, "x" | "y" | "width" | "height">, side: PortSide): { x: number; y: number } => {
    const pw = pin.width ?? 220;
    const ph = pin.height ?? 116;
    if (side === "top") return { x: Math.round(pin.x + pw / 2), y: pin.y };
    if (side === "bottom") return { x: Math.round(pin.x + pw / 2), y: pin.y + ph };
    if (side === "left") return { x: pin.x, y: Math.round(pin.y + ph / 2) };
    return { x: pin.x + pw, y: Math.round(pin.y + ph / 2) };
  };
  const p1 = fromSide ? portCoord(fromPin, fromSide) : { x: fallback.x1, y: fallback.y1 };
  const p2 = toSide ? portCoord(toPin, toSide) : { x: fallback.x2, y: fallback.y2 };
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
}

export interface PinResolvedLinks {
  internalHref?: string;
  internalLabel?: string;
  externalHref?: string;
  externalLabel?: string;
}

const SUNNAH_COLLECTION_SLUGS: Record<string, string> = {
  bukhari: "bukhari",
  muslim: "muslim",
  abudawud: "abudawud",
  tirmidhi: "tirmidhi",
  nasai: "nasai",
  ibnmajah: "ibnmajah",
};

export function resolvePinLinks(pin: CasePin): PinResolvedLinks {
  const out: PinResolvedLinks = {};
  if (pin.externalUrl) {
    if (pin.externalUrl.startsWith("#/")) {
      out.internalHref = pin.externalUrl;
      out.internalLabel = "Open in App";
    } else {
      const safe = sanitizePinExternalUrl(pin.externalUrl);
      if (safe.ok) {
        out.externalHref = safe.url;
        try {
          out.externalLabel = `${new URL(safe.url).hostname.replace(/^www\./, "")} ↗`;
        } catch {
          out.externalLabel = "Open Link ↗";
        }
      }
    }
  }
  const ref = pin.sourceRef;
  if (!ref) return out;

  if (ref.kind === "ayah") {
    const parts = ref.canonicalKey.replace(/^ayah:/, "").split(":");
    const surah = parts[0];
    const ayah = parts[1];
    if (ref.entryId) {
      out.internalHref = `#/entry/${encodeURIComponent(ref.entryId)}`;
      out.internalLabel = "Open Entry";
    } else if (surah && ayah) {
      out.internalHref = `#/search?q=${encodeURIComponent(`${surah}:${ayah}`)}`;
      out.internalLabel = "Open in Search";
    }
    if (surah && ayah && !out.externalHref) {
      out.externalHref = `https://quran.com/${encodeURIComponent(surah)}/${encodeURIComponent(ayah.split("-")[0])}`;
      out.externalLabel = "Quran.com ↗";
    }
  } else if (ref.kind === "hadith") {
    if (ref.book && ref.number) {
      out.internalHref = `#/books/${encodeURIComponent(ref.book)}/${encodeURIComponent(ref.number)}`;
      out.internalLabel = "Open in Books";
      const slug = SUNNAH_COLLECTION_SLUGS[ref.book];
      if (slug && !out.externalHref) {
        out.externalHref = `https://sunnah.com/${slug}:${encodeURIComponent(ref.number)}`;
        out.externalLabel = "Sunnah.com ↗";
      }
    } else if (ref.entryId) {
      out.internalHref = `#/entry/${encodeURIComponent(ref.entryId)}`;
      out.internalLabel = "Open Entry";
    }
  } else if (ref.kind === "curated" && ref.entryId) {
    out.internalHref = `#/entry/${encodeURIComponent(ref.entryId)}`;
    out.internalLabel = "Open Entry";
  }

  return out;
}

export function pinToSelectedBoard(
  boards: CaseBoard[],
  targetBoardId: string | null,
  item: Omit<CasePin, "id" | "x" | "y">,
  newBoardTitle?: string,
  spaceId: StudySpaceId = "personal",
): {
  boards: CaseBoard[];
  targetBoard: CaseBoard;
  addedCount: number;
  skippedDuplicates: number;
} {
  const trimmedNew = newBoardTitle?.trim();
  if (trimmedNew) {
    const fresh: CaseBoard = {
      id: `case-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: trimmedNew,
      spaceId,
      isTemplateFork: false,
      camera: { x: 0, y: 0, zoom: 1 },
      frames: [],
      pins: [],
      wires: [],
      updatedAt: new Date().toISOString(),
    };
    const res = addPinsWithDedupe(fresh, [item]);
    return {
      boards: [...boards, res.board],
      targetBoard: res.board,
      addedCount: res.addedCount,
      skippedDuplicates: res.skippedDuplicates,
    };
  }

  const chosen = boards.find((b) => b.id === targetBoardId) ?? boards[0];
  if (!chosen) {
    const fallback: CaseBoard = {
      id: `case-${Date.now()}`,
      title: "My Study Board",
      spaceId,
      isTemplateFork: false,
      camera: { x: 0, y: 0, zoom: 1 },
      frames: [],
      pins: [],
      wires: [],
      updatedAt: new Date().toISOString(),
    };
    const res = addPinsWithDedupe(fallback, [item]);
    return {
      boards: [res.board],
      targetBoard: res.board,
      addedCount: res.addedCount,
      skippedDuplicates: res.skippedDuplicates,
    };
  }

  let addedCount = 0;
  let skippedDuplicates = 0;
  let updatedTarget = chosen;
  const nextBoards = boards.map((b) => {
    if (b.id !== chosen.id) return b;
    const res = addPinsWithDedupe(b, [item]);
    addedCount = res.addedCount;
    skippedDuplicates = res.skippedDuplicates;
    updatedTarget = res.board;
    return res.board;
  });

  return {
    boards: nextBoards,
    targetBoard: updatedTarget,
    addedCount,
    skippedDuplicates,
  };
}

export const DEFAULT_WIRE_COLOR = "#d4af37";

export function updateWireColor(board: CaseBoard, wireId: string, rawHex: string): CaseBoard {
  const safeHex = normalizeHex(rawHex);
  if (!safeHex) return board;
  return {
    ...board,
    wires: board.wires.map((w) => (w.id === wireId ? { ...w, color: safeHex } : w)),
    updatedAt: new Date().toISOString(),
  };
}

export function renameWire(board: CaseBoard, wireId: string, rawName: string): CaseBoard {
  const cleaned = rawName.trim();
  return {
    ...board,
    wires: board.wires.map((w) => (w.id === wireId ? { ...w, label: cleaned ? cleaned : undefined } : w)),
    updatedAt: new Date().toISOString(),
  };
}

export function truncateWireLabel(label: string | undefined, maxLen = 22): string {
  const cleaned = (label || "").trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}
