# Anatomy (MIT, Ryan — wheresryan22/anatomy)

Upstream: https://github.com/wheresryan22/anatomy

Anatomy is a Claude Code Agent Skill that builds crafted, interactive isometric
SVG/WebGL/3D figures explaining a technical idea as a real physical object.

This directory vendors two things from the upstream repository, both MIT
licensed and used as-is:

- `examples/*.css`, `*.svg`, `*.js` — the CSS, static SVG markup and live
  interaction script extracted from 7 of the repository's prebuilt, committed
  example pages (`examples/<name>/<name>-light.html` upstream). The Toolbook's
  "Anatomy" tool (`center-empty-state-build/AnatomyTool.jsx`) loads these at
  runtime for its gallery tab. The script files are loaded via a same-origin
  `<script type="module" src="...">` tag rather than inlined, so they run
  under this platform's strict Content-Security-Policy (no inline scripts,
  no iframes: `frame-ancestors 'none'`) without weakening it.
- The projection, shading and solid-building math in
  `center-empty-state-build/anatomy-kit/` is copied from upstream `kit/iso-kit.mjs`,
  `kit/lathe.mjs` and `kit/tube.mjs` (framework-free ESM, zero dependencies) and
  powers the "Generador" tab, which asks an LLM (the user's own key, the same
  flow as Cuaderno de IA / Diagramas) to describe a new figure as bounded,
  validated JSON, then draws it with this same real isometric math.

See `LICENSE` in this directory for the full MIT text.
