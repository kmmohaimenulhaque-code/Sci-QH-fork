import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t, type LangCode } from "../lib/i18n";

export const APP_SPLASH_SEEN_KEY = "sci-qh-splash-seen";
export const APP_SPLASH_DURATION_MS = 2700;
export const APP_SPLASH_FADE_MS = 280;
export const APP_SPLASH_REDUCED_MS = 350;

export function shouldShowAppSplash(): boolean {
  try {
    return sessionStorage.getItem(APP_SPLASH_SEEN_KEY) !== "1";
  } catch {
    return false;
  }
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  } catch {
    return false;
  }
}

interface Props {
  lang: LangCode;
  onDone: () => void;
}

export function AppSplash({ lang, onDone }: Props) {
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const [fading, setFading] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dismissedRef = useRef(false);

  const dismiss = useCallback(
    (immediate = false) => {
      if (dismissedRef.current) return;
      dismissedRef.current = true;
      try {
        sessionStorage.setItem(APP_SPLASH_SEEN_KEY, "1");
      } catch {
        /* ignore */
      }
      if (immediate) {
        onDone();
        return;
      }
      setFading(true);
      window.setTimeout(onDone, APP_SPLASH_FADE_MS);
    },
    [onDone],
  );

  // Mark session seen immediately on mount so Browser Back / route changes never replay
  useEffect(() => {
    try {
      sessionStorage.setItem(APP_SPLASH_SEEN_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);

  // Keyboard skip (Esc, Enter, Space) without trapping focus
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        dismiss(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismiss]);

  // Animation loop (~2.7s + 280ms fade = ~3.0s max) or brief static frame for reduced-motion
  useEffect(() => {
    if (reduced) {
      const timer = window.setTimeout(() => dismiss(false), APP_SPLASH_REDUCED_MS);
      return () => window.clearTimeout(timer);
    }

    let elapsed = 0;
    let lastTs = performance.now();
    let raf = 0;
    let hidden = document.hidden;

    const onVis = () => {
      hidden = document.hidden;
      lastTs = performance.now();
    };
    document.addEventListener("visibilitychange", onVis);

    const tick = (now: number) => {
      if (dismissedRef.current) return;
      if (!hidden) {
        elapsed += Math.min(80, now - lastTs);
      }
      lastTs = now;

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = 320;
        const h = 210;
        if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          const splashStyles = getComputedStyle(document.documentElement);
          const splashBg = splashStyles.getPropertyValue("--bg-obsidian").trim() || "#0a0a0c";
          const splashAccent = splashStyles.getPropertyValue("--gold-brushed").trim() || "#d4af37";
          const splashText = splashStyles.getPropertyValue("--ivory-primary").trim() || "#f4ece0";
          ctx.fillStyle = splashBg;
          ctx.fillRect(0, 0, w, h);

          const cx = w / 2;
          const cy = h / 2;
          const p = Math.min(1, elapsed / APP_SPLASH_DURATION_MS);

          // Central obsidian-gold synapse core glow
          const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 34 + p * 34);
          glow.addColorStop(0, "rgba(245, 217, 126, 0.95)");
          glow.addColorStop(0.45, "rgba(212, 175, 55, 0.35)");
          glow.addColorStop(1, "rgba(212, 175, 55, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(cx, cy, 72, 0, Math.PI * 2);
          ctx.fill();

          // 12 primary axons + secondary synapse twigs
          const branchP = Math.max(0, Math.min(1, (elapsed - 180) / 1100));
          const bloomP = Math.max(0, Math.min(1, (elapsed - 950) / 1100));
          for (let i = 0; i < 12; i++) {
            const ang = (i / 12) * Math.PI * 2 - Math.PI / 2;
            const len = 62 * branchP;
            const ex = cx + Math.cos(ang) * len;
            const ey = cy + Math.sin(ang) * len;

            ctx.strokeStyle = i % 3 === 0 ? "rgba(94, 194, 214, 0.62)" : "rgba(212, 175, 55, 0.62)";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.quadraticCurveTo(
              cx + Math.cos(ang + 0.28) * len * 0.52,
              cy + Math.sin(ang + 0.28) * len * 0.52,
              ex,
              ey,
            );
            ctx.stroke();

            if (bloomP > 0) {
              ctx.fillStyle = i % 3 === 0 ? "#5ec2d6" : "#f5d97e";
              ctx.beginPath();
              ctx.arc(ex, ey, 3.2 * bloomP, 0, Math.PI * 2);
              ctx.fill();

              // Secondary dendrites
              for (let s = -1; s <= 1; s += 2) {
                const subAng = ang + s * 0.42;
                const subLen = 24 * bloomP;
                const sx = ex + Math.cos(subAng) * subLen;
                const sy = ey + Math.sin(subAng) * subLen;
                ctx.strokeStyle = "rgba(244, 236, 224, 0.34)";
                ctx.lineWidth = 1.0;
                ctx.beginPath();
                ctx.moveTo(ex, ey);
                ctx.lineTo(sx, sy);
                ctx.stroke();
                ctx.fillStyle = "rgba(244, 236, 224, 0.85)";
                ctx.beginPath();
                ctx.arc(sx, sy, 2.0 * bloomP, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
          ctx.restore();
        }
      }

      if (elapsed >= APP_SPLASH_DURATION_MS) {
        dismiss(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [reduced, dismiss]);

  return (
    <div
      className={`app-splash${fading ? " is-fading" : ""}`}
      role="status"
      aria-live="polite"
      aria-label={t(lang, "splashLoading")}
    >
      <button
        type="button"
        className="btn-outline-gold app-splash__skip"
        onClick={() => dismiss(true)}
      >
        {t(lang, "neuralMapSkip")}
      </button>

      <div className="app-splash__brand">
        <svg
          width="36"
          height="36"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="5" r="2.2" />
          <circle cx="5.5" cy="15.5" r="2.2" />
          <circle cx="18.5" cy="15.5" r="2.2" />
          <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
          <line x1="12" y1="7.2" x2="12" y2="9.6" />
          <line x1="7.4" y1="14.4" x2="10" y2="12.9" />
          <line x1="16.6" y1="14.4" x2="14" y2="12.9" />
          <line x1="7.7" y1="15.5" x2="16.3" y2="15.5" strokeOpacity="0.55" />
        </svg>
        <h1 className="app-splash__title">{t(lang, "appTitle")}</h1>
      </div>

      {!reduced && (
        <canvas
          ref={canvasRef}
          width={320}
          height={210}
          className="app-splash__canvas"
          aria-hidden="true"
        />
      )}

      <p className="app-splash__sub">{t(lang, "splashWelcome")}</p>
      <p className="app-splash__status">{t(lang, "splashLoading")}</p>
    </div>
  );
}
