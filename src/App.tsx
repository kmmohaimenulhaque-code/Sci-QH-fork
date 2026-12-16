import { CaseBoardView } from "./components/CaseBoardView";
import { BooksView } from "./components/BooksView";
import { exitSafeModeSession, markBootStarted, readFeatureFlags, resetBootFailCount } from "./lib/feature-flags";
import { tV08 } from "./lib/i18n-v08";
import { Suspense, type ReactNode, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { Entry } from "./lib/types";
import { href, navigate, normalizeEntryIdCandidates, useHashRoute, type Route } from "./lib/router";
import {
  bundledEntries, findScience, findSubcategory, findTopic, resolvePath,
  subcategoryCounts, taxonomy, topicCounts,
} from "./lib/taxonomy";
import {
  ensureSeeded, getSettings, putEntries, requestPersistentStorage, saveSettings,
  DEFAULT_SETTINGS, type Settings,
} from "./lib/store";
import { isNativeWebview, maybeAutoRefresh } from "./lib/quran";
import {
  applyDocumentLang, fmtNum, isLangCode, persistLang, storedLang, t,
  type LangCode, type MsgKey,
} from "./lib/i18n";
import { scienceName, subcategoryName } from "./lib/i18n-taxonomy";
import { entryTitle, topicName, useLocaleContent, type LocaleContent } from "./lib/locale-content";
import { ScienceGrid } from "./components/ScienceGrid";
import { Breadcrumbs } from "./components/Breadcrumbs";
import { EntryCard } from "./components/EntryCard";
import { ShareSheet } from "./components/ShareSheet";
import { ImportPreview } from "./components/ImportPreview";
import { VaultSettings } from "./components/VaultSettings";
import { SettingsView } from "./components/SettingsView";
import { usePrayerNotify, type PrayerNotifyState } from "./lib/usePrayerNotify";
import { SearchView } from "./components/SearchView";
import { HalaqahView } from "./components/HalaqahView";
import { KeepsakeView } from "./components/KeepsakeView";
import { AppSplash, shouldShowAppSplash } from "./components/AppSplash";
import { NeuralErrorBoundary } from "./components/NeuralErrorBoundary";

function NeuralNetworkMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="neural-mark-svg"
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
  );
}

const PioneersView = lazy(() => import("./components/PioneersView").then((m) => ({ default: m.PioneersView })));
const NeuralMapView = lazy(() => import("./components/NeuralMapView").then((m) => ({ default: m.NeuralMapView })));
import { applyDocumentTheme, persistTheme, storedTheme, type ThemeId } from "./lib/theme";
import { LibraryView } from "./components/LibraryView";
import { BrandMark, ScienceIcon, UiIcon } from "./components/icons";
import {
  DailyHero, ErrorBoundary, FridayTafakkurBanner, HomePioneersDrawer, LesserKnownSignsSection, PrivacyPanel, RamadanArcBanner, SealBadge,
  Shelves, useReadIds,
} from "./components/Engage";
import { entryTier, relatedChain } from "./lib/engage";

/** Initial language before IndexedDB loads: ?lang=xx deep link wins, then
 *  the localStorage mirror — so dir/lang are right on first paint. */
function urlLang(): LangCode | null {
  try {
    const q = new URLSearchParams(window.location.search).get("lang");
    return isLangCode(q) ? q : null;
  } catch {
    return null;
  }
}

function initialLang(): LangCode {
  return urlLang() ?? storedLang() ?? DEFAULT_SETTINGS.lang;
}

