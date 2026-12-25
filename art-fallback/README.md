# Art fallback — generated placeholder art

This folder holds the original code-generated placeholder PNGs (the same files that
`scripts/generate-assets.mjs` draws). They are **outside** `public/assets/`, so the game server
never serves them.

Navi's art pack replaced every file in `public/assets/` (and added the 12 enemy sheets under
`public/assets/sprites/enemies-bogey/`). The art manifest ids did not change.

## Restore the placeholders

From the project root:

```bash
npm run art:restore-fallback    # copies art-fallback/** over public/assets/, then runs art:check
```

or copy the files by hand:

```bash
cp -r art-fallback/. public/assets/
npm run art:check
```

`public/assets/sprites/enemies-bogey/` and its 96 `enemy.mon-b*` manifest entries stay in place;
the restored placeholder files still match their manifest sizes, so the check passes.
`node scripts/generate-assets.mjs` also redraws the placeholder PNGs into `public/assets/`
(and rewrites the legacy `data/manifest.json`), but the copy here is the exact previous state.
