// The 20 original Anatomy objects (center-empty-state-build/anatomy-objects/): each must build real isometric
// SVG from the kit with no NaN coordinates, a unique slug/title, a valid interaction mode, and (where declared)
// a working readout function. The interactive spring controller itself (mechanism.js, DOM-dependent) is
// exercised in the real browser by tests/e2e/test_anatomy_tool_browser.js instead.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');

const load = () => import(`file://${join(__dirname, '../center-empty-state-build/anatomy-objects/index.js')}`);

test('all 20 objects are present with unique, valid metadata', async () => {
  const { OBJECTS } = await load();
  assert.equal(OBJECTS.length, 20, 'exactly 20 original objects');
  const slugs = OBJECTS.map(o => o.slug);
  assert.equal(new Set(slugs).size, 20, 'slugs are unique');
  for (const object of OBJECTS) {
    assert.match(object.slug, /^[a-z0-9-]+$/, `slug "${object.slug}" is a clean identifier`);
    assert.ok(object.title && object.title.length <= 40, `"${object.slug}" has a short title`);
    assert.ok(object.hint && object.hint.length <= 80, `"${object.slug}" has a short hint`);
    assert.ok(['press', 'slide'].includes(object.mode), `"${object.slug}" has a valid mode`);
    assert.equal(typeof object.build, 'function', `"${object.slug}" exports build()`);
  }
});

test('every object builds valid, finite isometric SVG', async () => {
  const { OBJECTS } = await load();
  for (const object of OBJECTS) {
    const built = object.build();
    assert.equal(typeof built.svg, 'string', `"${object.slug}" returns an svg string`);
    assert.match(built.svg, /<svg[^>]*class="iso-svg/, `"${object.slug}" svg carries the iso-svg class`);
    assert.doesNotMatch(built.svg, /NaN/, `"${object.slug}" has no NaN coordinates`);
    assert.doesNotMatch(built.svg, /<style/, `"${object.slug}" embeds no inline <style> (CSP has no 'unsafe-inline' for style-src)`);
    assert.equal(typeof built.applyState, 'function', `"${object.slug}" exports applyState()`);
    if (built.readout) {
      assert.equal(typeof built.readout(0), 'string', `"${object.slug}" readout(0) returns text`);
      assert.equal(typeof built.readout(1), 'string', `"${object.slug}" readout(1) returns text`);
    }
  }
});
