# colorpick palettes

Built-in packs for the shared DEX color picker (`dcc-colorpick-palette.v1`).

## Schema (`*.json`)

```json
{
  "schema": "dcc-colorpick-palette.v1",
  "id": "short-id",
  "name": "Label",
  "description": "One line.",
  "colors": [
    { "name": "Accent", "hex": "#6a8cff", "tags": ["optional"] }
  ]
}
```

- `hex` is `#RGB`, `#RRGGBB`, or `#RRGGBBAA` (optional alpha).
- `index.json` lists packs in tab order (`dcc-colorpick-index.v1`).
- Saved / filed colors are not stored here. They use CLR CAT's `dcc-clr-favorites.v1` (`favorites.json`) via a host adapter.

## Packs

| id | source |
|---|---|
| dex-dark, dex-light | DEX skin tokens (this pocket's own skins) |
| basics | Ordinary CSS/web color names and their standard hex values |
| grays, classic, retro, pastel, earth, studio | Original values drawn for this lib |

`studio` is a stepped accent scale invented here. It is not Material Design or any other branded system.

All packs are license-safe: original or public-domain values. Do not add a pack that copies a trademarked or copyrighted palette.
