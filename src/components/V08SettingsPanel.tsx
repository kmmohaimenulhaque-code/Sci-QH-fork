import React, { useMemo, useState } from "react";
import { isRtl, type LangCode } from "../lib/i18n";
import { tV08 } from "../lib/i18n-v08";
import { APP_VERSION, readFeatureFlags, saveFeatureFlags } from "../lib/feature-flags";
import {
  buildBackupZip,
  loadPersistedSettings,
  parseBackupZip,
  resetPersistedToOsDefaults,
  updatePersistedSettings,
  type StudySpaceId,
} from "../lib/persistence";
import { loadCaseBoards, saveCaseBoards } from "../lib/case-board";
import { HADITH_BOOKS } from "../lib/hadith-books";
import { getOfflinePacksMeta, loadHadithBookPack } from "../lib/offline-packs";
import { probeGpuFullRenderCapability } from "../lib/neural-40k";
import { buildLocalBugReportJson, REQUIRED_CI_SECRETS_NAMES_ONLY, runManualUpdateCheck } from "../lib/updater";

interface Props {
  lang: LangCode;
}

export function V08SettingsPanel({ lang }: Props) {
  const [persisted, setPersisted] = useState(() => loadPersistedSettings());
  const [flags, setFlags] = useState(() => readFeatureFlags());
  const [packsMeta, setPacksMeta] = useState(() => getOfflinePacksMeta());
  const [settingsSearch, setSettingsSearch] = useState("");
  const [updateStatus, setUpdateStatus] = useState("");
  const [backupStatus, setBackupStatus] = useState("");
  const secretList = useMemo(() => REQUIRED_CI_SECRETS_NAMES_ONLY.join(", "), []);
  const gpuProbe = useMemo(() => probeGpuFullRenderCapability(), []);
  const q = settingsSearch.trim().toLowerCase();

  const matches = (keywords: string): boolean => !q || keywords.toLowerCase().includes(q);

  const updateSpace = (spaceId: StudySpaceId) => {
    const next = updatePersistedSettings({ activeSpace: spaceId });
    setPersisted(next);
  };

  const handleManualUpdate = async () => {
    const res = await runManualUpdateCheck();
    setPersisted(loadPersistedSettings());
    setUpdateStatus(`${res.actionNote} (${res.channel})`);
  };

  const handleExportAll = (mode: "notes-only" | "full") => {
    const boards = loadCaseBoards([]);
    const bytes = buildBackupZip({
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      mode,
      settings: persisted,
      boardsJson: JSON.stringify(boards),
    });
    const next = updatePersistedSettings({ lastBackupAt: new Date().toISOString() });
    setPersisted(next);
    setBackupStatus(`Backup (${mode}) prepared: ${bytes.byteLength} bytes.`);
  };

  const handleRestoreFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    const res = parseBackupZip(buf);
    if (!res.ok) {
      setBackupStatus(res.error);
      return;
    }
    updatePersistedSettings(res.settings);
    setPersisted(loadPersistedSettings());
    try {
      const boards = JSON.parse(res.boardsJson);
      if (Array.isArray(boards)) saveCaseBoards(boards);
    } catch {
      /* ignore */
    }
    setBackupStatus(`Restored backup (${res.mode}) safely.`);
  };

  const handleDownloadBook = async (bookId: (typeof HADITH_BOOKS)[number]["id"]) => {
    const res = await loadHadithBookPack(bookId);
    setPacksMeta(getOfflinePacksMeta());
    setBackupStatus(res.status === "ok" ? `Cached ${bookId} (${res.items.length} hadith).` : res.message);
  };

  const handleDownloadBugReport = () => {
    const json = buildLocalBugReportJson({
      version: APP_VERSION,
      safeMode: flags.safeMode,
      flags: flags as unknown as Record<string, unknown>,
      gpuReason: gpuProbe.reason,
      activeSpace: persisted.activeSpace,
    });
    setBackupStatus(`Diagnostics report ready (${json.length} chars, zero credentials).`);
    try {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sciqh-bug-report-v${APP_VERSION}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      /* ignore in headless test */
    }
  };

  return (
    <div className="panel vault-card settings-v08" dir={isRtl(lang) ? "rtl" : "ltr"} style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2 style={{ margin: 0 }}>Workspace, Books &amp; Backups</h2>
        <input
          type="search"
          aria-label="Search settings"
          placeholder="Search settings..."
          value={settingsSearch}
          onChange={(e) => setSettingsSearch(e.target.value)}
          className="cb-search"
        />
      </div>

      {/* Group 1: Study Space & Reading Hints */}
      {matches("study space personal family halaqah hints keyword ai suggestions") && (
        <details open className="settings-group">
          <summary><strong>1. Study Space &amp; Hints</strong></summary>
          <div className="settings-group__body">
            <label>
              <strong>Study Space (Local-only): </strong>
              <select value={persisted.activeSpace} onChange={(e) => updateSpace(e.target.value as StudySpaceId)}>
                <option value="personal">Personal Study</option>
                <option value="family">Family / Kids</option>
                <option value="halaqah">Halaqah Group</option>
              </select>
            </label>
            <small className="muted">Keeps your pins and boards separated on this device. Switching spaces never deletes anything.</small>

            <label>
              <input
                type="checkbox"
                checked={persisted.aiSuggestionsOptIn}
                onChange={(e) => setPersisted(updatePersistedSettings({ aiSuggestionsOptIn: e.target.checked }))}
              />{" "}
              {tV08(lang, "aiOptInLabel")}
            </label>
            <small className="muted">When ON, suggests local keyword links between your pins. When OFF, no automatic wire hints are shown.</small>
          </div>
        </details>
      )}

      {/* Group 2: Offline Hadith Books */}
      {matches("offline hadith books bukhari muslim dawud tirmidhi nasai majah download cache") && (
        <details open className="settings-group">
          <summary><strong>2. Offline Hadith Books</strong></summary>
          <div className="settings-group__body">
            <small className="muted">Download any Sihah Sittah book once to browse and search without internet. Uncached books load online when needed.</small>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {HADITH_BOOKS.map((b) => (
                <button key={b.id} type="button" className="cb-btn" onClick={() => handleDownloadBook(b.id)}>
                  {b.title} {packsMeta[b.id]?.downloaded ? "✓" : `(${b.count})`}
                </button>
              ))}
            </div>
          </div>
        </details>
      )}

      {/* Group 3: Backups & App Updates */}
      {matches("backup export restore zip update check reset defaults") && (
        <details open className="settings-group">
          <summary><strong>3. Backups &amp; App Updates</strong></summary>
          <div className="settings-group__body">
            <small className="muted">Export your boards and settings as a single ZIP file, or restore from a previous backup.</small>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="cb-btn" onClick={() => handleExportAll("notes-only")}>
                {tV08(lang, "exportBackup")} (Notes)
              </button>
              <button type="button" className="cb-btn" onClick={() => handleExportAll("full")}>
                {tV08(lang, "exportBackup")} (Full)
              </button>
              <label className="cb-btn" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {tV08(lang, "restoreBackup")}: <input type="file" accept=".zip" onChange={handleRestoreFile} />
              </label>
              <button
                type="button"
                className="cb-btn"
                onClick={() => {
                  setPersisted(resetPersistedToOsDefaults());
                  setBackupStatus("Reset persisted settings to OS defaults.");
                }}
              >
                {tV08(lang, "resetDefaults")}
              </button>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <button type="button" className="cb-btn" onClick={handleManualUpdate}>
                {tV08(lang, "checkUpdates")}
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={persisted.updater.autoCheckOptIn}
                  onChange={(e) =>
                    setPersisted(
                      updatePersistedSettings({
                        updater: { ...persisted.updater, autoCheckOptIn: e.target.checked },
                      }),
                    )
                  }
                />{" "}
                {tV08(lang, "autoCheckOptIn")}
              </label>
              <small className="muted">
                {tV08(lang, "lastChecked")}: {persisted.updater.lastCheckedAt || "Never"}
              </small>
            </div>
            <small className="muted">When auto-check is OFF, the app never checks for updates in the background.</small>
          </div>
        </details>
      )}

      {/* Group 4: Developer & Diagnostics (collapsed by default) */}
      {matches("developer advanced diagnostics gpu feature flags bug report secrets") && (
        <details className="settings-group">
          <summary><strong>4. Developer &amp; Advanced Diagnostics</strong></summary>
          <div className="settings-group__body">
            <small className="muted">App v{APP_VERSION} · GPU Probe: {gpuProbe.reason}</small>
            <label>
              <input
                type="checkbox"
                checked={flags.caseBoard}
                onChange={(e) => setFlags(saveFeatureFlags({ caseBoard: e.target.checked }))}
              />{" "}
              Enable Case Board workspace (turn OFF to hide Case Board tab)
            </label>
            <label>
              <input
                type="checkbox"
                checked={flags.hadithEverywhere}
                onChange={(e) => setFlags(saveFeatureFlags({ hadithEverywhere: e.target.checked }))}
              />{" "}
              Enable 6 Books &amp; Sharded Search (turn OFF to use curated 515 entries only)
            </label>
            <label>
              <input
                type="checkbox"
                checked={flags.gpuFullRender}
                onChange={(e) => setFlags(saveFeatureFlags({ gpuFullRender: e.target.checked }))}
              />{" "}
              {tV08(lang, "fullRenderGpu")} (turn OFF to stay in safe Canvas2D hierarchical mode)
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="cb-btn" onClick={handleDownloadBugReport}>
                Download Diagnostics (.json)
              </button>
            </div>
            <small className="muted">
              CI Signing Secret Names (names only; never stored in app): {secretList}
            </small>
          </div>
        </details>
      )}

      {(backupStatus || updateStatus) && (
        <p role="status" className="cb-status-msg">{backupStatus || updateStatus}</p>
      )}

      <footer style={{ fontSize: 12, opacity: 0.85 }}>
        {tV08(lang, "translationsDisclosure")}
      </footer>
    </div>
  );
}
