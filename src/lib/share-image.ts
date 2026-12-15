/**
 * Matte-gold share-card renderer (1080×1350 PNG, 4:5 portrait).
 *
 * Pure canvas, no external assets: the card is drawn from text only, using
 * the app's own font stacks (with serif fallbacks when the webfonts have not
 * loaded) and the exact palette from src/styles/tokens.css.
 */

export interface ShareCardEntry {
  title: string;
  reference: string;
  /** Optional Arabic (Quran/Hadith) text, rendered large and RTL. */
  arabic?: string;
  /** Translation / explanation text; excerpted and wrapped to fit. */
  body: string;
  /** Strength + tier badges, e.g. ["Direct mention", "Tier 1"]. */
  badges: string[];
  /** Visible scope/epistemic disclaimer line on the PNG. */
  scopeLine?: string;
}

/**
 * Host printed on the share-card footer. On the web it follows the origin
 * the card was actually made on, so the fork deployment prints its own
 * domain once live; native/offline builds fall back to the live site.
 */
export function shareCardHost(
  origin: string | undefined = typeof window !== "undefined" ? window.location.origin : undefined,
): string {
  try {
    if (origin) {
      const host = new URL(origin).host;
      if (host && !/^(localhost|127\.|tauri\.|asset\.)/.test(host)) return host;
    }
  } catch { /* fall through to the live site */ }
  return "sciqh.vercel.app";
}

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1350;

/** Palette copied from src/styles/tokens.css (matte obsidian / gold ivory). */
import { storedTheme, type ThemeId } from "./theme";

export interface ShareCardPalette {
  bgObsidian: string;
  bgSurface: string;
  bgCard: string;
  ivoryPrimary: string;
  ivorySecondary: string;
  ivoryMuted: string;
  goldBrushed: string;
  goldChampagne: string;
  goldSoft: string;
  borderHairline: string;
  borderHairlineStrong: string;
  daifText: string;
  daifBorder: string;
  daifSoft: string;
}

