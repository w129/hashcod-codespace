const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const destination = path.join(__dirname, '../components/markdown');
fs.mkdirSync(destination, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'control-ui/LICENSE'), path.join(destination, 'CONTROL-UI-LICENSE'));
esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'markdown-worker.js')],
  bundle: true, minify: true, format: 'esm', target: 'es2020',
  outfile: path.join(destination, 'markdown-worker.js'),
  define: { 'process.env.NODE_ENV': '"production"' },
});
const engine = path.join(__dirname, 'node_modules/@electric-sql/pglite');
for (const name of ['pglite.wasm', 'initdb.wasm', 'pglite.data']) {
  fs.copyFileSync(path.join(engine, 'dist', name), path.join(destination, name));
}
fs.copyFileSync(path.join(engine, 'LICENSE'), path.join(destination, 'PGLITE-LICENSE'));
const vector = path.join(__dirname, 'node_modules/@electric-sql/pglite-pgvector');
fs.copyFileSync(path.join(vector, 'dist/vector.tar.gz'), path.join(destination, 'vector.tar.gz'));
fs.copyFileSync(path.join(vector, 'LICENSE'), path.join(destination, 'PGVECTOR-LICENSE'));
for (const name of ['@paradedb/drizzle-paradedb', 'drizzle-orm', 'streamdown']) {
  const source = path.join(__dirname, 'node_modules', name);
  const license = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].find(file => fs.existsSync(path.join(source, file)));
  const licensePath = license ? path.join(source, license) : name === 'drizzle-orm' ? path.join(__dirname, 'control-ui/DRIZZLE-LICENSE') : null;
  if (!licensePath) throw new Error(`Missing license for ${name}`);
  fs.copyFileSync(licensePath, path.join(destination, `${name.replaceAll('/', '-')}-LICENSE`));
}
