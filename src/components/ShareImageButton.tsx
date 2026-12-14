import { useState } from "react";
import { t, type LangCode } from "../lib/i18n";
import { canShareImageFiles, renderShareCardPng, saveImageBlob, type ShareCardEntry } from "../lib/share-image";
import { UiIcon } from "./icons";

export interface ShareImageButtonProps extends ShareCardEntry {
  /** Button text when the platform can share files (Web Share API). */
  label: string;
  /** Button text when sharing is unavailable and the card downloads instead. */
  downloadLabel: string;
  lang?: LangCode;
  className?: string;
}

type Status = "idle" | "working" | "error";

function fileNameFor(title: string, reference: string): string {
  const asciiRef = reference
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09e6));
  const slug = `${title} ${asciiRef}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/g, "");
  return `ayat-science-${slug || "card"}.png`;
}

/**
 * Renders the matte-gold share card PNG on click, then shares it via the
 * Web Share API (with the file attached) where available, opens an inline
 * long-press preview on mobile webviews where `<a download>` is ignored,
 * or downloads on desktop. Cancelling the native share sheet does not fall through.
 */
export function ShareImageButton({
  title,
  reference,
  arabic,
  body,
  badges,
  scopeLine,
  label,
  downloadLabel,
  lang = "en",
  className = "btn-outline-gold",
}: ShareImageButtonProps) {
  const [status, setStatus] = useState<Status>("idle");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [shareable] = useState<boolean>(() => canShareImageFiles());
  const working = status === "working";
  const text = shareable ? label : downloadLabel;

  async function onClick() {
    if (working) return;
    setStatus("working");
    try {
      const blob = await renderShareCardPng({
        title,
        reference,
        arabic,
        body,
        badges,
        scopeLine,
      });
      const fileName = fileNameFor(title, reference);
      const res = await saveImageBlob(blob, fileName, { title, text: reference });
      if (res.status === "fallback-preview") {
        setPreviewUrl(res.previewUrl);
      }
      setStatus("idle");
    } catch (err) {
      console.error("Share card failed:", err);
      setStatus("error");
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={onClick}
        disabled={working}
        aria-busy={working}
        aria-label={`${text}: ${title}`}
        data-state={status}
      >
        <UiIcon name={shareable ? "share" : "download"} size={16} />
        {working ? `${text}…` : text}
      </button>
      {status === "error" && (
        <p className="pending-note" role="alert" style={{ marginTop: 6 }}>
          {t(lang, "imageSaveError")}
        </p>
      )}
      {previewUrl && (
        <div
          className="panel neural-modal"
          role="dialog"
          aria-label={downloadLabel}
          style={{ marginTop: 10 }}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{t(lang, "imageSaveLongPressHint")}</p>
          <img
            src={previewUrl}
            alt={title}
            style={{ width: "100%", maxWidth: 360, height: "auto", borderRadius: 10, display: "block" }}
          />
          <div>
            <button
              type="button"
              className="btn-outline-gold"
              onClick={() => setPreviewUrl(null)}
            >
              {t(lang, "imageSaveClose")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
