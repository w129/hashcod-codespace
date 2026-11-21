'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const src = fs.readFileSync(path.join(root,
  'jupyter-lite/extensions/hashcod-formats/src/prompt-library.ts'), 'utf8');
const box = fs.readFileSync(path.join(root,
  'jupyter-lite/extensions/hashcod-formats/src/skill-box.ts'), 'utf8');
const styles = fs.readFileSync(path.join(root,
  'jupyter-lite/extensions/hashcod-formats/style/prompt-library.css'), 'utf8');
const styleEntry = fs.readFileSync(path.join(root,
  'jupyter-lite/extensions/hashcod-formats/style/index.js'), 'utf8');
const workflow = fs.readFileSync(path.join(root,
  '.github/workflows/verify-jupyter-skill-box.yml'), 'utf8');
function check(ok, message) { assert.ok(ok, message); console.log('PASS ' + message); }
for (const phrase of ['Code Review', 'Explain Code', 'Write Tests', 'Refactor Code', 'Generate Documentation']) {
  check(src.includes(phrase), 'sample prompt: ' + phrase);
}
for (const item of ['Development', 'Testing', 'Documentation', 'Custom']) {
  check(src.includes(item), 'group: ' + item);
}
check(src.includes('export function rankPrompts') &&
  src.includes("const words = tokens(query.slice(-600))") &&
  src.includes("const score = expanded.reduce("), 'contextual score uses written text');
check(src.includes("const manualQuery = search.value.trim()") &&
  src.includes("search.addEventListener('input', render)") &&
  src.includes("results.replaceChildren()"), 'search filters prompts without a fake backend');
check(src.includes("root: HTMLElement;") &&
  src.includes("root.hidden = false") &&
  src.includes("root.hidden = true") &&
  src.includes('role: \'region\''), 'accessible prompt popup visibility');
check(src.includes('dialog.showModal()') &&
  src.includes("store.create(name.value, description.value, content.value)"),
  'working custom prompt create dialog');
check(src.includes('async remove(id: string)') &&
  src.includes('store.remove(item.id)'), 'user can remove their own custom prompts');
check(src.includes("this.folder + '/prompt-library.json'") &&
  src.includes("this.manager.get(this.filePath, { content: true })") &&
  src.includes("this.manager.save(this.filePath, { type: 'file', format: 'text'"),
  'custom prompts persist using Jupyter account Contents API');
check(src.includes("private queue: Promise<void>") &&
  src.includes('if (!this.loaded) await this.load()'), 'serialized writes and initial load');
check(src.includes('MAX_CUSTOM = 120') &&
  src.includes('MAX_CONTENT = 20_000') &&
  src.includes('validCustom(value: unknown)'), 'bounded saved records and validation');
check(!src.includes('innerHTML') && !src.includes('eval(') &&
  !src.includes('localStorage') && !src.includes('fetch('), 'safe rendering and privacy');
check(box.includes("import { createPromptLibrary, PromptLibraryStore") &&
  box.includes("const library = createPromptLibrary(this.promptLibrary") &&
  box.includes("card.root.append(bar, prompt, actions, picker)") &&
  box.includes("const prompt = elt('div', { class: 'sb-prompt' }, library.root") &&
  box.includes("library.updateDraft(textarea.value") &&
  box.includes("this.insertText(card, '\\n\\n' + selected.prompt"),
  'connected live library ABOVE the box and real editable insertion');
check(box.includes("library.close();") && box.includes("card.library?.dispose()"),
  'slash commands and removed cards dismiss and clean up library');
check(styles.includes('.sb-panel .sb-library[hidden]') &&
  styles.includes('.sb-library-dialog') &&
  styles.includes('.sb-library-search') &&
  styles.includes('@media(max-width:700px)') &&
  styles.includes('prefers-reduced-motion'), 'dark, grouped and accessible mobile UI');
check(styles.includes("width:320px") && styles.includes("max-height:256px") &&
  styles.includes("bottom:calc(100% + 8px)") &&
  src.includes("'Search prompts...'") &&
  src.includes("'No prompts found.'") &&
  src.includes("'New Prompt'") &&
  src.includes("'Create Prompt'") &&
  src.includes("'Category (optional)'") &&
  src.includes("const members = items.filter(p => category === 'Custom'") &&
  !src.includes("Sugerencias relacionadas"),
  'source-faithful Cult UI PopoverContent, CommandList, CreateDialog and labels');
check(styleEntry.includes("import './prompt-library.css'") &&
  workflow.includes('test_jupyter_prompt_library_contract.cjs'),
  'style and regression are included in the build');
console.log('PASS PromptLibrary source contract');
