import { describe, expect, it, vi } from "vitest";
import { saveImageBlob, shareCardHost } from "./share-image";

describe("saveImageBlob cross-platform image saving", () => {
  const sampleBlob = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], {
    type: "image/png",
  });

  it("uses Web Share API with PNG file when navigator.canShare({files}) succeeds", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    const openWindow = vi.fn();
    const triggerDesktopDownload = vi.fn();

    const res = await saveImageBlob(
      sampleBlob,
      "ayat-card.png",
      { title: "Test", text: "2:255" },
      {
        nav: { share, canShare, userAgent: "Mozilla/5.0", maxTouchPoints: 0 },
        isMobile: () => true,
        openWindow,
        triggerDesktopDownload,
      },
    );

    expect(res.status).toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
    expect(openWindow).not.toHaveBeenCalled();
    expect(triggerDesktopDownload).not.toHaveBeenCalled();
  });

  it("respects AbortError cancellation without falling back to download or preview", async () => {
    const abortErr = new DOMException("User cancelled", "AbortError");
    const share = vi.fn().mockRejectedValue(abortErr);
    const canShare = vi.fn().mockReturnValue(true);
    const openWindow = vi.fn();

    const res = await saveImageBlob(
      sampleBlob,
      "ayat-card.png",
      { title: "Test" },
      {
        nav: { share, canShare, userAgent: "iPhone", maxTouchPoints: 5 },
        isMobile: () => true,
        openWindow,
      },
    );

    expect(res.status).toBe("cancelled");
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("uses mobile data-URL window + inline long-press preview fallback when Web Share is unavailable on phone/webview", async () => {
    const openWindow = vi.fn();
    const triggerDesktopDownload = vi.fn();

    const res = await saveImageBlob(
      sampleBlob,
      "ayat-card.png",
      { title: "Test" },
      {
        nav: { userAgent: "iPhone", maxTouchPoints: 5 } as unknown as Navigator,
        isMobile: () => true,
        openWindow,
        triggerDesktopDownload,
      },
    );

    expect(res.status).toBe("fallback-preview");
    if (res.status === "fallback-preview") {
      expect(res.previewUrl.startsWith("data:image/png;base64,")).toBe(true);
      expect(openWindow).toHaveBeenCalledWith(res.previewUrl, "_blank", "noopener");
    }
    expect(triggerDesktopDownload).not.toHaveBeenCalled();
  });

  it("uses <a download> on desktop when Web Share is unavailable", async () => {
    const openWindow = vi.fn();
    const triggerDesktopDownload = vi.fn();

    const res = await saveImageBlob(
      sampleBlob,
      "ayat-card.png",
      { title: "Test" },
      {
        nav: { userAgent: "Mozilla/5.0 X11; Linux x86_64", maxTouchPoints: 0 } as unknown as Navigator,
        isMobile: () => false,
        openWindow,
        triggerDesktopDownload,
      },
    );

    expect(res.status).toBe("downloaded");
    expect(triggerDesktopDownload).toHaveBeenCalledWith(sampleBlob, "ayat-card.png");
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("throws on empty blob so caller can surface localized error", async () => {
    await expect(
      saveImageBlob(new Blob([]), "empty.png"),
    ).rejects.toThrow("Empty image blob");
  });
});

describe("shareCardHost footer domain", () => {
  it("follows the origin the card was made on", () => {
    expect(shareCardHost("https://sci-qh-fork.vercel.app")).toBe("sci-qh-fork.vercel.app");
    expect(shareCardHost("https://sciqh.vercel.app")).toBe("sciqh.vercel.app");
  });
  it("falls back to the live site for native, local or missing origins", () => {
    expect(shareCardHost(undefined)).toBe("sciqh.vercel.app");
    expect(shareCardHost("tauri://localhost")).toBe("sciqh.vercel.app");
    expect(shareCardHost("http://localhost:5173")).toBe("sciqh.vercel.app");
    expect(shareCardHost("not a url")).toBe("sciqh.vercel.app");
  });
});
