const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const typography = require('@tailwindcss/typography');

async function main() {
  const config = {
    content: [{ raw: '<article class="hmd-prose hmd-prose-neutral hmd-prose-sm hmd-prose-base hmd-prose-lg hmd-prose-xl hmd-prose-2xl"></article>' }],
    corePlugins: { preflight: false },
    theme: { extend: { typography: { DEFAULT: { css: { maxWidth: 'none' } } } } },
    plugins: [typography({ className: 'hmd-prose' })],
  };
  const result = await postcss([tailwind(config)]).process('@tailwind components;', { from: undefined });
  result.root.walkRules(rule => {
    // Keep the original plugin selectors within this editor and above its legacy Markdown rules.
    rule.selector = rule.selector.replace(/\.hmd-prose(?=[-\s.:#[\]>+~]|$)/g, '.hmd-shell .hmd-preview-content.hmd-prose');
  });
  const css = '/* Generated from @tailwindcss/typography 0.5.20 (MIT). Run node build-typography.cjs. */\n' + result.root.toString() +
    '\n.hmd-shell .hmd-preview-content.hmd-prose .hmd-markdown{font-size:inherit;line-height:inherit;color:inherit}\n';
  fs.writeFileSync(path.join(__dirname, 'markdown-typography.css'), css);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
