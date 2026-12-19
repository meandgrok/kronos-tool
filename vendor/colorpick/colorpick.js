/* Shared DEX color picker (cc.clr core). No framework.
 * window.ColorPick = { hsvToRgb, rgbToHsv, parseHex, formatHex, formatRgb,
 *   mount, openPopover, closeAll, placePopover, libBase }
 */
(function (global) {
  "use strict";

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  function hsvToRgb(h, s, v) {
    var c = v * s;
    var hp = (((h % 360) + 360) % 360) / 60;
    var x = c * (1 - Math.abs((hp % 2) - 1));
    var r = 0, g = 0, b = 0;
    if (hp < 1) { r = c; g = x; }
    else if (hp < 2) { r = x; g = c; }
    else if (hp < 3) { g = c; b = x; }
    else if (hp < 4) { g = x; b = c; }
    else if (hp < 5) { r = x; b = c; }
    else { r = c; b = x; }
    var m = v - c;
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255)
    };
  }

  function rgbToHsv(r, g, b) {
    var rr = r / 255, gg = g / 255, bb = b / 255;
    var max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb), d = max - min;
    var h = 0;
    if (d !== 0) {
      if (max === rr) h = ((gg - bb) / d) % 6;
      else if (max === gg) h = (bb - rr) / d + 2;
      else h = (rr - gg) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: h, s: max === 0 ? 0 : d / max, v: max };
  }

  function parseHex(raw) {
    var s = String(raw || "").trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.split("").map(function (ch) { return ch + ch; }).join("");
    if (/^[0-9a-fA-F]{4}$/.test(s)) s = s.split("").map(function (ch) { return ch + ch; }).join("");
    if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(s)) return null;
    var r = parseInt(s.slice(0, 2), 16);
    var g = parseInt(s.slice(2, 4), 16);
    var b = parseInt(s.slice(4, 6), 16);
    var a = s.length === 8 ? parseInt(s.slice(6, 8), 16) / 255 : 1;
    return { r: r, g: g, b: b, a: a };
  }

  function pad2(n) {
    return n.toString(16).padStart(2, "0");
  }

  function formatHex(r, g, b, a, withHash) {
    var base = (withHash === false ? "" : "#") + (pad2(r) + pad2(g) + pad2(b)).toUpperCase();
    if (a != null && a < 0.999) {
      return base + pad2(Math.round(a * 255)).toUpperCase();
    }
    return base;
  }

  function formatRgb(r, g, b, a, withAlpha) {
    if (withAlpha === false) return "rgb(" + r + ", " + g + ", " + b + ")";
    var aa = Math.round((a == null ? 1 : a) * 1000) / 1000;
    return "rgba(" + r + ", " + g + ", " + b + ", " + aa + ")";
  }

  function parseRgbString(raw) {
    var m = /^\s*rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)\s*$/i.exec(raw || "");
    if (!m) return null;
    var a = 1;
    if (m[4] != null) a = m[4].indexOf("%") >= 0 ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: clamp(+m[1], 0, 255), g: clamp(+m[2], 0, 255), b: clamp(+m[3], 0, 255), a: clamp(a, 0, 1) };
  }

  function parseColor(raw) {
    return parseHex(raw) || parseRgbString(raw);
  }

  function fromValue(value, alpha) {
    var p = parseColor(value);
    if (!p) p = { r: 106, g: 140, b: 255, a: 1 };
    var hsv = rgbToHsv(p.r, p.g, p.b);
    hsv.a = alpha != null ? clamp(alpha, 0, 1) : p.a;
    return hsv;
  }

  function placePopover(anchorRect, size, viewport, gap) {
    gap = gap == null ? 8 : gap;
    var left = anchorRect.right + gap;
    if (left + size.w > viewport.w - gap) left = anchorRect.left - size.w - gap;
    if (left < gap) left = gap;
    var top = anchorRect.top;
    if (top + size.h > viewport.h - gap) top = Math.max(gap, viewport.h - size.h - gap);
    return { left: Math.round(left), top: Math.round(top) };
  }

  function libBase() {
    if (typeof document === "undefined") return "";
    var scripts = document.getElementsByTagName("script");
    var i, src;
    for (i = scripts.length - 1; i >= 0; i--) {
      src = scripts[i].src || "";
      if (src.indexOf("colorpick.js") !== -1) return src.replace(/[^/]+(?:\?.*)?$/, "");
    }
    return "/mypi/libs/colorpick/";
  }

  function loadCss(href) {
    if (typeof document === "undefined") return;
    if (document.querySelector('link[data-cp-css="1"]')) return;
    var l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = href || (libBase() + "colorpick.css");
    l.setAttribute("data-cp-css", "1");
    (document.head || document.documentElement).appendChild(l);
  }

  var palettesCache = null;
  function loadPalettes(base) {
    if (palettesCache) return palettesCache;
    var root = base || libBase();
    palettesCache = fetch(root + "palettes/index.json", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : { palettes: [] }; })
      .then(function (idx) {
        var list = (idx && idx.palettes) || [];
        return Promise.all(list.map(function (p) {
          return fetch(root + "palettes/" + p.file, { cache: "no-store" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (doc) {
              if (!doc || doc.schema !== "dcc-colorpick-palette.v1") return null;
              return doc;
            })
            .catch(function () { return null; });
        })).then(function (docs) { return docs.filter(Boolean); });
      })
      .catch(function () { return []; });
    return palettesCache;
  }

  function emit(state) {
    var rgb = hsvToRgb(state.h, state.s, state.v);
    rgb.a = state.a;
    rgb.hex = formatHex(rgb.r, rgb.g, rgb.b, rgb.a, true);
    rgb.rgba = formatRgb(rgb.r, rgb.g, rgb.b, rgb.a, true);
    return rgb;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function bindSv(box, get, set) {
    function read(ev) {
      var rect = box.getBoundingClientRect();
      var x = clamp(ev.clientX - rect.left, 0, rect.width);
      var y = clamp(ev.clientY - rect.top, 0, rect.height);
      var st = get();
      st.s = rect.width ? x / rect.width : 0;
      st.v = rect.height ? 1 - y / rect.height : 0;
      set(st);
    }
    box.addEventListener("pointerdown", function (ev) {
      box.setPointerCapture(ev.pointerId);
      read(ev);
    });
    box.addEventListener("pointermove", function (ev) {
      if (ev.buttons & 1) read(ev);
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { fallback(text); });
    }
    fallback(text);
    return Promise.resolve();
  }
  function fallback(text) {
    var area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    try { document.execCommand("copy"); } catch (e) {}
    area.remove();
  }

  function applyHand(node, rgb, name) {
    var hex = formatHex(rgb.r, rgb.g, rgb.b, 1, true);
    node.setAttribute("data-hand", "color");
    node.setAttribute("data-hand-hex", hex);
    node.setAttribute("data-hand-name", name || hex);
  }

  function build(opts) {
    opts = opts || {};
    var state = fromValue(opts.value, opts.alpha);
    var root = el("div", "cp");
    root.setAttribute("role", opts.mode === "popover" ? "dialog" : "group");
    root.setAttribute("aria-label", "Color picker");
    root.tabIndex = -1;

    var stage = el("div", "cp-stage");
    var swatch = el("button", "cp-swatch");
    swatch.type = "button";
    swatch.title = "Drag this color";
    var sv = el("div", "cp-sv");
    sv.setAttribute("role", "slider");
    sv.setAttribute("aria-label", "Saturation and brightness");
    var cur = el("div", "cp-sv-cursor");
    sv.appendChild(cur);
    stage.appendChild(swatch);
    stage.appendChild(sv);

    function slider(name, min, max, cls) {
      var lab = el("label", "cp-slider " + (cls || ""));
      lab.appendChild(el("span", "", name));
      var inp = document.createElement("input");
      inp.type = "range"; inp.min = String(min); inp.max = String(max); inp.step = "1";
      lab.appendChild(inp);
      return { lab: lab, inp: inp };
    }
    var hue = slider("Hue", 0, 360, "cp-hue");
    var alpha = slider("Alpha", 0, 100, "cp-alpha");

    function chip(label) {
      var wrap = el("div", "cp-chip");
      wrap.appendChild(el("span", "", label));
      var row = el("div", "cp-chip-row");
      var inp = document.createElement("input");
      inp.type = "text"; inp.spellcheck = false; inp.setAttribute("aria-label", label);
      var btn = el("button", "", "Copy");
      btn.type = "button";
      row.appendChild(inp); row.appendChild(btn);
      wrap.appendChild(row);
      return { wrap: wrap, inp: inp, btn: btn };
    }
    var reads = el("div", "cp-readouts");
    var hexChip = chip("Hex");
    var rgbChip = chip("RGBA");
    var copied = el("p", "cp-copied", "");
    reads.appendChild(hexChip.wrap);
    reads.appendChild(rgbChip.wrap);
    reads.appendChild(copied);

    var pickBtn = el("button", "cp-pick", "Pick from desktop");
    pickBtn.type = "button";
    var note = el("p", "cp-note", "");
    var canEye = typeof window !== "undefined" && window.EyeDropper;
    var canHook = typeof opts.pickDesktop === "function";
    pickBtn.hidden = !(canEye || canHook);

    var tabs = el("div", "cp-tabs");
    tabs.setAttribute("role", "tablist");
    var grid = el("div", "cp-swatches");

    root.appendChild(stage);
    root.appendChild(hue.lab);
    root.appendChild(alpha.lab);
    root.appendChild(reads);
    root.appendChild(pickBtn);
    root.appendChild(note);
    root.appendChild(tabs);
    root.appendChild(grid);

    var copyTimer = 0, quiet = false, activeTab = "saved";
    var packs = [];
    var savedColors = [];

    function current() { return emit(state); }

    function paint(fromInput) {
      var rgb = current();
      root.style.setProperty("--cp-h", String(state.h));
      root.style.setProperty("--cp-swatch", rgb.rgba);
      swatch.style.setProperty("--cp-swatch", rgb.rgba);
      cur.style.left = (state.s * 100) + "%";
      cur.style.top = ((1 - state.v) * 100) + "%";
      hue.inp.value = String(Math.round(state.h));
      alpha.inp.value = String(Math.round(state.a * 100));
      if (!fromInput) {
        hexChip.inp.value = formatHex(rgb.r, rgb.g, rgb.b, rgb.a, true);
        rgbChip.inp.value = formatRgb(rgb.r, rgb.g, rgb.b, rgb.a, true);
      }
      applyHand(swatch, rgb, rgb.hex);
      if (!quiet && opts.onInput) opts.onInput(rgb);
    }

    function setState(next, fromInput) {
      state.h = next.h; state.s = next.s; state.v = next.v; state.a = next.a;
      paint(fromInput);
    }

    function flashCopied() {
      copied.textContent = "Copied";
      clearTimeout(copyTimer);
      copyTimer = setTimeout(function () { copied.textContent = ""; }, 1200);
    }

    bindSv(sv, function () { return state; }, function (st) { setState(st); });
    hue.inp.addEventListener("input", function () {
      state.h = Number(hue.inp.value); paint();
    });
    alpha.inp.addEventListener("input", function () {
      state.a = Number(alpha.inp.value) / 100; paint();
    });
    hexChip.inp.addEventListener("change", function () {
      var p = parseHex(hexChip.inp.value);
      if (!p) { paint(); return; }
      var hsv = rgbToHsv(p.r, p.g, p.b); hsv.a = p.a;
      setState(hsv);
    });
    rgbChip.inp.addEventListener("change", function () {
      var p = parseRgbString(rgbChip.inp.value) || parseHex(rgbChip.inp.value);
      if (!p) { paint(); return; }
      var hsv = rgbToHsv(p.r, p.g, p.b); hsv.a = p.a;
      setState(hsv);
    });
    hexChip.btn.addEventListener("click", function () {
      copyText(hexChip.inp.value).then(flashCopied);
    });
    rgbChip.btn.addEventListener("click", function () {
      copyText(rgbChip.inp.value).then(flashCopied);
    });

    pickBtn.addEventListener("click", function () {
      pickBtn.disabled = true;
      note.textContent = "";
      var done = function (p) {
        pickBtn.disabled = false;
        if (p && p.r != null) {
          var hsv = rgbToHsv(p.r, p.g, p.b);
          hsv.a = p.a != null ? p.a : 1;
          setState(hsv);
        }
      };
      var fail = function (msg) {
        pickBtn.disabled = false;
        note.textContent = msg || "Pick failed.";
      };
      if (canEye) {
        var drop = new window.EyeDropper();
        drop.open().then(function (res) {
          var p = parseHex(res && res.sRGBHex);
          if (p) done(p); else fail();
        }).catch(function (err) {
          if (err && err.name === "AbortError") fail("Pick cancelled.");
          else if (canHook) hook();
          else fail();
        });
        return;
      }
      hook();
      function hook() {
        note.textContent = "Click anywhere. Esc cancels.";
        Promise.resolve(opts.pickDesktop()).then(function (p) {
          note.textContent = "";
          if (p && p.ok === false) fail(p.cancelled ? "Pick cancelled." : (p.error || "Pick failed."));
          else done(p);
        }).catch(function () { fail(); });
      }
    });

    function swatchButton(color) {
      var b = el("button", "cp-chip-swatch");
      b.type = "button";
      var hex = color.hex || formatHex(color.r || 0, color.g || 0, color.b || 0, color.a, true);
      var p = parseColor(hex) || color;
      var css = (p.a != null && p.r != null)
        ? formatRgb(p.r, p.g, p.b, p.a, true)
        : hex;
      b.style.setProperty("--cp-swatch", css);
      b.title = (color.name ? color.name + " · " : "") + hex;
      b.setAttribute("aria-label", b.title);
      if (p && p.r != null) applyHand(b, p, color.name || hex);
      else {
        b.setAttribute("data-hand", "color");
        b.setAttribute("data-hand-hex", hex.slice(0, 7));
        b.setAttribute("data-hand-name", color.name || hex);
      }
      b.addEventListener("click", function () {
        var got = parseColor(hex);
        if (!got && color.r != null) got = { r: color.r, g: color.g, b: color.b, a: color.a == null ? 1 : color.a };
        if (!got) return;
        var hsv = rgbToHsv(got.r, got.g, got.b); hsv.a = got.a == null ? 1 : got.a;
        setState(hsv);
      });
      return b;
    }

    function paintGrid() {
      grid.replaceChildren();
      var list = [];
      if (activeTab === "saved") list = savedColors;
      else {
        var pack = packs.filter(function (p) { return p.id === activeTab; })[0];
        list = (pack && pack.colors) || [];
      }
      if (!list.length) {
        var msg = el("p", "cp-empty",
          activeTab === "saved" ? "No saved colors." : "This pack is empty.");
        grid.appendChild(msg);
        return;
      }
      list.forEach(function (c) { grid.appendChild(swatchButton(c)); });
    }

    function paintTabs() {
      tabs.replaceChildren();
      function add(id, label) {
        var b = el("button", "cp-tab" + (activeTab === id ? " is-on" : ""), label);
        b.type = "button";
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", activeTab === id ? "true" : "false");
        b.addEventListener("click", function () { activeTab = id; paintTabs(); paintGrid(); });
        tabs.appendChild(b);
      }
      add("saved", "Saved");
      packs.forEach(function (p) { add(p.id, p.name); });
      paintGrid();
    }

    function loadSaved() {
      if (!opts.saved || typeof opts.saved.load !== "function") {
        savedColors = [];
        return Promise.resolve();
      }
      return Promise.resolve(opts.saved.load()).then(function (doc) {
        savedColors = (doc && doc.colors) || [];
      }).catch(function () { savedColors = []; });
    }

    loadPalettes(opts.palettesUrl || libBase()).then(function (docs) {
      packs = docs;
      paintTabs();
    });
    loadSaved().then(paintTabs);

    paint();

    return {
      root: root,
      get: current,
      set: function (value, alpha) {
        quiet = true;
        state = fromValue(typeof value === "string" ? value : formatHex(value.r, value.g, value.b, value.a, true),
          alpha != null ? alpha : (value && value.a));
        paint();
        quiet = false;
      },
      reloadSaved: function () { return loadSaved().then(paintGrid); },
      focus: function () { root.focus(); hexChip.inp.focus(); }
    };
  }

  var openInst = null;

  function closeAll() {
    var _oc = closeAll._onClose; closeAll._onClose = null; if (typeof _oc === 'function') { try { _oc(); } catch (e) {} }

    if (!openInst) return;
    if (openInst._onDoc) {
      document.removeEventListener("pointerdown", openInst._onDoc, true);
      document.removeEventListener("keydown", openInst._onKey, true);
    }
    if (openInst.anchor) {
      openInst.anchor.removeAttribute("aria-expanded");
    }
    if (openInst.wrap && openInst.wrap.parentNode) openInst.wrap.parentNode.removeChild(openInst.wrap);
    openInst = null;
  }

  function mount(host, opts) {
    loadCss((opts && opts.cssHref) || (libBase() + "colorpick.css"));
    opts = opts || {};
    opts.mode = opts.mode || "inline";
    host.innerHTML = "";
    var inst = build(opts);
    host.appendChild(inst.root);
    return inst;
  }

  function openPopover(anchor, opts) {
    if (typeof document === "undefined") return null;
    loadCss((opts && opts.cssHref) || (libBase() + "colorpick.css"));
    closeAll();
    opts = Object.assign({}, opts || {}, { mode: "popover" });
    if (opts.onClose) closeAll._onClose = opts.onClose;
    var wrap = el("div", "cp-pop");
    wrap.setAttribute("role", "presentation");
    document.body.appendChild(wrap);
    var inst = build(opts);
    wrap.appendChild(inst.root);
    var a = anchor.getBoundingClientRect();
    var r = inst.root.getBoundingClientRect();
    var pos = placePopover(
      { left: a.left, right: a.right, top: a.top, bottom: a.bottom, w: a.width, h: a.height },
      { w: r.width || 280, h: r.height || 420 },
      { w: window.innerWidth, h: window.innerHeight }
    );
    wrap.style.left = pos.left + "px";
    wrap.style.top = pos.top + "px";
    if (anchor) {
      anchor.setAttribute("aria-expanded", "true");
      anchor.setAttribute("aria-haspopup", "dialog");
    }
    var rec = {
      wrap: wrap, inst: inst, anchor: anchor,
      _onDoc: function (ev) {
        if (!wrap.contains(ev.target) && ev.target !== anchor && !(anchor && anchor.contains(ev.target))) {
          closeAll();
        }
      },
      _onKey: function (ev) {
        if (ev.key === "Escape") { ev.preventDefault(); closeAll(); anchor && anchor.focus(); }
      }
    };
    openInst = rec;
    setTimeout(function () {
      document.addEventListener("pointerdown", rec._onDoc, true);
      document.addEventListener("keydown", rec._onKey, true);
      inst.focus();
    }, 0);
    return inst;
  }

  var api = {
    hsvToRgb: hsvToRgb,
    rgbToHsv: rgbToHsv,
    parseHex: parseHex,
    parseColor: parseColor,
    formatHex: formatHex,
    formatRgb: formatRgb,
    placePopover: placePopover,
    libBase: libBase,
    loadPalettes: loadPalettes,
    mount: mount,
    openPopover: openPopover,
    closeAll: closeAll
  };
  global.ColorPick = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

if (typeof module !== "undefined" && module.exports) module.exports = globalThis.ColorPick;
