# Welcome AI brand icons

The Claude, OpenAI, Gemini and Grok vectors embedded in
`components/platform-intro-integrations.js` come from
[Lobe Icons](https://github.com/lobehub/lobe-icons), MIT licensed.

Pinned source commit: `8a1b2821bb768c484fe8da20c5e1838b6bf551a9`.

Source files under `packages/static-svg/icons/`:

- `claude-color.svg`
- `openai.svg`
- `gemini-color.svg`
- `grok.svg`

Their paths, fills and gradients are retained. Root dimensions, inline layout
styles and titles are removed so the existing decorative card component controls
size and accessibility; `aria-hidden="true"` and `focusable="false"` are added.
Gradient IDs are scoped by the component's existing per-instance replacement.
These are local display assets and make no external requests or service
connections. Brand names and marks belong to their respective owners.
