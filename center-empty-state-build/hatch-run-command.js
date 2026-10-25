// Builds real, runnable shell commands for a Hatch Command pane — one per package-manager tab
// (pnpm/npm/yarn/bun), not just a single generic command, so switching tabs in the top CodeBlockCommand
// widget stays genuinely executable in every format shown there, same as the "run" tab itself.
//
// Each command writes the pane's current code to its filename via a quoted heredoc (so the command
// carries the exact code, edits included, not a placeholder) then invokes the right
// interpreter/compiler/build step. For languages whose run step really is an `npx <pkg>`-style
// invocation (tsx, stylelint, http-server, marked, graphql-schema-linter) each manager gets its own
// idiomatic equivalent (`pnpm dlx`, `yarn dlx`, `bunx --bun`). For everything else (compilers,
// interpreters with no package-manager story) all four tabs show the same runnable command — still
// correct and copyable from whichever tab is open.
const HEREDOC_MARKER = 'HASHCOD_RUN_EOF';

function heredoc(filename, code) {
  const body = code.endsWith('\n') ? code : `${code}\n`;
  return `cat > ${filename} << '${HEREDOC_MARKER}'\n${body}${HEREDOC_MARKER}`;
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
  const head = heredoc(filename, code);
  const runner = RUNNERS[lang];
  const result = runner ? runner(filename) : { plain: `cat ${filename}` };
  const variants = result.npx ? npxVariants(result.npx) : plainVariants(result.plain);
  return {
    npm: `${head}\n${variants.npm}`,
    pnpm: `${head}\n${variants.pnpm}`,
    yarn: `${head}\n${variants.yarn}`,
    bun: `${head}\n${variants.bun}`,
  };
}
