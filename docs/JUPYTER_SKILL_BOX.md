# Skill Box Editor — Jupyter MFA / Other

## Visual design

The new "Skill Box Editor" launcher card under **Other** uses the exact 16x16
brace-like SVG supplied by the owner. Each card reproduces the dark Kokonut UI
AI Prompt Input composition: round **+** on the lower left, **Style** group
selector next to it, and **Low / Medium / High** orange signal-bar control to
its right; a pale round arrow saves the skill. The source UI pattern was
provided by the owner, attributed to Kokonut UI (MIT).

This is a **skill text editor**, not an AI provider client: the screenshots'
"Claude Fable" / "High" controls are adapted to **Style group** / **Skill
intensity**. Intensity is recorded as metadata, it does **not** claim to
invoke Claude or consume model inference.

## Functional workflow

1. Open Jupyter MFA, go to the Launcher section **Other**, click **Skill Box Editor**.
2. Create one or several independent cards. Write real editable text.
3. **+** menu: import plaintext files (<=1 MiB each), import a compatible file
   from the currently open Jupyter file browser folder, insert a skill template,
   or add a new card. Uploaded/imported text is inserted into the textarea,
   not merely displayed as a fake filename.
4. Type **/style My Group** as the last line and press Enter; or type **/style**
   to open the group selector. The Style menu can also create groups manually.
5. Set **Low / Medium / High** using the effort-bars control.
6. Type **/keep** as the last line, optionally **/keep New Title**, and press
   Enter; or click the upward arrow. This calls
   \`app.serviceManager.contents.newUntitled/save/rename\` to persist Markdown
   in the current Jupyter account's actual Contents API, not localStorage.
7. Skills are filed under \`<initial browser folder>/Skills/<style-slug>/*.md\`.
   The browser navigates to that folder, and the saved Markdown opens in
   Jupyter's normal text Editor. Style group folders are rediscovered next
   time the tool is opened.
8. Saving reserves a unique Untitled file, then uses the title plus a random
   UUID suffix for its destination. It does not rename two cards to the same
   filename, avoiding JupyterLite's overwrite-on-rename race. If a rename fails,
   the reserved Markdown remains in place. Errors leave the card editable.

**Mobile/accessibility:** native summary menus, 35–38px round touch controls,
16px input text on small screens, visible keyboard focus, status
announcements and reduced-motion support. Existing JupyterLab styles outside
\`.sb-*\` are not touched.

## Prompt Library — contextual suggestions and saved prompts

The library opens **above each text box** while typing where the viewport permits
(and flips below when needed, matching Radix Popover collision behavior). It follows the provided
`PromptLibrary` / `PromptLibrarySearch` / `PromptLibraryGroup` /
`PromptLibraryItem` / `PromptLibraryCreateDialog` composition. It includes
all five sample prompts from the supplied example: Code Review, Explain Code,
Write Tests, Refactor Code and Generate Documentation.

- Recommendations rank the current written text against prompt titles, descriptions,
  categories and body using local keyword matching (with common Spanish/English
  synonyms). No prompts or user drafts are sent to a remote AI model.
- Groups: Development, Testing, Documentation and Custom. The library has a
  manual **Prompts** trigger, search field, empty state, results count and footer
  **New Prompt** CommandItem footer.
- A selected prompt is inserted into the active skill's existing editable text.
  `/style` and `/keep` continue to take precedence over auto-suggestions.
- Custom prompts are created through a real dialog and persisted to
  `Skills/prompt-library.json` using Jupyter's account-scoped Contents API.
  Saved prompts reload on a new session; custom prompts can be deleted.
- Jupyter MFA uses TypeScript/Lumino, so the provided React/shadcn component is
  adapted natively rather than installed verbatim. Its visual composition and
  expected interactive behaviors are preserved without a second React runtime.
- Validation: `node tests/e2e/test_jupyter_prompt_library_contract.cjs` and
  the `Verify Jupyter Skill Box Editor` workflow's TypeScript check.

## Technical integration

- \`jupyter-lite/extensions/hashcod-formats/src/skill-box.ts\`: Lumino
  MainAreaWidget and native JupyterLab command, real Contents API persistence.
- \`jupyter-lite/extensions/hashcod-formats/src/index.ts\`: launcher registration
  at \`category:'Other', rank:58\`.
- \`jupyter-lite/extensions/hashcod-formats/style/skill-box.css\`: scoped visuals.
- \`jupyter-lite/extensions/hashcod-formats/style/index.js\`: includes CSS.
- \`jupyter-lite/extensions/hashcod-formats/package.json\`: includes CSS files
  in the JupyterLab extension package.
- \`Dockerfile\` already builds the extension with \`npm run build\`, then
  runs \`jupyter lite build\`; no new runtime service or secrets required.

**Security boundaries:** never execute imported text, reject binary-looking
content and unknown extensions, cap single files at 1 MiB and total card text
at 200,000 characters, sanitize style names to safe folder slugs, use only
account-scoped Jupyter Contents API and never store skills in browser-wide
localStorage. A Markdown file is user content, **not** an automatically
installed executable agent or skill.

## Quality and ECC

Consulted ECC upstream: \`agents/planner.md\`,
\`agents/typescript-reviewer.md\`, \`agents/a11y-architect.md\`,
\`skills/frontend-design-direction/SKILL.md\`,
\`skills/tdd-workflow/SKILL.md\`,
\`skills/verification-loop/SKILL.md\`. These were consulted as engineering
guides; no independent ECC subprocess was claimed or installed.

Checks:
- \`node tests/e2e/test_jupyter_skill_box_contract.cjs\`
- \`cd jupyter-lite/extensions/hashcod-formats && npm install && npx tsc --noEmit\`
- On Railway, the existing Dockerfile builds the real JupyterLab extension.
- Test in the deployed UI: open Other > Skill Box Editor; import a text file;
  create a Style, choose High; type /keep; inspect the new Markdown in the
  Jupyter MFA left file browser. Also verify mobile controls.
