package dev.hashcodcodespace.hashcodcommand

/**
 * Generated from the web platform's hatch-run-command.js: the same runnable shell command per
 * language (write the pane's code to its filename, then invoke the right interpreter/compiler).
 * The web version shows the same command in 4 package-manager-flavored tabs (npm/pnpm/yarn/bun);
 * on mobile, "Run" just shows the one representative command with a copy button.
 */
private fun stripExt(filename: String): String = filename.replace(Regex("\\.[^./]+$"), "")

private val RUNNERS: Map<String, (String) -> String> = mapOf(
    "tsx" to { f -> "npx --yes tsx $f" },
    "typescript" to { f -> "npx --yes tsx $f" },
    "javascript" to { f -> "node $f" },
    "css" to { f -> "npx --yes stylelint $f" },
    "java" to { f -> "javac $f && java ${stripExt(f)}" },
    "html" to { f -> "npx --yes http-server . -o $f" },
    "python" to { f -> "python3 $f" },
    "rust" to { f -> "rustc $f -o hashcod_run && ./hashcod_run" },
    "go" to { f -> "go run $f" },
    "c" to { f -> "gcc $f -o hashcod_run && ./hashcod_run" },
    "cpp" to { f -> "g++ $f -o hashcod_run && ./hashcod_run" },
    "csharp" to { f -> "csc $f && mono ${stripExt(f)}.exe" },
    "coffee" to { f -> "coffee $f" },
    "dart" to { f -> "dart run $f" },
    "dockerfile" to { _ -> "docker build -t hashcod-run . && docker run --rm hashcod-run" },
    "erlang" to { f -> "erlc $f && erl -noshell -s ${stripExt(f)} start -s init stop" },
    "graphql" to { f -> "npx --yes graphql-schema-linter $f" },
    "haskell" to { f -> "runghc $f" },
    "json" to { f -> "python3 -m json.tool $f" },
    "julia" to { f -> "julia $f" },
    "kotlin" to { f -> "kotlinc $f -include-runtime -d ${stripExt(f)}.jar && java -jar ${stripExt(f)}.jar" },
    "lisp" to { f -> "sbcl --script $f" },
    "lua" to { f -> "lua $f" },
    "markdown" to { f -> "npx --yes marked $f" },
    "matlab" to { f -> "matlab -batch \"run('${stripExt(f)}')\"" },
    "pascal" to { f -> "fpc $f && ./${stripExt(f)}" },
    "perl" to { f -> "perl $f" },
    "php" to { f -> "php $f" },
    "powershell" to { f -> "pwsh $f" },
    "r" to { f -> "Rscript $f" },
    "ruby" to { f -> "ruby $f" },
    "scala" to { f -> "scala $f" },
    "shellscript" to { f -> "bash $f" },
    "solidity" to { f -> "solc --bin $f" },
    "sql" to { f -> "sqlite3 hashcod_run.db < $f" },
    "swift" to { f -> "swift $f" },
    "vb" to { f -> "vbnc $f && mono ${stripExt(f)}.exe" },
    "ada" to { f -> "gnatmake $f && ./${stripExt(f)}" },
)

fun buildRunCommand(lang: String, filename: String): String {
    val runner = RUNNERS[lang]
    return runner?.invoke(filename) ?: "cat $filename"
}
