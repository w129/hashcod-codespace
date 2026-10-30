package dev.hashcodcodespace.hashcodcommand

/**
 * Icons rendered from the live web Hatch editor (res/drawable-nodpi/hatch_*.png): the 8 command-bar
 * brand marks, one language mark per pane (the web's inline SVGs for the 6 core panes and the Icons8
 * PNGs for the 32 extras), the slate action icons and the package-manager tab icons.
 */
object HatchIcons {
    val BAR: List<Pair<String, Int>> = listOf(
        "Next.js" to R.drawable.hatch_bar_next_js,
        "Cloudflare" to R.drawable.hatch_bar_cloudflare,
        "GitHub" to R.drawable.hatch_bar_github,
        "JavaScript" to R.drawable.hatch_bar_javascript,
        "Java" to R.drawable.hatch_bar_java,
        "Bash" to R.drawable.hatch_bar_bash,
        "CSS" to R.drawable.hatch_bar_css,
        "Docker" to R.drawable.hatch_bar_docker,
    )

    private val LANG: Map<String, Int> = mapOf(
        "tsx" to R.drawable.hatch_lang_tsx,
        "javascript" to R.drawable.hatch_lang_javascript,
        "css" to R.drawable.hatch_lang_css,
        "java" to R.drawable.hatch_lang_java,
        "html" to R.drawable.hatch_lang_html,
        "python" to R.drawable.hatch_lang_python,
        "rust" to R.drawable.hatch_lang_rust,
        "go" to R.drawable.hatch_lang_go,
        "c" to R.drawable.hatch_lang_c,
        "cpp" to R.drawable.hatch_lang_cpp,
        "csharp" to R.drawable.hatch_lang_csharp,
        "coffee" to R.drawable.hatch_lang_coffee,
        "dart" to R.drawable.hatch_lang_dart,
        "dockerfile" to R.drawable.hatch_lang_dockerfile,
        "erlang" to R.drawable.hatch_lang_erlang,
        "graphql" to R.drawable.hatch_lang_graphql,
        "haskell" to R.drawable.hatch_lang_haskell,
        "json" to R.drawable.hatch_lang_json,
        "julia" to R.drawable.hatch_lang_julia,
        "kotlin" to R.drawable.hatch_lang_kotlin,
        "lisp" to R.drawable.hatch_lang_lisp,
        "lua" to R.drawable.hatch_lang_lua,
        "markdown" to R.drawable.hatch_lang_markdown,
        "matlab" to R.drawable.hatch_lang_matlab,
        "pascal" to R.drawable.hatch_lang_pascal,
        "perl" to R.drawable.hatch_lang_perl,
        "php" to R.drawable.hatch_lang_php,
        "powershell" to R.drawable.hatch_lang_powershell,
        "r" to R.drawable.hatch_lang_r,
        "ruby" to R.drawable.hatch_lang_ruby,
        "scala" to R.drawable.hatch_lang_scala,
        "shellscript" to R.drawable.hatch_lang_shellscript,
        "solidity" to R.drawable.hatch_lang_solidity,
        "sql" to R.drawable.hatch_lang_sql,
        "swift" to R.drawable.hatch_lang_swift,
        "typescript" to R.drawable.hatch_lang_typescript,
        "vb" to R.drawable.hatch_lang_vb,
        "ada" to R.drawable.hatch_lang_ada,
    )

    fun forPane(id: String): Int? = LANG[id]

    val TAB: Map<String, Int> = mapOf(
        "run" to R.drawable.hatch_action_run,
        "shadcn" to R.drawable.hatch_cbc_shadcn,
        "pnpm" to R.drawable.hatch_cbc_pnpm,
        "npm" to R.drawable.hatch_cbc_npm,
        "yarn" to R.drawable.hatch_cbc_yarn,
        "bun" to R.drawable.hatch_cbc_bun,
    )
}
