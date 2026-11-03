import { MODERN_LANGUAGES } from './hatch-modern-languages.js';
// Builds real, runnable shell commands for a Hatch Command pane — one per package-manager tab
// (pnpm/npm/yarn/bun), not just a single generic command, so switching tabs in the top CodeBlockCommand
// widget stays genuinely executable in every format shown there, same as the "run" tab itself.
//
// Each command writes the pane's current code to its filename then invokes the right
// interpreter/compiler/build step. The write step is a single base64-decode line (not a multi-line
// heredoc dump of the whole file) so the command block stays one short line regardless of how long the
// pane's code is — a multi-line dump used to grow the fixed-height command bar tall enough to push the
// code tablets grid out of view. For languages whose run step really is an `npx <pkg>`-style invocation
// (tsx, stylelint, http-server, marked, graphql-schema-linter) each manager gets its own idiomatic
// equivalent (`pnpm dlx`, `yarn dlx`, `bunx --bun`). For everything else (compilers, interpreters with no
// package-manager story) all four tabs show the same runnable command, still correct and copyable from
// whichever tab is open.
function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function writeLine(filename, code) {
  const body = code.endsWith('\n') ? code : `${code}\n`;
  return `printf '%s' '${toBase64(body)}' | base64 -d > ${filename}`;
}

function stripExt(filename) {
  return filename.replace(/\.[^./]+$/, '');
}

function npxVariants(pkgArgs) {
  return {
    npm: `npx --yes ${pkgArgs}`,
    pnpm: `pnpm dlx ${pkgArgs}`,
    yarn: `yarn dlx ${pkgArgs}`,
    bun: `bunx --bun ${pkgArgs}`,
  };
}

function plainVariants(command) {
  return { npm: command, pnpm: command, yarn: command, bun: command };
}

const RUNNERS = {
  tsx: (f) => ({ npx: `tsx ${f}` }),
  javascript: (f) => ({ plain: `node ${f}` }),
  css: (f) => ({ npx: `stylelint ${f}` }),
  java: (f) => ({ plain: `javac ${f} && java ${stripExt(f)}` }),
  html: (f) => ({ npx: `http-server . -o ${f}` }),
  python: (f) => ({ plain: `python3 ${f}` }),
  rust: (f) => ({ plain: `rustc ${f} -o hashcod_run && ./hashcod_run` }),
  go: (f) => ({ plain: `go run ${f}` }),
  c: (f) => ({ plain: `gcc ${f} -o hashcod_run && ./hashcod_run` }),
  cpp: (f) => ({ plain: `g++ ${f} -o hashcod_run && ./hashcod_run` }),
  csharp: (f) => ({ plain: `csc ${f} && mono ${stripExt(f)}.exe` }),
  coffee: (f) => ({ plain: `coffee ${f}` }),
  dart: (f) => ({ plain: `dart run ${f}` }),
  dockerfile: () => ({ plain: `docker build -t hashcod-run . && docker run --rm hashcod-run` }),
  erlang: (f) => ({ plain: `erlc ${f} && erl -noshell -s ${stripExt(f)} start -s init stop` }),
  graphql: (f) => ({ npx: `graphql-schema-linter ${f}` }),
  haskell: (f) => ({ plain: `runghc ${f}` }),
  json: (f) => ({ plain: `python3 -m json.tool ${f}` }),
  julia: (f) => ({ plain: `julia ${f}` }),
  kotlin: (f) => ({ plain: `kotlinc ${f} -include-runtime -d ${stripExt(f)}.jar && java -jar ${stripExt(f)}.jar` }),
  lisp: (f) => ({ plain: `sbcl --script ${f}` }),
  lua: (f) => ({ plain: `lua ${f}` }),
  markdown: (f) => ({ npx: `marked ${f}` }),
  matlab: (f) => ({ plain: `matlab -batch "run('${stripExt(f)}')"` }),
  pascal: (f) => ({ plain: `fpc ${f} && ./${stripExt(f)}` }),
  perl: (f) => ({ plain: `perl ${f}` }),
  php: (f) => ({ plain: `php ${f}` }),
  powershell: (f) => ({ plain: `pwsh ${f}` }),
  r: (f) => ({ plain: `Rscript ${f}` }),
  ruby: (f) => ({ plain: `ruby ${f}` }),
  scala: (f) => ({ plain: `scala ${f}` }),
  shellscript: (f) => ({ plain: `bash ${f}` }),
  solidity: (f) => ({ plain: `solc --bin ${f}` }),
  sql: (f) => ({ plain: `sqlite3 hashcod_run.db < ${f}` }),
  swift: (f) => ({ plain: `swift ${f}` }),
  typescript: (f) => ({ npx: `tsx ${f}` }),
  vb: (f) => ({ plain: `vbnc ${f} && mono ${stripExt(f)}.exe` }),
  ada: (f) => ({ plain: `gnatmake ${f} && ./${stripExt(f)}` }),
};

export function buildRunCommand({ lang, filename, code }) {
  const modern = MODERN_LANGUAGES.find(item => item.id === lang);
  if (modern && filename !== modern.filename) throw new Error('El nombre de archivo no corresponde al bloque de lenguaje.');
  if (modern && !modern.run) throw new Error('Este lenguaje tiene edición y exportación; consulta su compilador experimental en la documentación.');
  const write = writeLine(filename, code);
  const runner = RUNNERS[lang];
  const result = modern ? { plain: modern.run } : runner ? runner(filename) : { plain: `cat ${filename}` };
  const variants = result.npx ? npxVariants(result.npx) : plainVariants(result.plain);
  return {
    npm: `${write} && ${variants.npm}`,
    pnpm: `${write} && ${variants.pnpm}`,
    yarn: `${write} && ${variants.yarn}`,
    bun: `${write} && ${variants.bun}`,
  };
}

