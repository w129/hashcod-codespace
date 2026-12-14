import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ALLOWED_COHORT = {
  '@jupyterlab/application': ['4.5.7'],
  '@jupyterlab/apputils': ['4.5.7', '4.6.7'],
  '@jupyterlab/attachments': ['4.5.7'],
  '@jupyterlab/builder': ['4.5.7'],
  '@jupyterlab/cells': ['4.5.7'],
  '@jupyterlab/codeeditor': ['4.5.7'],
  '@jupyterlab/codemirror': ['4.5.7'],
  '@jupyterlab/coreutils': ['6.5.7'],
  '@jupyterlab/docmanager': ['4.5.7'],
  '@jupyterlab/docregistry': ['4.5.7'],
  '@jupyterlab/documentsearch': ['4.5.7'],
  '@jupyterlab/filebrowser': ['4.5.7'],
  '@jupyterlab/launcher': ['4.5.7'],
  '@jupyterlab/lsp': ['4.5.7'],
  '@jupyterlab/markedparser-extension': ['4.5.7'],
  '@jupyterlab/mermaid': ['4.5.7'],
  '@jupyterlab/nbformat': ['4.5.7'],
  '@jupyterlab/notebook': ['4.5.7'],
  '@jupyterlab/observables': ['5.5.7'],
  '@jupyterlab/outputarea': ['4.5.7'],
  '@jupyterlab/rendermime': ['4.5.7'],
  '@jupyterlab/rendermime-interfaces': ['3.13.7'],
  '@jupyterlab/services': ['7.5.7'],
  '@jupyterlab/settingregistry': ['4.5.7'],
  '@jupyterlab/statedb': ['4.5.7'],
  '@jupyterlab/statusbar': ['4.5.7'],
  '@jupyterlab/toc': ['6.5.7'],
  '@jupyterlab/translation': ['4.5.7'],
  '@jupyterlab/ui-components': ['4.5.7'],
};

const EXTENSIONS = [
  'jupyter-lite/extensions/hashcod-formats',
  'jupyter-lite/extensions/metis-ai-studio',
];

let checks = 0;

for (const relDir of EXTENSIONS) {
  const pkgPath = path.join(root, relDir, 'package.json');
  const lockPath = path.join(root, relDir, 'package-lock.json');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const overrides = pkg.overrides || {};
  assert.ok(overrides['@jupyterlab/nbformat'], `${relDir}: missing @jupyterlab/nbformat override`);
  assert.ok(overrides['@jupyterlab/services'], `${relDir}: missing @jupyterlab/services override`);
  assert.ok(overrides['@jupyterlab/outputarea'], `${relDir}: missing @jupyterlab/outputarea override`);
  checks += 3;

  for (const [dep, allowed] of Object.entries(ALLOWED_COHORT)) {
    const val = overrides[dep];
    assert.ok(val, `${relDir}: missing override for ${dep}`);
    if (val.startsWith('$')) {
      const refName = val.slice(1);
      const direct = (pkg.dependencies && pkg.dependencies[refName]) || (pkg.devDependencies && pkg.devDependencies[refName]);
      assert.ok(allowed.includes(direct), `${relDir}: direct dep ${refName}=${direct} not in ${allowed.join('/')}`);
    } else {
      assert.ok(allowed.includes(val), `${relDir}: override ${dep}=${val} not in ${allowed.join('/')}`);
    }
    checks += 1;
  }

  assert.ok(fs.existsSync(lockPath), `${relDir}: missing committed package-lock.json`);
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  assert.equal(lock.lockfileVersion, 3, `${relDir}: expected lockfileVersion 3`);
  checks += 2;

  const pkgs = lock.packages || {};
  let jlabCount = 0;
  for (const [pkgKey, meta] of Object.entries(pkgs)) {
    if (!pkgKey.includes('node_modules/@jupyterlab/')) continue;
    const name = pkgKey.split('node_modules/').pop();
    const allowed = ALLOWED_COHORT[name];
    assert.ok(allowed, `${relDir}: unexpected @jupyterlab package in lockfile: ${name}@${meta.version}`);
    assert.ok(
      allowed.includes(meta.version),
      `${relDir}: lockfile resolved ${name}@${meta.version}, expected ${allowed.join('/')}`
    );
    jlabCount += 1;
  }
  assert.ok(jlabCount >= 15, `${relDir}: expected >=15 locked @jupyterlab packages, got ${jlabCount}`);
  checks += jlabCount + 1;
}

const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
assert.match(
  dockerfile,
  /cd \/var\/www\/html\/jupyter-lite\/extensions\/hashcod-formats\s*\\\n\s*&& npm ci --no-audit --no-fund/,
  'Dockerfile must run npm ci for hashcod-formats'
);
assert.match(
  dockerfile,
  /cd \/var\/www\/html\/jupyter-lite\/extensions\/metis-ai-studio\s*\\\n\s*&& npm ci --no-audit --no-fund/,
  'Dockerfile must run npm ci for metis-ai-studio'
);
checks += 2;

console.log(`OK jupyterlite pins: ${checks} checks`);
