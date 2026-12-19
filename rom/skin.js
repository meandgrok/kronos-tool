/* ABUJO looks 20261112 - switchable skins for kronos.abj.
 * "notebook" is the original look (app.css alone) and stays the default.
 * "detective" adds skins/detective.css, whose rules all sit under html[data-abj-skin="detective"].
 * The choice lives in ABUJO/look.json via /api/skin (never inside the book).
 * Switch: ABUJO menu > Look, or Ctrl+Shift+L. ?skin=<name> previews one without saving. */
(function () {
  "use strict";
  if (window.ABJ_SKIN) return;
  var SKINS = [
    { code: "notebook", label: "Notebook (original)" },
    { code: "detective", label: "Detective log book" },
  ];
  var DEF = "notebook";
  var KEY = "abujo.skin";
  var root = document.documentElement;
  var current = DEF;

  function known(code) {
    for (var i = 0; i < SKINS.length; i++) if (SKINS[i].code === code) return code;
    return DEF;
  }

  function rerender() {
    try {
      // app.js globals; skip while the composer is open so typed text is not lost
      if (typeof render === "function" && typeof book !== "undefined" && book && !composerOpen) render();
    } catch (e) {}
  }

  function apply(code, quiet) {
    code = known(code);
    var changed = code !== current;
    current = code;
    if (code === DEF) root.removeAttribute("data-abj-skin");
    else root.setAttribute("data-abj-skin", code);
    try { localStorage.setItem(KEY, code); } catch (e) {}
    if (changed && !quiet) rerender();
  }

  function save(code) {
    try {
      fetch("/api/skin", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skin: code }),
      }).catch(function () {});
    } catch (e) {}
  }

  function set(code) {
    code = known(code);
    apply(code);
    save(code);
  }

  var preview = null;
  try { preview = new URLSearchParams(location.search).get("skin"); } catch (e) {}
  if (preview) {
    apply(preview, true);
  } else {
    try { apply(localStorage.getItem(KEY) || DEF, true); } catch (e) { apply(DEF, true); }
    try {
      fetch("/api/skin", { cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (d && d.skin) apply(d.skin); })
        .catch(function () {});
    } catch (e) {}
  }

  // Deck Host / Surface menu (caption.js rebuilds extras on every open)
  window.DECK_ROM_MENU_EXTRAS = (window.DECK_ROM_MENU_EXTRAS || []).concat([
    {
      label: "Look",
      items: SKINS.map(function (s) {
        return {
          labelFn: function () { return (current === s.code ? "\u2713 " : "\u2003") + s.label; },
          run: function () { set(s.code); },
        };
      }),
    },
  ]);

  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey && e.shiftKey && !e.altKey && (e.key === "L" || e.key === "l")) {
      e.preventDefault();
      set(current === "detective" ? "notebook" : "detective");
    }
  });

  // System Theme (dsc-load) wins over the local detective overlay while a
  // skin is painted. Rom's own look restores notebook/detective from current.
  function systemSkinOn() {
    var pick = root.getAttribute("data-dsc-pick") || "";
    return pick !== "" && pick !== "native";
  }
  function syncSystem() {
    if (systemSkinOn()) {
      root.removeAttribute("data-abj-skin");
    } else if (current === DEF) {
      root.removeAttribute("data-abj-skin");
    } else {
      root.setAttribute("data-abj-skin", current);
    }
  }
  var _apply = apply;
  apply = function (code, quiet) {
    _apply(code, quiet);
    syncSystem();
  };
  syncSystem();
  if (window.MutationObserver) {
    new MutationObserver(syncSystem).observe(root, { attributes: true, attributeFilter: ["data-dsc-pick"] });
  }

  window.ABJ_SKIN = { get: function () { return current; }, set: set, list: SKINS };
})();