export const SHARE_CARD_PALETTES: Record<ThemeId, ShareCardPalette> = {
  obsidian: {
    bgObsidian: "#0a0a0c",
    bgSurface: "#121216",
    bgCard: "#16161b",
    ivoryPrimary: "#f4ece0",
    ivorySecondary: "#cfc5b4",
    ivoryMuted: "#989082",
    goldBrushed: "#d4af37",
    goldChampagne: "#c9a962",
    goldSoft: "rgba(212, 175, 55, 0.14)",
    borderHairline: "rgba(201, 169, 98, 0.18)",
    borderHairlineStrong: "rgba(212, 175, 55, 0.42)",
    daifText: "#fbbf24",
    daifBorder: "rgba(251, 191, 36, 0.55)",
    daifSoft: "rgba(251, 191, 36, 0.12)",
  },
  calm: {
    bgObsidian: "#181c22",
    bgSurface: "#20252d",
    bgCard: "#252b35",
    ivoryPrimary: "#eef1f6",
    ivorySecondary: "#c3cbd6",
    ivoryMuted: "#9aa5b4",
    goldBrushed: "#d2b46d",
    goldChampagne: "#c5a864",
    goldSoft: "rgba(210, 180, 109, 0.14)",
    borderHairline: "rgba(197, 168, 100, 0.18)",
    borderHairlineStrong: "rgba(210, 180, 109, 0.42)",
    daifText: "#fbbf24",
    daifBorder: "rgba(251, 191, 36, 0.55)",
    daifSoft: "rgba(251, 191, 36, 0.12)",
  },
  fajr: {
    bgObsidian: "#0b1120",
    bgSurface: "#111a2e",
    bgCard: "#16223b",
    ivoryPrimary: "#f1f5f9",
    ivorySecondary: "#cbd5e1",
    ivoryMuted: "#94a3b8",
    goldBrushed: "#f59e0b",
    goldChampagne: "#fbbf24",
    goldSoft: "rgba(245, 158, 11, 0.14)",
    borderHairline: "rgba(251, 191, 36, 0.2)",
    borderHairlineStrong: "rgba(245, 158, 11, 0.45)",
    daifText: "#fbbf24",
    daifBorder: "rgba(251, 191, 36, 0.55)",
    daifSoft: "rgba(251, 191, 36, 0.12)",
  },
  ivory: {
    bgObsidian: "#faf6ee",
    bgSurface: "#f4eee1",
    bgCard: "#ffffff",
    ivoryPrimary: "#1f1b16",
    ivorySecondary: "#453e34",
    ivoryMuted: "#574f43",
    goldBrushed: "#7a5a10",
    goldChampagne: "#6b4e0d",
    goldSoft: "rgba(122, 90, 16, 0.1)",
    borderHairline: "rgba(122, 90, 16, 0.2)",
    borderHairlineStrong: "rgba(122, 90, 16, 0.42)",
    daifText: "#92400e",
    daifBorder: "rgba(146, 64, 14, 0.48)",
    daifSoft: "rgba(146, 64, 14, 0.1)",
  },
  burgundy: {
    bgObsidian: "#19090e",
    bgSurface: "#200d13",
    bgCard: "#261017",
    ivoryPrimary: "#faf3ee",
    ivorySecondary: "#dfd0cb",
    ivoryMuted: "#c2a6ad",
    goldBrushed: "#d9b166",
    goldChampagne: "#e3c282",
    goldSoft: "rgba(217, 177, 102, 0.14)",
    borderHairline: "rgba(217, 177, 102, 0.2)",
    borderHairlineStrong: "rgba(217, 177, 102, 0.44)",
    daifText: "#fcd34d",
    daifBorder: "rgba(252, 211, 77, 0.52)",
    daifSoft: "rgba(252, 211, 77, 0.12)",
  },
  espresso: {
    bgObsidian: "#140e0b",
    bgSurface: "#1a120e",
    bgCard: "#201712",
    ivoryPrimary: "#f5ece2",
    ivorySecondary: "#d7c9bd",
    ivoryMuted: "#b5a397",
    goldBrushed: "#c88a55",
    goldChampagne: "#d69f6e",
    goldSoft: "rgba(200, 138, 85, 0.14)",
    borderHairline: "rgba(200, 138, 85, 0.22)",
    borderHairlineStrong: "rgba(200, 138, 85, 0.46)",
    daifText: "#fbbf24",
    daifBorder: "rgba(251, 191, 36, 0.52)",
    daifSoft: "rgba(251, 191, 36, 0.12)",
  },
  navy: {
    bgObsidian: "#09111e",
    bgSurface: "#0d1626",
    bgCard: "#101b2e",
    ivoryPrimary: "#f1f5f9",
    ivorySecondary: "#cbd5e1",
    ivoryMuted: "#94a3b8",
    goldBrushed: "#e2c792",
    goldChampagne: "#ebd5a9",
    goldSoft: "rgba(226, 199, 146, 0.14)",
    borderHairline: "rgba(226, 199, 146, 0.2)",
    borderHairlineStrong: "rgba(226, 199, 146, 0.44)",
    daifText: "#fbbf24",
    daifBorder: "rgba(251, 191, 36, 0.52)",
    daifSoft: "rgba(251, 191, 36, 0.12)",
  },
  plum: {
    bgObsidian: "#130d18",
    bgSurface: "#19111f",
    bgCard: "#1e1526",
    ivoryPrimary: "#f9f2f0",
    ivorySecondary: "#dacdd2",
    ivoryMuted: "#b8a8b4",
    goldBrushed: "#e0a899",
    goldChampagne: "#eabbb0",
    goldSoft: "rgba(224, 168, 153, 0.14)",
    borderHairline: "rgba(224, 168, 153, 0.2)",
    borderHairlineStrong: "rgba(224, 168, 153, 0.44)",
    daifText: "#fcd34d",
    daifBorder: "rgba(252, 211, 77, 0.52)",
    daifSoft: "rgba(252, 211, 77, 0.12)",
  },
  emerald: {
    bgObsidian: "#061a14",
    bgSurface: "#0a211a",
    bgCard: "#0d2820",
    ivoryPrimary: "#f7f3e8",
    ivorySecondary: "#d2dad0",
    ivoryMuted: "#a8beb4",
    goldBrushed: "#c9a254",
    goldChampagne: "#d7b670",
    goldSoft: "rgba(201, 162, 84, 0.14)",
    borderHairline: "rgba(201, 162, 84, 0.22)",
    borderHairlineStrong: "rgba(201, 162, 84, 0.46)",
    daifText: "#fbbf24",
    daifBorder: "rgba(251, 191, 36, 0.52)",
    daifSoft: "rgba(251, 191, 36, 0.12)",
  },
};

