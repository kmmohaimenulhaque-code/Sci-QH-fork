// Sci-QH — Quran Foundation Content API confidential backend proxy.
// Plain JS, zero dependencies, global fetch (Node 18+ / Vercel Functions).
//
// Why a proxy: Quran Foundation Content APIs are server-side only for
// confidential (backend) clients. The client_secret must NEVER ship in the
// browser/mobile/desktop bundle. This function holds it (env only), mints an
// OAuth2 client_credentials token, and returns normalized verses.
//
// Security & Abuse Controls:
//   - Server-only secrets: QF_CLIENT_ID / QF_CLIENT_SECRET / QF_ENV read from process.env.
//   - Never returns or logs secrets, tokens, or Authorization/x-auth-token headers.
//   - Strict route allowlist (status, verses, sync) + strict integer/key validation (no SSRF).
//   - Read-only CORS (Access-Control-Allow-Origin: *) for Tauri desktop/Android webviews
//     (origins vary: tauri://localhost, http://tauri.localhost, https://tauri.localhost).
//     CORS is NOT authentication — the endpoint allowlist, param validation, timeouts,
//     caching, and per-IP rate limiter are the abuse controls.
//   - Rate limit: in-memory per-IP window (best-effort per warm Vercel serverless instance;
//     not shared across cold/concurrent instances without an external store like Upstash/KV).

import { createHash } from "node:crypto";

const GRANULAR_SCOPES = [
  "content.quran.read",
  "content.translations.read",
  "content.metadata.read",
].join(" ");

const ENVS = {
  production: {
    authBase: "https://oauth2.quran.foundation",
    apiBase: "https://apis.quran.foundation/content/api/v4",
  },
  prelive: {
    authBase: "https://prelive-oauth2.quran.foundation",
    apiBase: "https://apis-prelive.quran.foundation/content/api/v4",
  },
};

const CACHE_CONTROL =
  "public, s-maxage=604800, stale-while-revalidate=86400"; // 7-day sync cadence

const UPSTREAM_TIMEOUT_MS = 10_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;

const SUPPORTED_LANGS = [
  "en", "fr", "ar", "fa", "es", "pt", "de", "ru", "zh", "hi", "ur", "bn", "id", "ja",
];

const CANDIDATE_TRANSLATION_IDS = {
  en: "20", // Saheeh International (verified)
  fr: "31",
  ar: "91",
  fa: "29",
  es: "83",
  pt: "43",
  de: "27",
  ru: "45",
  zh: "56",
  hi: "122",
  ur: "97",
  bn: "161",
  id: "33",
  ja: "35",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, If-None-Match",
  "Access-Control-Expose-Headers": "ETag",
};

function config() {
  const clientId = (process.env.QF_CLIENT_ID || "").trim();
  const clientSecret = (process.env.QF_CLIENT_SECRET || "").trim();
  const envName = (process.env.QF_ENV || "prelive").toLowerCase();
  const environment = envName === "production" ? "production" : "prelive";
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
    environment,
    ...ENVS[environment],
    translationOverrides: Object.fromEntries(
      SUPPORTED_LANGS.map((l) => [l, process.env[`QF_TRANSLATION_${l.toUpperCase()}`] || ""]),
    ),
  };
}

// ---- token cache (module scope; survives warm invocations) ----
let tokenCache = { token: null, expiresAt: 0, scopeMode: null };
const translationCache = new Map();
// Best-effort per-instance IP rate limit buckets.
const ipBuckets = new Map();

export function _resetProxyStateForTests() {
  tokenCache = { token: null, expiresAt: 0, scopeMode: null };
  translationCache.clear();
  ipBuckets.clear();
}

