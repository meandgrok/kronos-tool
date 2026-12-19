# colorpick

Shared DEX color picker for pocket roms. Slice 1 hosts: Surface desk style, CLR CAT.

## Layout

| file | what |
|---|---|
| `colorpick.js` | Plain JS. Sets `window.ColorPick`. No framework. |
| `colorpick.css` | Styled with `var(--dex-*)` and fallbacks for LIGHT and DARK. |
| `palettes/` | Built-in packs (`dcc-colorpick-palette.v1`) + `index.json`. See `palettes/README.md`. |

Saved / filed colors are not stored here. They stay in CLR CAT's `dcc-clr-favorites.v1` (`prod/safe_box/favorites.json`) and are shown in the Saved tab through a host adapter.

## Serve

Read-only, same-origin:

- Launcher: already `GET /mypi/<drawer>/…` (drawer `libs` is allowed).
- Surface: relays `GET /mypi/…` to the launcher (same as `/skins/`).
- CLR CAT: serves `/mypi/libs/colorpick/` directly from this folder.

Load it as:

```html
<link rel="stylesheet" href="/mypi/libs/colorpick/colorpick.css" />
<script src="/mypi/libs/colorpick/colorpick.js"></script>
```

## API

```js
ColorPick.mount(hostEl, {
  mode: "inline",          // or used via openPopover
  value: "#6A8CFF",
  onInput: function (c) {  // {r,g,b,a,hex,rgba} on every change
  },
  saved: {
    load: function () { return fetch("/api/favorites").then(function (r) { return r.json(); }); }
  },
  pickDesktop: function () { return fetch("/api/pick", { method: "POST" }).then(function (r) { return r.json(); }); }
});

ColorPick.openPopover(anchorButton, { value: "#fff", onInput: fn, saved: adapter });
ColorPick.closeAll();
```

`EyeDropper` is used when the browser has it; `pickDesktop` is the optional host hook (CLR CAT `POST /api/pick`).

Swatches (preview and pack chips) carry `data-hand="color"` / `data-hand-hex` / `data-hand-name` so they can be dragged into other roms.

Popover: anchored next to the swatch, closes on Escape or a click outside, moves focus into the dialog.

## Tests

From this folder:

```
python -m unittest discover -s tests
```

(Python schema checks plus `node tests/test_color.js` for conversions and popover placement.)