export function getShareCardPalette(theme?: ThemeId): ShareCardPalette {
  return SHARE_CARD_PALETTES[theme ?? storedTheme()] ?? SHARE_CARD_PALETTES.obsidian;
}

export const SHARE_CARD_COLORS = SHARE_CARD_PALETTES.obsidian;

const SERIF = `"Cormorant Garamond", "Playfair Display", Georgia, "Times New Roman", serif`;
const SANS = `"Inter", "Vazirmatn", "Noto Sans", "Noto Sans Arabic", "Noto Sans Bengali", "Hind Siliguri", -apple-system, "Segoe UI", sans-serif`;
export function isRtlText(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}
const ARABIC = `"Amiri Quran", "Scheherazade New", "Amiri", "Noto Naskh Arabic", serif`;

/** Minimal structural type so tests can pass a mock measuring context. */
export interface MeasureContext {
  font?: string;
  measureText(text: string): { width: number };
}

/**
 * Shorten `text` to at most `maxChars` characters (ellipsis included),
 * preferring a word boundary and normalising whitespace.
 */
export function excerpt(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (maxChars <= 0) return "";
  if (normalized.length <= maxChars) return normalized;
  if (maxChars === 1) return "…";

  const limit = maxChars - 1; // room for the ellipsis
  const slice = normalized.slice(0, limit);
  const lastSpace = slice.lastIndexOf(" ");
  // Prefer the word boundary unless it would throw away most of the budget
  // (e.g. a short first word followed by one very long word).
  const cut =
    lastSpace >= limit * 0.4 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s,;:·—-]+$/u, "")}…`;
}

function breakLongWord(
  ctx: MeasureContext,
  word: string,
  maxWidth: number,
): string[] {
  const chunks: string[] = [];
  let chunk = "";
  for (const ch of Array.from(word)) {
    if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
      chunks.push(chunk);
      chunk = ch;
    } else {
      chunk += ch;
    }
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

/**
 * Greedy word-wrap. Honours explicit newlines (blank lines are kept),
 * collapses runs of spaces, and hard-breaks single words wider than
 * `maxWidth`. Returns [] for empty text or a non-positive width.
 */
export function wrapText(
  ctx: MeasureContext,
  text: string,
  maxWidth: number,
): string[] {
  if (maxWidth <= 0 || !text.trim()) return [];

  const lines: string[] = [];
  for (const paragraph of text.trim().split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    const flush = () => {
      if (line) lines.push(line);
      line = "";
    };
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      flush();
      if (ctx.measureText(word).width <= maxWidth) {
        line = word;
      } else {
        const chunks = breakLongWord(ctx, word, maxWidth);
        lines.push(...chunks.slice(0, -1));
        line = chunks[chunks.length - 1] ?? "";
      }
    }
    flush();
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/* Canvas drawing                                                      */
/* ------------------------------------------------------------------ */

const CONTENT_X = 110;
const CONTENT_WIDTH = SHARE_CARD_WIDTH - CONTENT_X * 2; // 860
const CENTER_X = SHARE_CARD_WIDTH / 2;
const BADGES_BOTTOM = 1132;
const FOOTER_BASELINE = 1264;

export interface ShareCardLayout {
  titleSize: number; titleLines: string[];
  referenceSize: number; referenceLines: string[];
  arabicSize: number; arabicLines: string[];
  bodySize: number; bodyLines: string[];
  bodyLineHeight: number; arabicLineHeight: number;
  totalHeight: number; fits: boolean;
}

/**
 * Plan the card text WITHOUT truncating Arabic or body: font sizes shrink
 * step by step until the full text fits above the badges. Ellipsis
 * truncation of scripture/translation is never acceptable on a share card.
 */
export function planShareCardLayout(
  ctx: MeasureContext,
  entry: ShareCardEntry,
  badgesHeight: number,
): ShareCardLayout {
  const badgesTop = BADGES_BOTTOM - badgesHeight;
  const available = badgesTop - 40 - 248; // body must end above badges
  const steps: { title: number; arabic: number; body: number }[] = [
    { title: 72, arabic: 66, body: 37 },
    { title: 66, arabic: 60, body: 34 },
    { title: 60, arabic: 54, body: 31 },
    { title: 56, arabic: 48, body: 28 },
    { title: 52, arabic: 44, body: 26 },
    { title: 48, arabic: 40, body: 24 },
    { title: 46, arabic: 36, body: 22 },
    { title: 44, arabic: 33, body: 20 },
    { title: 42, arabic: 30, body: 18 },
    { title: 40, arabic: 27, body: 16 },
    { title: 38, arabic: 24, body: 14 },
  ];
  let last: ShareCardLayout | null = null;
  for (const step of steps) {
    ctx.font = `600 ${step.title}px ${SERIF}`;
    const titleLines = wrapText(ctx, entry.title.trim(), CONTENT_WIDTH);
    ctx.font = `italic 500 34px ${SERIF}`;
    const referenceLines = wrapText(ctx, entry.reference.trim(), CONTENT_WIDTH);
    const arabic = entry.arabic?.trim() ?? "";
    ctx.font = `${step.arabic}px ${ARABIC}`;
    const arabicLines = arabic ? wrapText(ctx, arabic, CONTENT_WIDTH) : [];
    ctx.font = `400 ${step.body}px ${SERIF}`;
    const bodyLines = wrapText(ctx, entry.body.trim(), CONTENT_WIDTH - 40);
    const arabicLineHeight = step.arabic * 1.75;
    const bodyLineHeight = step.body * 1.5;
    const totalHeight =
      titleLines.length * step.title * 1.14 + 22 +
      referenceLines.length * 34 * 1.25 + 30 + 34 +
      (arabicLines.length ? arabicLines.length * arabicLineHeight + 16 + 40 : 0) +
      bodyLines.length * bodyLineHeight;
    last = {
      titleSize: step.title, titleLines,
      referenceSize: 34, referenceLines,
      arabicSize: step.arabic, arabicLines,
      bodySize: step.body, bodyLines,
      bodyLineHeight, arabicLineHeight,
      totalHeight, fits: totalHeight <= available,
    };
    if (last.fits) return last;
  }
  return last as ShareCardLayout;
}

/** Eight-pointed star (two squares, one rotated 45°) — the card motif. */
function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  stroke: string,
  lineWidth: number,
  fill?: string,
) {
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  if (fill) ctx.fillStyle = fill;
  for (const rotation of [0, Math.PI / 4]) {
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const angle = rotation + (i * Math.PI) / 2 + Math.PI / 4;
      const x = cx + radius * Math.cos(angle);
      const y = cy + radius * Math.sin(angle);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    if (fill) ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawDivider(ctx: CanvasRenderingContext2D, y: number, halfWidth = 190, c: ShareCardPalette = SHARE_CARD_COLORS) {
  ctx.save();
  ctx.strokeStyle = c.borderHairlineStrong;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(CENTER_X - halfWidth, y);
  ctx.lineTo(CENTER_X - 22, y);
  ctx.moveTo(CENTER_X + 22, y);
  ctx.lineTo(CENTER_X + halfWidth, y);
  ctx.stroke();
  // Centre diamond.
  ctx.fillStyle = c.goldBrushed;
  ctx.beginPath();
  ctx.moveTo(CENTER_X, y - 8);
  ctx.lineTo(CENTER_X + 8, y);
  ctx.lineTo(CENTER_X, y + 8);
  ctx.lineTo(CENTER_X - 8, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

interface BadgePill {
  label: string;
  width: number;
}

/** Lay badges out in centred rows (max 3); over-wide labels are ellipsised. */
function layoutBadges(
  ctx: CanvasRenderingContext2D,
  badges: string[],
): BadgePill[][] {
  const font = `600 26px ${SANS}`;
  ctx.font = font;
  const rows: BadgePill[][] = [];
  let row: BadgePill[] = [];
  let rowWidth = 0;
  const gap = 16;

  for (const raw of badges) {
    let label = excerpt(raw.trim().toUpperCase(), 40);
    if (!label) continue;
    while (label.length > 1 && ctx.measureText(label).width + 48 > CONTENT_WIDTH) {
      label = `${label.slice(0, -2).trimEnd()}…`;
    }
    const width = ctx.measureText(label).width + 48;
    if (row.length && rowWidth + gap + width > CONTENT_WIDTH) {
      rows.push(row);
      if (rows.length >= 3) return rows;
      row = [];
      rowWidth = 0;
    }
    rowWidth += (row.length ? gap : 0) + width;
    row.push({ label, width });
  }
  if (row.length && rows.length < 3) rows.push(row);
  return rows;
}

async function loadFonts(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  const loads = [
    `600 64px "Cormorant Garamond"`,
    `italic 500 34px "Cormorant Garamond"`,
    `64px "Amiri Quran"`,
    `600 26px "Inter"`,
  ].map((spec) => document.fonts.load(spec).catch(() => []));
  // Never let a slow/blocked font stall the share; serif fallback is fine.
  await Promise.race([
    Promise.all(loads),
    new Promise((resolve) => setTimeout(resolve, 1200)),
  ]);
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Share card rendering produced no image."));
      }, "image/png");
      return;
    }
    // Fallback for engines without toBlob.
    try {
      const base64 = canvas.toDataURL("image/png").split(",")[1] ?? "";
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      resolve(new Blob([bytes], { type: "image/png" }));
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * Render the entry as a 1080×1350 matte-gold share card PNG.
 * Long titles/Arabic/body text shrink until the FULL text fits;
 * scripture and translation are never truncated with an ellipsis.
 */
export async function renderShareCardPng(entry: ShareCardEntry, theme?: ThemeId): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("Share card rendering requires a browser canvas.");
  }
  await loadFonts();

  const canvas = document.createElement("canvas");
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not available in this browser.");

  const c = getShareCardPalette(theme);

  /* Background: obsidian gradient + a soft gold glow behind the header. */
  const bg = ctx.createLinearGradient(0, 0, 0, SHARE_CARD_HEIGHT);
  bg.addColorStop(0, c.bgCard);
  bg.addColorStop(0.45, c.bgSurface);
  bg.addColorStop(1, c.bgObsidian);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);

  const glow = ctx.createRadialGradient(CENTER_X, 150, 40, CENTER_X, 150, 560);
  glow.addColorStop(0, "rgba(212, 175, 55, 0.16)");
  glow.addColorStop(1, "rgba(212, 175, 55, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, 720);

  // Faint watermark star, kept well behind the text.
  drawStar(ctx, CENTER_X, 700, 330, "rgba(212, 175, 55, 0.05)", 2);

  /* Double gold border with corner stars. */
  ctx.strokeStyle = c.borderHairlineStrong;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(34, 34, SHARE_CARD_WIDTH - 68, SHARE_CARD_HEIGHT - 68);
  ctx.strokeStyle = c.borderHairline;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(50, 50, SHARE_CARD_WIDTH - 100, SHARE_CARD_HEIGHT - 100);
  for (const [x, y] of [
    [50, 50],
    [SHARE_CARD_WIDTH - 50, 50],
    [50, SHARE_CARD_HEIGHT - 50],
    [SHARE_CARD_WIDTH - 50, SHARE_CARD_HEIGHT - 50],
  ] as const) {
    ctx.fillStyle = c.bgObsidian;
    ctx.beginPath();
    ctx.arc(x, y, 20, 0, Math.PI * 2);
    ctx.fill();
    drawStar(ctx, x, y, 15, c.goldChampagne, 1.8, c.goldSoft);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  /* Header motif + eyebrow. */
  drawStar(ctx, CENTER_X, 128, 36, c.goldBrushed, 2.5, c.goldSoft);
  ctx.fillStyle = c.goldBrushed;
  ctx.beginPath();
  ctx.arc(CENTER_X, 128, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `600 27px ${SANS}`;
  ctx.fillStyle = c.goldChampagne;
  ctx.fillText("A Y A T   &   S C I E N C E", CENTER_X, 212);

  /* Badges are laid out first so the body knows where it must stop. */
  const badgeRows = layoutBadges(ctx, entry.badges ?? []);
  const badgeHeight = badgeRows.length
    ? badgeRows.length * 52 + (badgeRows.length - 1) * 16
    : 0;
  const badgesTop = BADGES_BOTTOM - badgeHeight;

  /* Full-text layout: sizes shrink until everything fits, never truncated. */
  const plan = planShareCardLayout(ctx, entry, badgeHeight);
  let cursor = 248;
  ctx.font = `600 ${plan.titleSize}px ${SERIF}`;
  ctx.fillStyle = c.ivoryPrimary;
  const titleLineHeight = plan.titleSize * 1.14;
  plan.titleLines.forEach((line, i) => {
    ctx.direction = isRtlText(line) ? "rtl" : "ltr";
    ctx.fillText(line, CENTER_X, cursor + plan.titleSize * 0.92 + i * titleLineHeight);
  });
  ctx.direction = "ltr";
  cursor += plan.titleLines.length * titleLineHeight + 22;

  ctx.font = `italic 500 ${plan.referenceSize}px ${SERIF}`;
  ctx.fillStyle = c.goldChampagne;
  const referenceLineHeight = plan.referenceSize * 1.25;
  plan.referenceLines.forEach((line, i) => {
    ctx.direction = isRtlText(line) ? "rtl" : "ltr";
    ctx.fillText(line, CENTER_X, cursor + plan.referenceSize * 0.92 + i * referenceLineHeight);
  });
  ctx.direction = "ltr";
  cursor += plan.referenceLines.length * referenceLineHeight + 30;
  drawDivider(ctx, cursor, 190, c);
  cursor += 34;

  if (plan.arabicLines.length) {
    ctx.font = `${plan.arabicSize}px ${ARABIC}`;
    ctx.fillStyle = c.ivoryPrimary;
    ctx.direction = "rtl";
    plan.arabicLines.forEach((line, i) => {
      ctx.fillText(line, CENTER_X, cursor + plan.arabicSize * 1.18 + i * plan.arabicLineHeight);
    });
    ctx.direction = "ltr";
    cursor += plan.arabicLines.length * plan.arabicLineHeight + 16;
    drawDivider(ctx, cursor, 130, c);
    cursor += 40;
  }

  const bodyTop = cursor;
  const bodyBottom = badgesTop - 40;
  ctx.font = `400 ${plan.bodySize}px ${SERIF}`;
  ctx.fillStyle = c.ivorySecondary;
  const bodyHeight = plan.bodyLines.length * plan.bodyLineHeight;
  const bodyStart = bodyTop + Math.max(0, (bodyBottom - bodyTop - bodyHeight) * 0.38);
  plan.bodyLines.forEach((line, i) => {
    ctx.direction = isRtlText(line) ? "rtl" : "ltr";
    ctx.fillText(line, CENTER_X, bodyStart + plan.bodySize + i * plan.bodyLineHeight);
  });
  ctx.direction = "ltr";

  /* Strength / tier badges. */
  ctx.font = `600 26px ${SANS}`;
  badgeRows.forEach((row, rowIndex) => {
    const rowWidth =
      row.reduce((sum, pill) => sum + pill.width, 0) + (row.length - 1) * 16;
    let x = CENTER_X - rowWidth / 2;
    const y = badgesTop + rowIndex * (52 + 16);
    for (const pill of row) {
      const isDaif = /da['’]?if|ضعيف|দুর্বল|ضعیف|弱|弱い/i.test(pill.label);
      roundedRectPath(ctx, x, y, pill.width, 52, 26);
      ctx.fillStyle = isDaif ? c.daifSoft : c.goldSoft;
      ctx.fill();
      ctx.strokeStyle = isDaif ? c.daifBorder : c.borderHairlineStrong;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = isDaif ? c.daifText : c.ivoryPrimary;
      ctx.fillText(pill.label, x + pill.width / 2, y + 35);
      x += pill.width + 16;
    }
  });

  /* Scope line + Footer (safe-margin wrapped for WhatsApp 4:5 preview). */
  const scope = (entry.scopeLine ?? "Parallel for reflection — not scientific proof.").trim();
  if (scope) {
    ctx.font = `500 22px ${SANS}`;
    ctx.fillStyle = c.goldChampagne;
    const scopeLines = wrapText(ctx, scope, 860).slice(0, 2);
    const scopeY = scopeLines.length > 1 ? 1168 : 1184;
    scopeLines.forEach((line, i) => {
      ctx.direction = isRtlText(line) ? "rtl" : "ltr";
      ctx.fillText(line, CENTER_X, scopeY + i * 26);
    });
    ctx.direction = "ltr";
  }
  // Correction contact resolved by user: GitHub Issues.
  drawDivider(ctx, FOOTER_BASELINE - 48, 150, c);
  ctx.font = `500 26px ${SERIF}`;
  ctx.fillStyle = c.ivoryMuted;
  ctx.fillText(`Ayat & Science — ${shareCardHost()}`, CENTER_X, FOOTER_BASELINE - 14);
  ctx.font = `500 20px ${SANS}`;
  ctx.fillText("github.com/kmmohaimenulhaque-code/sci-qh/issues", CENTER_X, FOOTER_BASELINE + 14);

  return canvasToPngBlob(canvas);
}

export type SaveImageResult =
  | { status: "shared" }
  | { status: "cancelled" }
  | { status: "downloaded" }
  | { status: "fallback-preview"; previewUrl: string; fileName: string };

export function canShareImageFiles(nav: Pick<Navigator, "share" | "canShare"> | undefined = typeof navigator !== "undefined" ? navigator : undefined): boolean {
  if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") return false;
  try {
    const probe = typeof File !== "undefined" ? new File([""], "share-card.png", { type: "image/png" }) : (new Blob([""], { type: "image/png" }) as unknown as File);
    return nav.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export function isMobileOrTouchDevice(): boolean {
  if (typeof navigator === "undefined" && typeof window === "undefined") return false;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  if (/Android|iPhone|iPad|iPod|Mobile|wv|WebView/i.test(ua)) return true;
  try {
    if (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches) return true;
  } catch { /* ignore */ }
  return typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 1;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== "undefined") {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("Could not read image blob"));
      };
      reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
      reader.readAsDataURL(blob);
      return;
    }
    blob.arrayBuffer().then((buf) => {
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const b64 = typeof btoa === "function" ? btoa(bin) : Buffer.from(bytes).toString("base64");
      resolve(`data:${blob.type || "image/png"};base64,${b64}`);
    }, reject);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, payload = ""] = dataUrl.split(",");
  const mimeMatch = /data:([^;]+)/.exec(header);
  const mime = mimeMatch ? mimeMatch[1] : "image/png";
  const bin = atob(payload);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export interface SaveImageDeps {
  nav?: Pick<Navigator, "share" | "canShare" | "userAgent" | "maxTouchPoints">;
  isMobile?: () => boolean;
  openWindow?: (url: string, target?: string, features?: string) => unknown;
  triggerDesktopDownload?: (blob: Blob, fileName: string) => void;
}

function defaultDesktopDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Cross-platform image saver:
 * 1. Native Web Share sheet with file when supported.
 * 2. On mobile/touch/WebView where <a download> is ignored, opens a data URL tab
 *    AND returns { status: "fallback-preview", previewUrl } for an inline long-press modal.
 * 3. On desktop, triggers <a download>.
 */
export async function saveImageBlob(
  blob: Blob,
  fileName: string,
  shareMeta?: { title?: string; text?: string },
  deps: SaveImageDeps = {},
): Promise<SaveImageResult> {
  if (!blob || blob.size === 0) {
    throw new Error("Empty image blob");
  }
  const nav = deps.nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
  if (canShareImageFiles(nav) && nav?.share) {
    const file = typeof File !== "undefined" ? new File([blob], fileName, { type: blob.type || "image/png" }) : (blob as unknown as File);
    try {
      await nav.share({
        files: [file],
        title: shareMeta?.title,
        text: shareMeta?.text,
      });
      return { status: "shared" };
    } catch (err) {
      const name = err && typeof err === "object" && "name" in err ? (err as { name: string }).name : "";
      if (name === "AbortError") {
        return { status: "cancelled" };
      }
      // Other share failures fall through to mobile preview or desktop download
    }
  }

  const mobile = deps.isMobile ? deps.isMobile() : isMobileOrTouchDevice();
  if (mobile) {
    const previewUrl = await blobToDataUrl(blob);
    const openWin = deps.openWindow ?? (typeof window !== "undefined" ? window.open.bind(window) : undefined);
    try {
      openWin?.(previewUrl, "_blank", "noopener");
    } catch {
      /* popup blockers are fine — inline preview modal still lets the user long-press */
    }
    return { status: "fallback-preview", previewUrl, fileName };
  }

  const dl = deps.triggerDesktopDownload ?? defaultDesktopDownload;
  dl(blob, fileName);
  return { status: "downloaded" };
}
