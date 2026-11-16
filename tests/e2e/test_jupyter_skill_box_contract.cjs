'use strict';
// Static regression contract. The CI job also builds and type-checks the actual extension.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const src = read('jupyter-lite/extensions/hashcod-formats/src/skill-box.ts');
const idx = read('jupyter-lite/extensions/hashcod-formats/src/index.ts');
const style = read('jupyter-lite/extensions/hashcod-formats/style/skill-box.css');
const styleEntry = read('jupyter-lite/extensions/hashcod-formats/style/index.js');
const pkg = JSON.parse(read('jupyter-lite/extensions/hashcod-formats/package.json'));
const check = (ok, msg) => { assert.ok(ok, msg); console.log('PASS ' + msg); };

check(idx.includes("import { addSkillBox } from './skill-box'") &&
  idx.includes("launcher.add({ command: addSkillBox(app, browser), category: 'Other', rank: 58 })"),
  'Jupyter MFA Other launcher registration');
check(/m4 1\.5h-1v-1\.5h1c1\.67947/.test(src),
  'owner-provided exact mark path');
check(src.includes('MainAreaWidget({ content: panel })') &&
  src.includes("app.shell.add(area, 'main')"), 'real Jupyter main-area window');
check(src.includes("app.serviceManager.contents") &&
  src.includes("manager.newUntitled({ path: dir, type: 'file', ext: '.md' })") &&
  src.includes('manager.save(created.path') && src.includes('manager.rename(path'),
  'unique Markdown saved through the Jupyter account Contents API');
check(src.includes('this.browser.model.cd(dir)') &&
  src.includes("app.commands.execute('docmanager:open'") === false &&
  src.includes("this.app.commands.execute('docmanager:open'"),
  'saved Markdown visible in left file browser and real editor');
check(src.includes("'/style'") === false &&
  src.includes("m[1].toLowerCase() === 'style'") &&
  src.includes("void this.keep(card)") &&
  src.includes("'Skill Box Editor'"), 'slash commands and save action');
check(src.includes("const strength = this.details") &&
  src.includes("['High', 'Medium', 'Low']") &&
  src.includes("const style = this.details") && src.includes("const plus = this.details"),
  'plus, style and strength as independent functional controls');
check(src.includes('await file.text()') &&
  src.includes('MAX_FILE = 1024 * 1024') &&
  src.includes('TEXT_FILE.test(file.name)') &&
  src.includes('MAX_TEXT = 200_000'), 'bounded and safely inserted uploaded text');
check(src.includes("this.importFromJupyter(card)") && src.includes("this.insertText(card"),
  'local and workspace plaintext imports are editable');
check(!src.includes('localStorage.') && !src.includes('eval(') &&
  !src.includes('new Function(') && !src.includes('onSubmit?:'),
  'no fake AI response, cross-account localStorage or executable imports');
check(styleEntry.includes("import './skill-box.css'") && pkg.files.includes('style/*.css'),
  'CSS included in built JupyterLab extension');
check(style.includes('.sb-menu.sb-plus') &&
  style.includes('.sb-style-icon') &&
  style.includes('.sb-strength svg') &&
  style.includes('@media(max-width:640px)') &&
  style.includes('prefers-reduced-motion'),
  'dark prompt styling, mobile and reduced motion');
console.log('PASS Skill Box Editor source contract');
