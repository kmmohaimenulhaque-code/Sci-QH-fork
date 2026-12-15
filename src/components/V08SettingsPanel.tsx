import React, { useMemo, useState } from "react";
import type { LangCode } from "../lib/i18n";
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
import { REQUIRED_CI_SECRETS_NAMES_ONLY, runManualUpdateCheck } from "../lib/updater";

interface Props {
  lang: LangCode;
}

export function V08SettingsPanel({ lang }: Props) {
  const [persisted, setPersisted] = useState(() => loadPersistedSettings());
  const [flags, setFlags] = useState(() => readFeatureFlags());
  const [packsMeta, setPacksMeta] = useState(() => getOfflinePacksMeta());
  const [updateStatus, setUpdateStatus] = useState("");
  const [backupStatus, setBackupStatus] = useState("");
  const secretList = useMemo(() => REQUIRED_CI_SECRETS_NAMES_ONLY.join(", "), []);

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

  return (
    <div className="panel vault-card" style={{ display: "grid", gap: 12 }}>
      <h2>v{APP_VERSION} Workspace, Offline Packs &amp; Updates</h2>

      <div>
        <label>
          <strong>Study Space (Local-only, non-encrypted): </strong>
          <select value={persisted.activeSpace} onChange={(e) => updateSpace(e.target.value as StudySpaceId)}>
            <option value="personal">Personal Study</option>
            <option value="family">Family / Kids</option>
            <option value="halaqah">Halaqah Group</option>
          </select>
        </label>
      </div>

      <div style={{ display: "grid", gap: 6 }}>
        <strong>Feature Flags &amp; GPU Options</strong>
        <label>
          <input
            type="checkbox"
            checked={flags.caseBoard}
            onChange={(e) => setFlags(saveFeatureFlags({ caseBoard: e.target.checked }))}
          />{" "}
          v0.6.0a Case Board
        </label>
        <label>
          <input
            type="checkbox"
            checked={flags.hadithEverywhere}
            onChange={(e) => setFlags(saveFeatureFlags({ hadithEverywhere: e.target.checked }))}
          />{" "}
          v0.6.0b 6 Books &amp; Sharded Search
        </label>
        <label>
          <input
            type="checkbox"
            checked={flags.gpuFullRender}
            onChange={(e) => setFlags(saveFeatureFlags({ gpuFullRender: e.target.checked }))}
          />{" "}
          {tV08(lang, "fullRenderGpu")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={persisted.aiSuggestionsOptIn}
            onChange={(e) => setPersisted(updatePersistedSettings({ aiSuggestionsOptIn: e.target.checked }))}
          />{" "}
          {tV08(lang, "aiOptInLabel")}
        </label>
      </div>

      <div style={{ display: "grid", gap: 6 }}>
        <strong>Offline Sihah Sittah Packs</strong>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {HADITH_BOOKS.map((b) => (
            <button key={b.id} type="button" onClick={() => handleDownloadBook(b.id)}>
              {b.title} {packsMeta[b.id]?.downloaded ? "✓" : `(${b.count})`}
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="button" onClick={() => handleExportAll("notes-only")}>
          {tV08(lang, "exportBackup")} (Notes)
        </button>
        <button type="button" onClick={() => handleExportAll("full")}>
          {tV08(lang, "exportBackup")} (Full)
        </button>
        <label>
          {tV08(lang, "restoreBackup")}: <input type="file" accept=".zip" onChange={handleRestoreFile} />
        </label>
        <button
          type="button"
          onClick={() => {
            setPersisted(resetPersistedToOsDefaults());
            setBackupStatus("Reset persisted settings to OS defaults.");
          }}
        >
          {tV08(lang, "resetDefaults")}
        </button>
      </div>
      {backupStatus && <p role="status">{backupStatus}</p>}

      <div style={{ display: "grid", gap: 6 }}>
        <strong>Updates &amp; Data Safety</strong>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <button type="button" onClick={handleManualUpdate}>{tV08(lang, "checkUpdates")}</button>
          <small>
            {tV08(lang, "lastChecked", { time: persisted.updater.lastCheckedAt || "Never" })}
          </small>
        </div>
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
        {updateStatus && <p role="status">{updateStatus}</p>}
        <small>Data Safety: Zero telemetry, zero ads, no data collected or shared. Local boards remain on-device.</small>
        <small>Translations: {tV08(lang, "translationsDisclosure")}</small>
        <small>CI Signing Secrets (names only): {secretList}</small>
      </div>
    </div>
  );
}
