// Feature flags & session-scoped Safe Mode (?safe=1 + 2-crash watchdog).

export const APP_VERSION = "0.8.8";

export interface FeatureFlags {
  caseBoard: boolean;        // v0.6.0a
  hadithEverywhere: boolean; // v0.6.0b
  neural40k: boolean;        // v0.7.0
  gpuFullRender: boolean;    // v0.7.0 opt-in
  safeMode: boolean;         // session-scoped recovery
}

export const BOOT_FAIL_KEY = "sciqh_boot_fail_count";
export const SAFE_MODE_SESSION_KEY = "sciqh_safe_mode_session";
export const FLAGS_STORAGE_KEY = "sciqh_feature_flags_v1";

const DEFAULT_FLAGS: FeatureFlags = {
  caseBoard: true,
  hadithEverywhere: true,
  neural40k: true,
  gpuFullRender: false,
  safeMode: false,
};

export function readFeatureFlags(search = typeof window !== "undefined" ? window.location.search : ""): FeatureFlags {
  let stored: Partial<FeatureFlags> = {};
  try {
    const raw = localStorage.getItem(FLAGS_STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as Partial<FeatureFlags>;
  } catch {
    /* ignore */
  }

  let safeSession = false;
  try {
    safeSession = sessionStorage.getItem(SAFE_MODE_SESSION_KEY) === "1";
  } catch {
    /* ignore */
  }

  const params = new URLSearchParams(search || "");
  const safeParam = params.get("safe") === "1";
  if (safeParam) {
    try {
      sessionStorage.setItem(SAFE_MODE_SESSION_KEY, "1");
    } catch {
      /* ignore */
    }
  }

  const flagsParam = params.get("flags");
  const overrides: Partial<FeatureFlags> = {};
  if (flagsParam) {
    for (const part of flagsParam.split(",")) {
      const [k, v] = part.split("=");
      if (k === "a" || k === "caseBoard") overrides.caseBoard = v !== "0";
      if (k === "b" || k === "hadithEverywhere") overrides.hadithEverywhere = v !== "0";
      if (k === "40k" || k === "neural40k") overrides.neural40k = v !== "0";
    }
  }

  const safeMode = Boolean(safeParam || safeSession);
  return {
    ...DEFAULT_FLAGS,
    ...stored,
    ...overrides,
    safeMode,
    gpuFullRender: safeMode ? false : Boolean(overrides.gpuFullRender ?? stored.gpuFullRender ?? DEFAULT_FLAGS.gpuFullRender),
  };
}

export function saveFeatureFlags(next: Partial<FeatureFlags>): FeatureFlags {
  const merged = { ...readFeatureFlags(), ...next };
  try {
    localStorage.setItem(
      FLAGS_STORAGE_KEY,
      JSON.stringify({
        caseBoard: merged.caseBoard,
        hadithEverywhere: merged.hadithEverywhere,
        neural40k: merged.neural40k,
        gpuFullRender: merged.gpuFullRender,
      }),
    );
  } catch {
    /* ignore */
  }
  return merged;
}

export function markBootStarted(): { triggeredSafeMode: boolean; count: number } {
  try {
    const prev = Number(localStorage.getItem(BOOT_FAIL_KEY) || "0") || 0;
    const next = prev + 1;
    localStorage.setItem(BOOT_FAIL_KEY, String(next));
    if (next >= 2) {
      sessionStorage.setItem(SAFE_MODE_SESSION_KEY, "1");
      return { triggeredSafeMode: true, count: next };
    }
    return { triggeredSafeMode: false, count: next };
  } catch {
    return { triggeredSafeMode: false, count: 0 };
  }
}

export function resetBootFailCount(): void {
  try {
    localStorage.setItem(BOOT_FAIL_KEY, "0");
  } catch {
    /* ignore */
  }
}

export function exitSafeModeSession(): void {
  try {
    sessionStorage.removeItem(SAFE_MODE_SESSION_KEY);
    localStorage.setItem(BOOT_FAIL_KEY, "0");
  } catch {
    /* ignore */
  }
}
