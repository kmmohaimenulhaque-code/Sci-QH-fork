// Pre-paint language/dir (14 app languages; ar/fa/ur are RTL) and OS-matched
// Ivory/Dark theme so there is no wrong-theme or LTR flash on first paint.
(function () {
  var langs = ["en","fr","ar","fa","es","pt","de","ru","zh","hi","ur","bn","id","ja"];
  var q = new URLSearchParams(location.search).get("lang");
  var saved = null;
  var savedTheme = null;
  try {
    saved = localStorage.getItem("sci-qh-lang");
    savedTheme = localStorage.getItem("sci-qh-theme");
  } catch (e) {}
  var lang = langs.indexOf(q) >= 0 ? q : langs.indexOf(saved) >= 0 ? saved : "en";
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" || lang === "fa" || lang === "ur" ? "rtl" : "ltr";

  var validThemes = [
    "obsidian",
    "calm",
    "fajr",
    "ivory",
    "burgundy",
    "espresso",
    "navy",
    "plum",
    "emerald"
  ];
  var theme = validThemes.indexOf(savedTheme) >= 0
    ? savedTheme
    : (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "ivory" : "obsidian");
  document.documentElement.dataset.theme = theme;
})();
