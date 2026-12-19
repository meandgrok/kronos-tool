/* Tiny host wiring for the shared colorpick popover. Load after colorpick.js. */
(function (global) {
  "use strict";
  var CP = global.ColorPick;
  if (!CP) return;

  function six(hex) {
    var h = String(hex || "");
    if (h.charAt(0) !== "#") h = "#" + h;
    if (/^#([0-9a-fA-F]{3})$/.test(h)) {
      return ("#" + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]).toLowerCase();
    }
    if (/^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.test(h)) return h.slice(0, 7).toLowerCase();
    return h;
  }

  CP.savedFavs = {
    load: function () {
      return fetch("/api/colorpick/favorites", { cache: "no-store" })
        .then(function (res) { return res.ok ? res.json() : { colors: [] }; })
        .catch(function () { return { colors: [] }; });
    }
  };

  CP.paintSwatch = function (el, hex) {
    if (!el) return;
    el.style.setProperty("--sw", six(hex) || hex || "transparent");
  };

  CP.wireInput = function (anchor, input, opts) {
    opts = opts || {};
    if (!anchor || !input) return;
    var timer;
    function paint() { CP.paintSwatch(anchor, input.value || opts.fallback || "#888888"); }
    function commit() {
      if (!opts.commit) return;
      input.dispatchEvent(new Event(opts.commit, { bubbles: true }));
    }
    paint();
    anchor.addEventListener("click", function () {
      CP.openPopover(anchor, {
        value: input.value || opts.fallback || "#888888",
        onInput: function (col) {
          var hex = six(col.hex);
          input.value = hex;
          paint();
          input.dispatchEvent(new Event(opts.event || "input", { bubbles: true }));
          if (opts.commit) {
            clearTimeout(timer);
            timer = setTimeout(commit, opts.commitWait || 400);
          }
          if (typeof opts.onInput === "function") opts.onInput(col, hex);
        },
        onClose: function () {
          if (opts.commit) {
            clearTimeout(timer);
            commit();
          }
        },
        saved: opts.saved || CP.savedFavs
      });
    });
  };
})(typeof window !== "undefined" ? window : this);