export default function App() {
  const route = useHashRoute();
  const [flags, setFlags] = useState(() => {
    markBootStarted();
    return readFeatureFlags();
  });
  useEffect(() => {
    if (typeof document === "undefined" || typeof navigator === "undefined") return;
    const ua = navigator.userAgent || "";
    const isAndroidWebView = /Android/i.test(ua) && (/\bwv\b/i.test(ua) || isNativeWebview());
    if (!isAndroidWebView) return;
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;padding-top:env(safe-area-inset-top, 0px);pointer-events:none;visibility:hidden;";
    document.body.appendChild(probe);
    const reported = parseFloat(getComputedStyle(probe).paddingTop || "0") || 0;
    probe.remove();
    if (reported <= 0) {
      document.documentElement.style.setProperty("--android-status-inset", "28px");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => resetBootFailCount(), 3000);
    return () => window.clearTimeout(timer);
  }, []);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [settings, setSettings] = useState<Settings>(() => ({
    ...DEFAULT_SETTINGS,
    lang: initialLang(),
  }));
  const [online, setOnline] = useState(navigator.onLine);
  const [theme, setTheme] = useState<ThemeId>(() => storedTheme());
  const lang = settings.lang;
  const locale = useLocaleContent(lang);

  useEffect(() => {
    requestPersistentStorage().catch(() => undefined);
    (async () => {
      // Bulletproof shell: if IndexedDB stalls (old webview, corrupt DB),
      // fall back to bundled entries instead of an infinite loading screen.
      const withTimeout = <T,>(p: Promise<T>, fallback: T) =>
        Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), 3000))]);
      const [seeded, saved] = await Promise.all([
        withTimeout(ensureSeeded(bundledEntries).catch(() => bundledEntries), bundledEntries),
        withTimeout(getSettings().catch(() => ({ ...DEFAULT_SETTINGS })), { ...DEFAULT_SETTINGS }),
      ]);
      setEntries(seeded);
      // A ?lang= deep link overrides the saved language for this visit and
      // is then persisted like a Settings change.
      const qLang = urlLang();
      const lsLang = storedLang();
      const effectiveLang = qLang ?? (lsLang && saved.lang === DEFAULT_SETTINGS.lang ? lsLang : saved.lang);
      const effective = effectiveLang !== saved.lang ? { ...saved, lang: effectiveLang } : saved;
      setSettings(effective);
      persistLang(effective.lang);
      if (effective.lang !== saved.lang) saveSettings(effective).catch(() => undefined);
      // 7-day Content Sync refresh check (silent when offline/unconfigured).
      maybeAutoRefresh(effective.lang).catch(() => undefined);
    })();
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty("--arabic-size", `${settings.arabicSizeRem}rem`);
  }, [settings.arabicSizeRem]);

  // Full RTL for العربية/اردو, LTR otherwise — applied app-wide, no reload.
  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);

  const handleThemeChange = useCallback((next: ThemeId) => {
    persistTheme(next);
    setTheme(next);
  }, []);

  useEffect(() => {
    applyDocumentLang(lang);
    document.title = `${t(lang, "appTitle")} — Sci-QH`;
  }, [lang]);

  const updateSettings = useCallback((next: Settings) => {
    persistLang(next.lang);
    setSettings(next);
    saveSettings(next).catch(() => undefined);
  }, []);

  const [showSplash, setShowSplash] = useState<boolean>(() => shouldShowAppSplash());
  const [readIds, markRead] = useReadIds();
  const [installedPacks, setInstalledPacks] = useState<string[]>([]);
  useEffect(() => {
    import("./lib/corpus").then((m) => m.listInstalledPacks?.())
      .then((packs) => { if (Array.isArray(packs)) setInstalledPacks(packs as string[]); })
      .catch(() => undefined);
  }, []);
  const installPack = useCallback(async (scienceId: string) => {
    const m = await import("./lib/corpus");
    const added = await m.installPack(scienceId);
    setInstalledPacks((prev) => [...new Set([...prev, scienceId])]);
    if (Array.isArray(added) && added.length > 0) {
      setEntries((prev) => {
        const byId = new Map((prev ?? []).map((e) => [e.id, e]));
        for (const e of added as Entry[]) if (!byId.has(e.id)) byId.set(e.id, e);
        return [...byId.values()];
      });
    } else {
      const { getAllEntries } = await import("./lib/store");
      setEntries(await getAllEntries());
    }
  }, []);
  const onPackResolved = useCallback((scienceId: string, added: Entry[]) => {
    setInstalledPacks((prev) => [...new Set([...prev, scienceId])]);
    if (added.length > 0) {
      setEntries((prev) => {
        const byId = new Map((prev ?? []).map((e) => [e.id, e]));
        for (const e of added) if (!byId.has(e.id)) byId.set(e.id, e);
        return [...byId.values()];
      });
    }
  }, []);
  const pn = usePrayerNotify(settings, updateSettings, entries, lang);
  const routeName = route.name;
  useEffect(() => {
    if (routeName === "entry") {
      pn.noteCardCompleted();
      if ("id" in route) markRead(route.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeName]);

  const toggleBookmark = useCallback((id: string) => {
    setSettings((prev) => {
      const bookmarks = prev.bookmarks.includes(id)
        ? prev.bookmarks.filter((b) => b !== id)
        : [...prev.bookmarks, id];
      const next = { ...prev, bookmarks };
      saveSettings(next).catch(() => undefined);
      return next;
    });
  }, []);

  const onImported = useCallback(async (merged: Entry[]) => {
    await putEntries(merged);
    setEntries(merged);
  }, []);

  const navItems: { key: MsgKey; href: string; active: boolean }[] = [
    { key: "navHome", href: href.home, active: route.name === "home" || route.name === "science" },
    { key: "navSearch", href: href.search(), active: route.name === "search" },
    { key: "navImport", href: href.import, active: route.name === "import" },
    { key: "navVault", href: href.vault, active: route.name === "vault" },
    { key: "navSettings", href: href.settings, active: route.name === "settings" },
  ];

  return (
    <div className={`app-shell${route.name === "map" ? " app-shell--map" : ""}`}>
      {flags.safeMode && (
        <div className="safe-mode-banner" role="alert">
          <span>{tV08(lang, "safeModeBanner")}</span>
          <button type="button" onClick={() => { exitSafeModeSession(); setFlags(readFeatureFlags("")); window.location.hash = "#/"; }}>
            {tV08(lang, "exitSafeMode")}
          </button>
        </div>
      )}
      {showSplash && <AppSplash lang={lang} onDone={() => setShowSplash(false)} />}
      <header className="topbar">
        <a className="brand" href={href.home}>
          <span className="brand-mark"><BrandMark size={28} /></span>
          <span>
            <span className="brand-title">{t(lang, "appTitle")}</span>
            <span className="pill-offline brand-pill">
              {online ? t(lang, "offlineReady") : t(lang, "offline")}
            </span>
          </span>
        </a>
        <nav className="topbar-nav" aria-label={t(lang, "primaryNav")}>
          {navItems.map((item) => (
            <a key={item.key} href={item.href} className={item.active ? "is-active" : ""}>
              {t(lang, item.key)}
            </a>
          ))}
        </nav>
        <a className={`chip neural-pill-link${route.name === "map" ? " is-active" : ""}`} href={href.map()} aria-label={t(lang, "neuralMapTitle")}><NeuralNetworkMark size={16} /><span>{t(lang, "neuralMapTitle")}</span></a>
        {flags.caseBoard && <a className={`chip${route.name === "cases" || route.name === "case" ? " is-active" : ""}`} href={href.cases}>{tV08(lang, "navCaseBoard")}</a>}
        {flags.hadithEverywhere && <a className={`chip${route.name === "books" || route.name === "hadith" ? " is-active" : ""}`} href={href.books()}>{tV08(lang, "navBooks")}</a>}
        <a className="icon-btn topbar-gear" href={href.settings} aria-label={t(lang, "navSettings")}>
          <UiIcon name="gear" size={22} />
        </a>
      </header>

      <main className={`desktop-grid${route.name === "map" ? " desktop-grid--map" : ""}`}>
        <aside className="panel sidebar" aria-label={t(lang, "taxonomyLabel", { n: taxonomy.sciences.length })}>
          <div className="science-box__label">
            {t(lang, "taxonomyLabel", { n: taxonomy.sciences.length })}
          </div>
          <nav className="taxonomy-tree">
            {taxonomy.sciences.map((science, i) => {
              const active = "scienceId" in route && route.scienceId === science.id;
              return (
                <div key={science.id}>
                  <a href={href.science(science.id)} className={`taxonomy-tree__science${active ? " is-active" : ""}`}>
                    <ScienceIcon icon={science.icon} size={18} />
                    <span>{fmtNum(lang, i + 1)}. {scienceName(lang, science.id, science.name)}</span>
                  </a>
                  {active && science.subcategories.map((sub) => (
                    <a key={sub.id} href={href.subcategory(science.id, sub.id)}
                      className={`taxonomy-tree__sub${"subId" in route && route.subId === sub.id ? " is-active" : ""}`}>
                      {subcategoryName(lang, sub.id, sub.name)}
                    </a>
                  ))}
                </div>
              );
            })}
          </nav>
          <p className="muted sidebar-foot">
            {entries ? t(lang, "entriesOnDevice", { n: entries.length }) : t(lang, "loading")}
          </p>
        </aside>

        <section className="content-column">


          {entries === null ? (
            <div className="panel empty-state"><p>{t(lang, "openingVault")}</p></div>
          ) : (
            <ErrorBoundary lang={lang}>
              <RouteView
                route={route} entries={entries} settings={settings} pn={pn}
                readIds={readIds} onMarkRead={(id) => { markRead(id); pn.noteCardCompleted(); }} installedPacks={installedPacks}
                onInstallPack={installPack} onPackResolved={onPackResolved}
                onToggleBookmark={toggleBookmark} onImported={onImported}
                onSettingsChange={updateSettings}
                theme={theme}
                onThemeChange={handleThemeChange}
              />
            </ErrorBoundary>
          )}
          {pn.fetchFailed && !pn.cache && route.name !== "settings" && route.name !== "map" && (
            <details className="prayer-pill-compact">
              <summary className="chip">{t(lang, "navSettings")} · Prayer times offline</summary>
              <div className="panel prayer-banner" role="status">
                <span>{pn.diagnostic ? `${pn.diagnostic.code}: ${pn.diagnostic.message}` : t(lang, "prayerConnectError")}</span>
                <a className="btn-outline-gold" href={href.settings}>{t(lang, "navSettings")}</a>
              </div>
            </details>
          )}
        </section>

        <aside className="right-rail" aria-label={t(lang, "offlineArchive")}>
          <div className="panel">
            <div className="science-box__label">{t(lang, "offlineArchive")}</div>
            <p className="muted">
              {entries
                ? t(lang, "archiveCounts", {
                    a: entries.filter((e) => e.type === "ayah").length,
                    h: entries.filter((e) => e.type === "hadith").length,
                  })
                : t(lang, "loading")}
            </p>
            <p className="muted">{t(lang, "quranSyncNote")}</p>
          </div>
          <div className="panel">
            <div className="science-box__label">{t(lang, "sharePreserve")}</div>
            <p className="muted">{t(lang, "sharePreserveBody")}</p>
            <a className="btn-gold" href={href.shareCollection}>
              <UiIcon name="share" size={16} /> {t(lang, "shareCollection")}
            </a>
            <a className="btn-outline-gold btn-block" href={href.import}>
              <UiIcon name="import" size={16} /> {t(lang, "importPack")}
            </a>
          </div>
          {settings.bookmarks.length > 0 && entries && (
            <div className="panel">
              <div className="science-box__label">{t(lang, "saved")}</div>
              {settings.bookmarks.map((id) => {
                const e = entries.find((x) => x.id === id);
                return e ? (
                  <a key={id} className="saved-row" href={href.entry(id)}>{entryTitle(locale, e)}</a>
                ) : null;
              })}
            </div>
          )}
        </aside>
      </main>

      <nav className="bottom-nav" aria-label={t(lang, "primaryNav")}>
        <button className={route.name === "home" || route.name === "science" || route.name === "subcategory" || route.name === "topic" ? "is-active" : ""}
          onClick={() => navigate("/")}>
          <UiIcon name="home" size={22} />{t(lang, "navHome")}
        </button>
        <button className={route.name === "search" ? "is-active" : ""} onClick={() => navigate("/search")}>
          <UiIcon name="search" size={22} />{t(lang, "navSearch")}
        </button>
        <button className={route.name === "import" ? "is-active" : ""} onClick={() => navigate("/import")}>
          <UiIcon name="import" size={22} />{t(lang, "navImport")}
        </button>
        <button className={route.name === "vault" ? "is-active" : ""} onClick={() => navigate("/vault")}>
          <UiIcon name="vault" size={22} />{t(lang, "navVault")}
        </button>
        <button className={route.name === "settings" ? "is-active" : ""} onClick={() => navigate("/settings")}>
          <UiIcon name="gear" size={22} />{t(lang, "navSettings")}
        </button>
      </nav>
    </div>
  );
}

interface ViewProps {
  readIds: string[];
  onMarkRead: (id: string) => void;
  installedPacks: string[];
  onInstallPack: (scienceId: string) => Promise<void>;
  onPackResolved: (scienceId: string, added: Entry[]) => void;
  pn: PrayerNotifyState;
  route: Route;
  entries: Entry[];
  settings: Settings;
  onToggleBookmark: (id: string) => void;
  onImported: (merged: Entry[], summary: string) => Promise<void>;
  onSettingsChange: (s: Settings) => void;
  theme: ThemeId;
  onThemeChange: (t: ThemeId) => void;
}

function RouteView({ route, entries, settings, pn, readIds, onMarkRead, installedPacks, onInstallPack, onPackResolved, onToggleBookmark, onImported, onSettingsChange, theme, onThemeChange }: ViewProps) {
  const lang = settings.lang;
  const locale = useLocaleContent(lang);
  const relatedFor = (entry: Entry) => relatedChain(entry, entries, readIds, 3);

  const cards = (list: Entry[]) => (
    <PaginatedEntryList
      list={list}
      lang={lang}
      relatedFor={relatedFor}
      bookmarks={settings.bookmarks}
      readIds={readIds}
      onToggleBookmark={onToggleBookmark}
      onMarkRead={onMarkRead}
    />
  );

  switch (route.name) {
    case "home":
      return (
        <div className="home-stack">
          <div className="home-head">
            <h1 className="lesson-title">{t(lang, "appTitle")}</h1>
            <span className="pill-offline">{t(lang, "offlineReady")}</span>
          </div>
          <DailyHero entries={entries} bookmarks={settings.bookmarks} readIds={readIds} lang={lang} onMarkRead={onMarkRead} />
          <RamadanArcBanner lang={lang} />
          <FridayTafakkurBanner entries={entries} lang={lang} />
          <a className="search-bar search-bar--link" href={href.search()}>
            <UiIcon name="search" size={18} />
            <span className="search-bar__placeholder">{t(lang, "searchPlaceholder")}</span>
            <UiIcon name="sliders" size={18} />
          </a>
          <section className="panel neural-home-cta" aria-label={t(lang, "neuralMapTitle")}>
            <div className="tonight-deck__head">
              <div className="science-box__label neural-home-label">
                <NeuralNetworkMark size={18} />
                <span>{t(lang, "neuralMapTitle")}</span>
              </div>
              <a
                className="btn-gold neural-home-btn"
                href={href.map()}
                aria-label={`${t(lang, "neuralMapTitle")} — ${t(lang, "neuralMapOpen")}`}
              >
                <NeuralNetworkMark size={18} />
                <span>{t(lang, "neuralMapOpen")}</span>
              </a>
            </div>
            <p className="muted">{t(lang, "neuralMapSub")}</p>
            <p className="scope-line">{t(lang, "scopeLine")}</p>
          </section>
          <LesserKnownSignsSection entries={entries} lang={lang} />
          <ScienceGrid entries={entries} lang={lang} />
          <Shelves entries={entries} readIds={readIds} lang={lang}
            onInstallPack={onInstallPack} installedPacks={installedPacks} />
          <HomePioneersDrawer lang={lang} />
          <p className="muted home-note">{t(lang, "homeNote")}</p>
        </div>
      );

    case "science": {
      const science = findScience(route.scienceId);
      if (!science) return <NotFound whatKey="whatScience" lang={lang} />;
      const name = scienceName(lang, science.id, science.name);
      return (
        <>
          <Breadcrumbs lang={lang} crumbs={[{ label: t(lang, "navHome"), href: href.home }, { label: name }]} />
          <div className="page-head">
            <h1 className="lesson-title">{name}</h1>
            <a className="icon-btn" href={href.shareScience(science.id)} aria-label={t(lang, "shareLabel", { name })}>
              <UiIcon name="share" size={20} />
            </a>
          </div>
          <p className="share-sheet__sub">{t(lang, "exploring", { name })}</p>
          <div className="topic-list">
            {science.subcategories.map((sub) => {
              const c = subcategoryCounts(entries, science.id, sub.id);
              return (
                <a key={sub.id} className="topic-row" href={href.subcategory(science.id, sub.id)}>
                  <span className="topic-row__main">
                    <span className="ref-badge">{t(lang, "ayahsHadithCounts", { a: c.ayahs, h: c.hadith })}</span>
                    <span className="topic-row__title">{subcategoryName(lang, sub.id, sub.name)}</span>
                    <span className="topic-row__desc">{sub.topics.map((topic) => topicName(locale, topic.id, topic.name)).join(" · ")}</span>
                  </span>
                  <span className="chev-flip"><UiIcon name="chevR" size={18} /></span>
                </a>
              );
            })}
          </div>
        </>
      );
    }

    case "subcategory": {
      const science = findScience(route.scienceId);
      const sub = science && findSubcategory(science, route.subId);
      if (!science || !sub) return <NotFound whatKey="whatSubcategory" lang={lang} />;
      const scienceLabel = scienceName(lang, science.id, science.name);
      const subLabel = subcategoryName(lang, sub.id, sub.name);
      return (
        <>
          <Breadcrumbs lang={lang} crumbs={[
            { label: t(lang, "navHome"), href: href.home },
            { label: scienceLabel, href: href.science(science.id) },
            { label: subLabel },
          ]} />
          <div className="page-head">
            <h1 className="lesson-title">{subLabel}</h1>
            <a className="icon-btn" href={href.shareSubcategory(science.id, sub.id)} aria-label={t(lang, "shareLabel", { name: subLabel })}>
              <UiIcon name="share" size={20} />
            </a>
          </div>
          <p className="share-sheet__sub">
            {scienceLabel} · {t(lang, "topicsCount", { n: sub.topics.length })}
          </p>
          <SealBadge entries={entries} readIds={readIds} lang={lang} scope="subcategory"
            pathPrefix={[science.id, sub.id]} />
          <div className="topic-list">
            {sub.topics.map((topic) => {
              const c = topicCounts(entries, science.id, sub.id, topic.id);
              return (
                <a key={topic.id} className="topic-row" href={href.topic(science.id, sub.id, topic.id)}>
                  <span className="topic-row__main">
                    <span className="ref-badge">{t(lang, "ayahsHadithCounts", { a: c.ayahs, h: c.hadith })}</span>
                    <span className="topic-row__title">{topicName(locale, topic.id, topic.name)}</span>
                    {c.total === 0 && <span className="topic-row__desc">{t(lang, "noEntriesYet")}</span>}
                  </span>
                  <span className="chev-flip"><UiIcon name="chevR" size={18} /></span>
                </a>
              );
            })}
          </div>
        </>
      );
    }

    case "topic": {
      const science = findScience(route.scienceId);
      const sub = science && findSubcategory(science, route.subId);
      const topic = sub && findTopic(sub, route.topicId);
      if (!science || !sub || !topic) return <NotFound whatKey="whatTopic" lang={lang} />;
      const tierRank = (e: Entry) => entryTier(e) === "curated" ? 0
        : entryTier(e) === "qaf-verified" ? 1 : entryTier(e) === "qaf-sampled" ? 2 : 3;
      const topicAll = entries
        .filter((e) => e.topicPath[0] === science.id && e.topicPath[1] === sub.id && e.topicPath[2] === topic.id)
        .sort((a, b) => tierRank(a) - tierRank(b) || a.id.localeCompare(b.id));
      const isCoreTier = (e: Entry) => {
        const tier = entryTier(e);
        return tier === "curated" || tier === "qaf-verified";
      };
      const hasExtended = topicAll.some((e) => !isCoreTier(e));
      const list = settings.showExtendedTiers ? topicAll : topicAll.filter(isCoreTier);
      return (
        <>
          <Breadcrumbs lang={lang} crumbs={[
            { label: scienceName(lang, science.id, science.name), href: href.science(science.id) },
            { label: subcategoryName(lang, sub.id, sub.name), href: href.subcategory(science.id, sub.id) },
            { label: topicName(locale, topic.id, topic.name) },
          ]} />
          <div className="page-head">
            <h1 className="lesson-title">{topicName(locale, topic.id, topic.name)}</h1>
            <a className="icon-btn" href={href.shareTopic(science.id, sub.id, topic.id)} aria-label={t(lang, "shareLabel", { name: topicName(locale, topic.id, topic.name) })}>
              <UiIcon name="share" size={20} />
            </a>
          </div>
          <p className="share-sheet__sub">{t(lang, "concordance")}</p>
          <SealBadge entries={entries} readIds={readIds} lang={lang} scope="topic"
            pathPrefix={[science.id, sub.id, topic.id]} />
          {hasExtended && (
            <div className="filter-row">
              <button
                type="button"
                className={`chip${settings.showExtendedTiers ? " is-active" : ""}`}
                onClick={() => onSettingsChange({ ...settings, showExtendedTiers: !settings.showExtendedTiers })}
              >
                {t(lang, "showExtendedTiers")}
              </button>
            </div>
          )}
          {list.length === 0 ? (
            <div className="panel empty-state">
              <p>{t(lang, "noEntriesTopic", { name: topicName(locale, topic.id, topic.name) })}</p>
            </div>
          ) : cards(list)}
        </>
      );
    }

    case "entry": {
      const renderEntry = (entry: Entry) => {
        const { science, subcategory, topic } = resolvePath(entry.topicPath);
        return (
          <>
            <Breadcrumbs lang={lang} crumbs={[
              ...(science ? [{ label: scienceName(lang, science.id, science.name), href: href.science(science.id) }] : []),
              ...(science && subcategory
                ? [{ label: subcategoryName(lang, subcategory.id, subcategory.name), href: href.subcategory(science.id, subcategory.id) }] : []),
              ...(science && subcategory && topic
                ? [{ label: topicName(locale, topic.id, topic.name), href: href.topic(science.id, subcategory.id, topic.id) }] : []),
            ]} />
            {cards([entry])}
          </>
        );
      };
      const candidates = new Set(normalizeEntryIdCandidates(route.id));
      const entry = entries.find((e) => candidates.has(e.id));
      if (!entry) {
        return (
          <LazyEntryRoute
            id={route.id}
            lang={lang}
            onResolved={onPackResolved}
            renderEntry={renderEntry}
          />
        );
      }
      return renderEntry(entry);
    }

    case "search":
      return <SearchView key={`${route.q}|${route.type}`} entries={entries} lang={lang}
        initialQuery={route.q} initialType={route.type}
        showExtendedTiers={Boolean(settings.showExtendedTiers)} />;

    case "import":
      return <ImportPreview existing={entries} lang={lang} onImported={onImported} />;

    case "vault":
      return (
        <>
          <VaultSettings entries={entries} settings={settings} onSettingsChange={onSettingsChange} />
          <PrivacyPanel lang={lang} onExportAll={() => {
            const blob = new Blob([JSON.stringify({
              exportedAt: new Date().toISOString(), settings, readIds,
              bookmarks: settings.bookmarks, entries,
            }, null, 2)], { type: "application/json" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "sci-qh-my-data.json";
            a.click();
            URL.revokeObjectURL(a.href);
          }} />
        </>
      );

    case "library":
      return <LibraryView lang={lang} />;

    case "settings":
      return <SettingsView settings={settings} onSettingsChange={onSettingsChange} pn={pn} theme={theme} onThemeChange={onThemeChange} />;

    case "halaqah":
      return <HalaqahView entries={entries} lang={lang} token={route.token} />;

    case "keepsake":
      return <KeepsakeView entries={entries} readIds={readIds} lang={lang} theme={theme} onThemeChange={onThemeChange} />;

    case "pioneers":
      return (
        <Suspense fallback={null}>
          <PioneersView entries={entries} lang={lang} selectedId={route.id} />
        </Suspense>
      );

    case "cases":
      return readFeatureFlags().caseBoard ? <CaseBoardView lang={lang} /> : <p>Case Board disabled by feature flag.</p>;
    case "case":
      return readFeatureFlags().caseBoard ? (
        <CaseBoardView lang={lang} caseId={route.caseId} initialView={route.view} focusPinId={route.pinId} />
      ) : (
        <p>Case Board disabled by feature flag.</p>
      );
    case "books":
      return readFeatureFlags().hadithEverywhere ? <BooksView lang={lang} initialBookId={route.bookId} /> : <p>Books disabled by feature flag.</p>;
    case "hadith":
      return readFeatureFlags().hadithEverywhere ? (
        <BooksView lang={lang} initialBookId={route.bookId} initialNumber={route.number} />
      ) : (
        <p>Hadith view disabled by feature flag.</p>
      );
    case "map":
      return (
        <Suspense fallback={<div className="panel">{t(lang, "loading")}</div>}>
          <NeuralErrorBoundary lang={lang}>
            <NeuralMapView entries={entries} lang={lang} focusParam={route.focus} readIds={readIds} bookmarks={settings.bookmarks} />
          </NeuralErrorBoundary>
        </Suspense>
      );

    case "share": {
      const selection = selectShare(locale, entries, route, lang);
      if (!selection) {
        if (route.scope === "card" && route.ids[0]) {
          return (
            <LazyEntryRoute
              id={route.ids[0]}
              lang={lang}
              onResolved={onPackResolved}
              renderEntry={(resolved) => (
                <ShareSheet
                  entries={[resolved]} lang={lang} scope="card"
                  scopeLabel={entryTitle(locale, resolved)} deepLinkPath={href.entry(resolved.id)}
                />
              )}
            />
          );
        }
        return <NotFound whatKey="whatShareTarget" lang={lang} />;
      }
      return (
        <ShareSheet
          entries={selection.entries} lang={lang} scope={route.scope}
          scopeLabel={selection.label} deepLinkPath={selection.deepLinkPath}
        />
      );
    }

    default:
      return <NotFound whatKey="whatPage" lang={lang} />;
  }
}

function selectShare(locale: LocaleContent | null, 
  entries: Entry[],
  route: Extract<Route, { name: "share" }>,
  lang: LangCode,
): { entries: Entry[]; label: string; deepLinkPath: string } | null {
  switch (route.scope) {
    case "card": {
      const candidates = new Set(normalizeEntryIdCandidates(route.ids[0] ?? ""));
      const entry = entries.find((e) => candidates.has(e.id));
      return entry
        ? { entries: [entry], label: entryTitle(locale, entry), deepLinkPath: href.entry(entry.id) }
        : null;
    }
    case "science": {
      const science = findScience(route.ids[0]);
      if (!science) return null;
      return {
        entries: entries.filter((e) => e.topicPath[0] === science.id),
        label: scienceName(lang, science.id, science.name), deepLinkPath: href.science(science.id),
      };
    }
    case "subcategory": {
      const science = findScience(route.ids[0]);
      const sub = science && findSubcategory(science, route.ids[1]);
      if (!science || !sub) return null;
      return {
        entries: entries.filter((e) => e.topicPath[0] === science.id && e.topicPath[1] === sub.id),
        label: `${scienceName(lang, science.id, science.name)} — ${subcategoryName(lang, sub.id, sub.name)}`,
        deepLinkPath: href.subcategory(science.id, sub.id),
      };
    }
    case "topic": {
      const science = findScience(route.ids[0]);
      const sub = science && findSubcategory(science, route.ids[1]);
      const topic = sub && findTopic(sub, route.ids[2]);
      if (!science || !sub || !topic) return null;
      return {
        entries: entries.filter(
          (e) => e.topicPath[0] === science.id && e.topicPath[1] === sub.id && e.topicPath[2] === topic.id,
        ),
        label: `${scienceName(lang, science.id, science.name)} — ${topicName(locale, topic.id, topic.name)}`,
        deepLinkPath: href.topic(science.id, sub.id, topic.id),
      };
    }
    case "collection":
      return { entries, label: t(lang, "fullCollection"), deepLinkPath: href.home };
  }
}


function LazyEntryRoute({
  id,
  lang,
  onResolved,
  renderEntry,
}: {
  id: string;
  lang: LangCode;
  onResolved: (scienceId: string, added: Entry[]) => void;
  renderEntry: (entry: Entry) => ReactNode;
}) {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "found"; entry: Entry }
    | { kind: "not-found" }
    | { kind: "error"; science: string; error: string }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onResolvedRef = useRef(onResolved);
  onResolvedRef.current = onResolved;

  useEffect(() => {
    let cancelled = false;
    setState((prev) => (prev.kind === "found" && prev.entry.id === id ? prev : { kind: "loading" }));
    import("./lib/corpus")
      .then((m) => m.resolveCorpusEntry(id))
      .then((res) => {
        if (cancelled) return;
        if (res.status === "found") {
          setState({ kind: "found", entry: res.entry });
          onResolvedRef.current(res.science, res.packEntries);
        } else if (res.status === "not-found") {
          setState({ kind: "not-found" });
        } else {
          setState({ kind: "error", science: res.science, error: res.error });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setState({ kind: "error", science: "", error: err instanceof Error ? err.message : String(err) });
        }
      });
    return () => { cancelled = true; };
  }, [id, attempt]);

  if (state.kind === "found") {
    return <>{renderEntry(state.entry)}</>;
  }
  if (state.kind === "not-found") {
    return <NotFound whatKey="whatEntry" lang={lang} />;
  }
  if (state.kind === "error") {
    return (
      <div className="panel empty-state" role="alert">
        <h2 className="lesson-title">{t(lang, "errorTitle")}</h2>
        <p className="muted">
          {t(lang, "errorBody")} ({state.science || id})
        </p>
        <div className="tonight-deck__actions" style={{ justifyContent: "center" }}>
          <button type="button" className="btn-gold" onClick={() => setAttempt((n) => n + 1)}>
            {t(lang, "retry")}
          </button>
          <a className="btn-outline-gold" href={href.map()}>{t(lang, "neuralMapTitle")}</a>
        </div>
      </div>
    );
  }
  return (
    <div className="panel empty-state" role="status" aria-live="polite">
      <p>{t(lang, "openingVault")}</p>
    </div>
  );
}

function NotFound({ whatKey, lang }: { whatKey: MsgKey; lang: LangCode }) {
  return (
    <div className="panel empty-state">
      <BrandMark size={40} />
      <h1 className="lesson-title">{t(lang, "notFound")}</h1>
      <p className="muted">{t(lang, "notFoundBody", { what: t(lang, whatKey) })}</p>
      <a className="btn-gold" href={href.home}>
        {t(lang, "backToSciences", { n: taxonomy.sciences.length })}
      </a>
    </div>
  );
}

function PaginatedEntryList({
  list, lang, relatedFor, bookmarks, readIds, onToggleBookmark, onMarkRead,
}: {
  list: Entry[];
  lang: LangCode;
  relatedFor: (e: Entry) => Entry[];
  bookmarks: string[];
  readIds: string[];
  onToggleBookmark: (id: string) => void;
  onMarkRead: (id: string) => void;
}) {
  const [limit, setLimit] = useState(30);
  const visible = list.slice(0, limit);
  const remaining = Math.max(0, list.length - visible.length);
  return (
    <div className="entry-list">
      {visible.map((entry) => (
        <EntryCard
          key={entry.id} entry={entry} lang={lang}
          related={relatedFor(entry)}
          bookmarked={bookmarks.includes(entry.id)}
          isRead={readIds.includes(entry.id)}
          onToggleBookmark={onToggleBookmark}
          onMarkRead={onMarkRead}
        />
      ))}
      {remaining > 0 && (
        <button type="button" className="btn-outline-gold btn-block" onClick={() => setLimit((n) => n + 30)}>
          {t(lang, "loadMore", { n: remaining })}
        </button>
      )}
    </div>
  );
}
