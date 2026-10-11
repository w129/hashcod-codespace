# Changes made by Hashcod to drawDB (AGPL-3.0, §5(a): prominent notice of modification)

This directory is a copy of https://github.com/drawdb-io/drawdb (commit of 2026-10) with only the changes below, made so the app can be served
inside the Hashcod platform at `/apps/drawdb/` without third-party requests. Their source is this directory; the platform also serves it as
`/apps/drawdb/source.tar.gz` (AGPL-3.0 §13).

1. `vite.config.js`: `base` comes from `DRAWDB_BASE` (default `/`).
2. `src/App.jsx`: `BrowserRouter` gets `basename` from the Vite base path.
3. `src/main.jsx`: removed `@vercel/analytics` (no telemetry); imports the icon fonts locally.
4. `index.html`: removed the jsdelivr / cdnjs stylesheet links (bootstrap-icons and Font Awesome are now npm dependencies bundled by Vite);
   `robots` is `noindex`; (favicon and config.js keep their absolute URLs: Vite prefixes them with the base).
5. `src/monaco.js` (new): configures `@monaco-editor/react` to load Monaco from `<base>monaco/vs` (copied from the `monaco-editor` npm package at
   build time by `scripts/build.sh`) instead of the jsdelivr CDN.
6. `package.json`: dependencies `bootstrap-icons`, `@fortawesome/fontawesome-free`, `monaco-editor` added; `@vercel/analytics` removed.
7. `scripts/build.sh` (new): builds and copies Monaco into the output.
8. `src/utils/locale.js` (new) + `Versions.jsx`, `ControlPanel.jsx`: dates use a locale tag that `Intl` accepts (the detected `en-US@POSIX` made luxon throw and blanked the editor).
9. `public/config.js`: `gistBackendUrl` points at `/api/drawdb-share`, the platform's own implementation of the gist API the app uses for Share and Versions (`drawdb-share.php`).