function getClientIp(req) {
  const fwd = req.headers?.["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) return fwd.split(",")[0].trim();
  const real = req.headers?.["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();
  return req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(ip, now = Date.now()) {
  if (ipBuckets.size > 2000) {
    for (const [k, b] of ipBuckets.entries()) {
      if (now >= b.resetAt) ipBuckets.delete(k);
    }
  }
  let bucket = ipBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    ipBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RATE_LIMIT_MAX) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithTimeoutAndBackoff(url, init = {}, retries = 2) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS) : null;
    try {
      const res = await fetch(url, {
        ...init,
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (res.status !== 429 || attempt >= retries) return res;
      const retryAfter = Number(res.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 5000)
        : Math.min(500 * 2 ** attempt, 5000);
      await sleep(waitMs);
    } catch (err) {
      if (err && err.name === "AbortError") {
        const timeoutErr = new Error("qf_upstream_timeout");
        timeoutErr.code = "qf_upstream_timeout";
        throw timeoutErr;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

async function requestToken(cfg, scope) {
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  const res = await fetchWithTimeoutAndBackoff(`${cfg.authBase}/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({ grant_type: "client_credentials", scope }),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function getToken(cfg) {
  if (tokenCache.token && Date.now() < tokenCache.expiresAt - 30_000) {
    return tokenCache.token;
  }
  const modes = tokenCache.scopeMode
    ? [tokenCache.scopeMode]
    : [GRANULAR_SCOPES, "content.quran.read", "content"];
  let lastError = null;
  for (const scope of modes) {
    const { res, data } = await requestToken(cfg, scope);
    if (res.ok && data.access_token) {
      tokenCache = {
        token: data.access_token,
        expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
        scopeMode: scope,
      };
      return tokenCache.token;
    }
    lastError = { status: res.status, error: data.error || "token_request_failed" };
    if (data.error !== "invalid_scope") break;
  }
  const err = new Error("qf_token_failed");
  err.code = "qf_token_failed";
  err.upstreamStatus = lastError?.status;
  err.upstreamError = lastError?.error;
  throw err;
}

async function qfGet(cfg, path) {
  const token = await getToken(cfg);
  const res = await fetchWithTimeoutAndBackoff(`${cfg.apiBase}${path}`, {
    headers: {
      "x-auth-token": token,
      "x-client-id": cfg.clientId,
      Accept: "application/json",
    },
  });
  if (res.status === 401) tokenCache = { token: null, expiresAt: 0, scopeMode: tokenCache.scopeMode };
  return res;
}

async function resolveTranslation(cfg, lang) {
  const pinned = cfg.translationOverrides[lang];
  if (pinned) return { id: pinned, translationLang: lang, fallback: false };
  if (lang === "en") {
    return { id: CANDIDATE_TRANSLATION_IDS.en, translationLang: "en", fallback: false };
  }
  const cached = translationCache.get(lang);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.id
      ? { id: cached.id, translationLang: lang, fallback: false }
      : englishFallback();
  }
  let id = null;
  try {
    const res = await qfGet(cfg, `/resources/translations?language=${lang}`);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const list = Array.isArray(data.translations)
        ? data.translations
        : Array.isArray(data.data) ? data.data : [];
      const ids = list
        .map((entry) => (entry && entry.id != null ? String(entry.id) : null))
        .filter(Boolean);
      const candidate = CANDIDATE_TRANSLATION_IDS[lang];
      id = candidate && ids.includes(candidate) ? candidate : ids[0] ?? null;
    }
  } catch {
    id = null;
  }
  translationCache.set(lang, {
    id,
    expiresAt: Date.now() + (id ? 24 : 1) * 3600 * 1000,
  });
  return id ? { id, translationLang: lang, fallback: false } : englishFallback();
}

function englishFallback() {
  return { id: CANDIDATE_TRANSLATION_IDS.en, translationLang: "en", fallback: true };
}

function stripHtml(text) {
  return String(text || "")
    .replace(/<sup[^>]*>.*?<\/sup>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeVerse(v, lang) {
  const [surah, ayah] = String(v.verse_key || "").split(":").map(Number);
  const translation = Array.isArray(v.translations) && v.translations[0]
    ? stripHtml(v.translations[0].text)
    : "";
  return {
    surah: surah || v.chapter_id || null,
    ayah: ayah || v.verse_number || null,
    arabic: v.text_uthmani || "",
    translation,
    lang,
  };
}

async function fetchRange(cfg, surah, from, to, resolved) {
  const translationId = resolved.id;
  const lang = resolved.translationLang;
  const params = new URLSearchParams({
    from: `${surah}:${from}`,
    to: `${surah}:${to}`,
    fields: "text_uthmani",
    per_page: String(Math.min(to - from + 1, 300)),
  });
  if (translationId) params.set("translations", translationId);
  let res = await qfGet(cfg, `/verses/by_range?${params}`);
  if (!res.ok && (res.status === 400 || res.status === 404)) {
    const p2 = new URLSearchParams({
      fields: "text_uthmani",
      per_page: "300",
      page: "1",
    });
    if (translationId) p2.set("translations", translationId);
    res = await qfGet(cfg, `/verses/by_chapter/${surah}?${p2}`);
    if (!res.ok) return { res, verses: null };
    const data = await res.json().catch(() => ({}));
    const all = (data.verses || []).map((v) => normalizeVerse(v, lang));
    return { res, verses: all.filter((v) => v.ayah >= from && v.ayah <= to) };
  }
  if (!res.ok) return { res, verses: null };
  const data = await res.json().catch(() => ({}));
  return { res, verses: (data.verses || []).map((v) => normalizeVerse(v, lang)) };
}

function setCorsHeaders(res) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v);
}

function sendJson(res, status, body, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  setCorsHeaders(res);
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

function redactErrorText(err) {
  const raw = String(err?.code || err?.message || "unknown");
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]");
}

const isIntIn = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const FORBIDDEN_SSRF_PARAMS = ["url", "target", "endpoint", "host", "redirect", "proxy"];

export default async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method !== "GET") {
    return sendJson(res, 405, {
      error: "method_not_allowed",
      code: "method_not_allowed",
      status: 405,
      message: "Only GET and OPTIONS are allowed.",
    });
  }

  const rl = checkRateLimit(getClientIp(req));
  if (!rl.allowed) {
    return sendJson(res, 429, {
      error: "rate_limited",
      code: "rate_limited",
      status: 429,
      message: "Too many requests; please retry shortly.",
    }, { "Retry-After": String(rl.retryAfterSec), "Cache-Control": "no-store" });
  }

  const cfg = config();
  const url = new URL(req.url, "http://localhost");
  const route = url.pathname.replace(/^\/api\/quran\/?/, "").replace(/\/$/, "");

  for (const forbidden of FORBIDDEN_SSRF_PARAMS) {
    if (url.searchParams.has(forbidden)) {
      return sendJson(res, 400, {
        error: "invalid_params",
        code: "forbidden_param",
        status: 400,
        message: `Unsupported parameter: ${forbidden}`,
      }, { "Cache-Control": "no-store" });
    }
  }

  if (route === "status" || route === "") {
    return sendJson(res, 200, {
      configured: cfg.configured,
      environment: cfg.configured ? cfg.environment : "unconfigured",
      surahScope: cfg.configured
        ? (cfg.environment === "production" ? "114 surahs" : "2 surahs (prelive)")
        : "unconfigured",
      cachePolicy: CACHE_CONTROL,
      supportedLanguages: SUPPORTED_LANGS,
    }, { "Cache-Control": "no-store" });
  }

  if (route !== "verses" && route !== "sync") {
    return sendJson(res, 404, {
      error: "not_found",
      code: "not_found",
      status: 404,
      message: `Unknown route: ${route}`,
    }, { "Cache-Control": "no-store" });
  }

  if (!cfg.configured) {
    return sendJson(res, 503, {
      error: "qf_not_configured",
      code: "qf_not_configured",
      status: 503,
      message:
        "Quran Foundation credentials are not configured on the server " +
        "(QF_CLIENT_ID / QF_CLIENT_SECRET). Quran text is served only via " +
        "the Quran Foundation Content API; see README provisioning steps.",
      environment: "unconfigured",
    }, { "Cache-Control": "no-store" });
  }

  const requestedLang = (url.searchParams.get("lang") || "en").toLowerCase();
  const lang = SUPPORTED_LANGS.includes(requestedLang) ? requestedLang : "en";

  try {
    if (route === "verses") {
      const surah = Number(url.searchParams.get("surah"));
      const from = Number(url.searchParams.get("from"));
      const to = Number(url.searchParams.get("to") || from);
      if (!isIntIn(surah, 1, 114) || !isIntIn(from, 1, 286) ||
          !isIntIn(to, from, 286) || to - from > 50) {
        return sendJson(res, 400, {
          error: "invalid_params",
          code: "invalid_params",
          status: 400,
          message: "Expected surah 1-114, from>=1, to>=from, range <= 51 ayahs.",
        }, { "Cache-Control": "no-store" });
      }
      const resolved = await resolveTranslation(cfg, lang);
      const { res: upstream, verses } = await fetchRange(cfg, surah, from, to, resolved);
      if (!verses) {
        const status = upstream.status === 429 ? 429 : 502;
        return sendJson(res, status, {
          error: "qf_upstream_error",
          code: "qf_upstream_error",
          status,
          message: `Quran Foundation Content API returned HTTP ${upstream.status}.`,
          environment: cfg.environment,
        }, { "Cache-Control": "no-store" });
      }
      const body = {
        verses,
        lang,
        translationLang: resolved.translationLang,
        translationId: resolved.id,
        fallback: resolved.fallback,
        environment: cfg.environment,
      };
      const etag = `"${createHash("sha256").update(JSON.stringify(body)).digest("hex")}"`;
      if (req.headers["if-none-match"] === etag) {
        res.statusCode = 304;
        res.setHeader("ETag", etag);
        res.setHeader("Cache-Control", CACHE_CONTROL);
        return res.end();
      }
      return sendJson(res, 200, body, { "Cache-Control": CACHE_CONTROL, ETag: etag });
    }

    // route === "sync": verses-batch sync for the client's seed ayah set.
    const keysRaw = url.searchParams.get("keys") || "";
    const keys = keysRaw.split(",").map((k) => k.trim()).filter(Boolean);
    if (keys.length === 0 || keys.length > 300) {
      return sendJson(res, 400, {
        error: "invalid_params",
        code: "invalid_params",
        status: 400,
        message: "Expected ?keys=23:12,23:13,... (1-300 keys).",
      }, { "Cache-Control": "no-store" });
    }
    const parsed = [];
    for (const key of keys) {
      const m = /^(\d{1,3}):(\d{1,3})$/.exec(key);
      if (!m || !isIntIn(Number(m[1]), 1, 114) || !isIntIn(Number(m[2]), 1, 286)) {
        return sendJson(res, 400, {
          error: "invalid_params",
          code: "invalid_params",
          status: 400,
          message: `Invalid verse key: ${key}`,
        }, { "Cache-Control": "no-store" });
      }
      parsed.push({ surah: Number(m[1]), ayah: Number(m[2]) });
    }
    parsed.sort((a, b) => a.surah - b.surah || a.ayah - b.ayah);
    const groups = [];
    for (const p of parsed) {
      const last = groups[groups.length - 1];
      if (last && last.surah === p.surah && p.ayah <= last.to + 1) {
        last.to = Math.max(last.to, p.ayah);
      } else groups.push({ surah: p.surah, from: p.ayah, to: p.ayah });
    }
    const wanted = new Set(parsed.map((p) => `${p.surah}:${p.ayah}`));
    const resolved = await resolveTranslation(cfg, lang);
    const verses = [];
    for (const g of groups) {
      const { res: upstream, verses: got } = await fetchRange(cfg, g.surah, g.from, g.to, resolved);
      if (!got) {
        const status = upstream.status === 429 ? 429 : 502;
        return sendJson(res, status, {
          error: "qf_upstream_error",
          code: "qf_upstream_error",
          status,
          message: `Quran Foundation Content API returned HTTP ${upstream.status}.`,
          environment: cfg.environment,
        }, { "Cache-Control": "no-store" });
      }
      verses.push(...got.filter((v) => wanted.has(`${v.surah}:${v.ayah}`)));
    }
    const etag = `"${createHash("sha256")
      .update(JSON.stringify({ verses, lang, translationId: resolved.id, env: cfg.environment }))
      .digest("hex")}"`;
    if (req.headers["if-none-match"] === etag) {
      res.statusCode = 304;
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", CACHE_CONTROL);
      return res.end();
    }
    return sendJson(res, 200, {
      verses,
      etag,
      syncedAt: new Date().toISOString(),
      lang,
      translationLang: resolved.translationLang,
      translationId: resolved.id,
      fallback: resolved.fallback,
      environment: cfg.environment,
      mode: "verses-batch",
    }, { "Cache-Control": CACHE_CONTROL, ETag: etag });
  } catch (err) {
    const code = err?.code === "qf_upstream_timeout" ? "qf_upstream_timeout" : "qf_upstream_error";
    const status = code === "qf_upstream_timeout" ? 504 : 502;
    console.error("quran proxy error:", redactErrorText(err));
    return sendJson(res, status, {
      error: code,
      code,
      status,
      message: code === "qf_upstream_timeout"
        ? "Quran Foundation Content API timed out."
        : "Could not reach the Quran Foundation Content API.",
      upstreamStatus: err?.upstreamStatus || null,
      upstreamError: err?.upstreamError || null,
      environment: cfg.environment,
    }, { "Cache-Control": "no-store" });
  }
}
