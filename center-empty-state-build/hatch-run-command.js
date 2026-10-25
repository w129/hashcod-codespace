// Builds a real, runnable shell command for a Hatch Command pane: write the pane's current code to its
// filename via a quoted heredoc (so the command actually carries the exact code, not a placeholder), then
// invoke the right interpreter/compiler for that language. Covers all 38 panes (6 core + 32 extra
// languages). For formats with no natural "run" story (JSON, YAML-like config, Markdown, GraphQL, SQL,
// Dockerfile) the "run" is the closest sensible action (validate / build / render / apply).
const HEREDOC_MARKER = 'HASHCOD_RUN_EOF';

function heredoc(filename, code) {
  const body = code.endsWith('\n') ? code : `${code}\n`;
  return `cat > ${filename} << '${HEREDOC_MARKER}'\n${body}${HEREDOC_MARKER}`;
}

function stripExt(filename) {
  return filename.replace(/\.[^./]+$/, '');
}

const RUNNERS = {
  tsx: (f) => `npx --yes tsx ${f}`,
  javascript: (f) => `node ${f}`,
  css: (f) => `npx --yes stylelint ${f}`,
  java: (f) => `javac ${f} && java ${stripExt(f)}`,
  html: (f) => `npx --yes http-server . -o ${f}`,
  python: (f) => `python3 ${f}`,
  rust: (f) => `rustc ${f} -o hashcod_run && ./hashcod_run`,
  go: (f) => `go run ${f}`,
  c: (f) => `gcc ${f} -o hashcod_run && ./hashcod_run`,
  cpp: (f) => `g++ ${f} -o hashcod_run && ./hashcod_run`,
  csharp: (f) => `csc ${f} && mono ${stripExt(f)}.exe`,
  coffee: (f) => `coffee ${f}`,
  dart: (f) => `dart run ${f}`,
  dockerfile: () => `docker build -t hashcod-run . && docker run --rm hashcod-run`,
  erlang: (f) => `erlc ${f} && erl -noshell -s ${stripExt(f)} start -s init stop`,
  graphql: (f) => `npx --yes graphql-schema-linter ${f}`,
  haskell: (f) => `runghc ${f}`,
  json: (f) => `python3 -m json.tool ${f}`,
  julia: (f) => `julia ${f}`,
  kotlin: (f) => `kotlinc ${f} -include-runtime -d ${stripExt(f)}.jar && java -jar ${stripExt(f)}.jar`,
  lisp: (f) => `sbcl --script ${f}`,
  lua: (f) => `lua ${f}`,
  markdown: (f) => `npx --yes marked ${f}`,
  matlab: (f) => `matlab -batch "run('${stripExt(f)}')"`,
  pascal: (f) => `fpc ${f} && ./${stripExt(f)}`,
  perl: (f) => `perl ${f}`,
  php: (f) => `php ${f}`,
  powershell: (f) => `pwsh ${f}`,
  r: (f) => `Rscript ${f}`,
  ruby: (f) => `ruby ${f}`,
  scala: (f) => `scala ${f}`,
  shellscript: (f) => `bash ${f}`,
  solidity: (f) => `solc --bin ${f}`,
  sql: (f) => `sqlite3 hashcod_run.db < ${f}`,
  swift: (f) => `swift ${f}`,
  typescript: (f) => `npx --yes tsx ${f}`,
  vb: (f) => `vbnc ${f} && mono ${stripExt(f)}.exe`,
  ada: (f) => `gnatmake ${f} && ./${stripExt(f)}`,
};

export function buildRunCommand({ lang, filename, code }) {
  const runner = RUNNERS[lang] ?? ((f) => `cat ${f}`);
  return `${heredoc(filename, code)}\n${runner(filename)}`;
}
