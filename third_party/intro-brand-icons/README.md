# Welcome brand icons

The Claude, OpenAI, Gemini, Grok, GitHub, Hugging Face, DeepSeek, Mistral AI,
Perplexity and Meta vectors embedded in
`components/platform-intro-integrations.js` come from
[Lobe Icons](https://github.com/lobehub/lobe-icons), MIT licensed.

Pinned source commit: `8a1b2821bb768c484fe8da20c5e1838b6bf551a9`.

Source files under `packages/static-svg/icons/`:

- `claude-color.svg`
- `openai.svg`
- `gemini-color.svg`
- `grok.svg`
- `github.svg`
- `huggingface-color.svg`
- `deepseek-color.svg`
- `mistral-color.svg`
- `perplexity-color.svg`
- `meta-color.svg`

The Docker and Supabase vectors come from
[Devicon](https://github.com/devicons/devicon), MIT licensed (see
`LICENSE-devicon`). Pinned source commit:
`6a37858047b0e8d9c9c0e68f4a071fc410652e89`.

- `icons/docker/docker-plain.svg`
- `icons/supabase/supabase-original.svg`

Their paths, fills and gradients are retained. Root dimensions, inline layout
styles and titles are removed so the existing decorative card component controls
size and accessibility; `aria-hidden="true"` and `focusable="false"` are added.
Supabase's gradient IDs are prefixed with `supabase-` to avoid collisions with
other cards. All gradient IDs are then scoped by the component's existing
per-instance replacement.
These are local display assets and make no external requests or service
connections. Brand names and marks belong to their respective owners.
