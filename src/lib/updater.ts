// Cross-platform manual Update Checker & Release/Data Safety metadata.
// Zero background startup pings: network checks occur ONLY on explicit user tap
// or explicit autoCheckOptIn. Play Store builds strip external APK links at compile time.

import { APP_VERSION } from "./feature-flags";
import { loadPersistedSettings, updatePersistedSettings } from "./persistence";

export type PlatformChannel = "web" | "desktop-tauri" | "android-play" | "android-github";

export interface UpdateCheckResult {
  checkedAt: string;
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  channel: PlatformChannel;
  actionNote: string;
}

export const REQUIRED_CI_SECRETS_NAMES_ONLY = [
  "ANDROID_KEYSTORE_BASE64",
  "ANDROID_KEYSTORE_PASSWORD",
  "ANDROID_KEY_ALIAS",
  "ANDROID_KEY_PASSWORD",
  "PLAY_SERVICE_ACCOUNT_JSON",
  "TAURI_SIGNING_PRIVATE_KEY",
  "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
  "APPLE_CERTIFICATE",
  "APPLE_CERTIFICATE_PASSWORD",
  "APPLE_ID",
  "APPLE_PASSWORD",
  "APPLE_TEAM_ID",
  "WINDOWS_CERTIFICATE",
  "WINDOWS_CERTIFICATE_PASSWORD",
] as const;

export function detectPlatformChannel(): PlatformChannel {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
    if (ua.includes("android")) {
      return import.meta.env.VITE_ANDROID_FLAVOR === "play" ? "android-play" : "android-github";
    }
    return "desktop-tauri";
  }
  return "web";
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

export async function runManualUpdateCheck(
  manifestUrl = "/latest.json",
  fetchFn: typeof fetch = fetch,
): Promise<UpdateCheckResult> {
  const channel = detectPlatformChannel();
  const checkedAt = new Date().toISOString();
  let latestVersion = APP_VERSION;
  let actionNote = "You are on the latest version.";

  try {
    const res = await fetchFn(manifestUrl, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { version?: string };
      if (data.version) latestVersion = data.version;
    }
  } catch {
    actionNote = "Offline — could not reach update manifest.";
  }

  const updateAvailable = compareSemver(latestVersion, APP_VERSION) > 0;
  if (updateAvailable) {
    if (channel === "android-play") {
      actionNote = `v${latestVersion} available via Google Play Store.`;
    } else if (channel === "desktop-tauri") {
      actionNote = `v${latestVersion} ready via signed Tauri updater.`;
    } else if (channel === "android-github") {
      actionNote = `v${latestVersion} available on GitHub Releases.`;
    } else {
      actionNote = `v${latestVersion} ready — tap Reload to activate Service Worker.`;
    }
  }

  const cur = loadPersistedSettings();
  updatePersistedSettings({
    updater: {
      ...cur.updater,
      lastCheckedAt: checkedAt,
      latestKnownVersion: latestVersion,
    },
  });

  return {
    checkedAt,
    currentVersion: APP_VERSION,
    latestVersion,
    updateAvailable,
    channel,
    actionNote,
  };
}


export function buildLocalBugReportJson(context: {
  version: string;
  safeMode: boolean;
  flags: Record<string, unknown>;
  gpuReason: string;
  activeSpace: string;
}): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      version: context.version,
      safeMode: context.safeMode,
      flags: context.flags,
      gpuProbe: context.gpuReason,
      activeSpace: context.activeSpace,
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "node",
      hardwareConcurrency: typeof navigator !== "undefined" ? navigator.hardwareConcurrency ?? null : null,
      note: "Local diagnostics only — zero credentials or personal notes included.",
    },
    null,
    2,
  );
}
