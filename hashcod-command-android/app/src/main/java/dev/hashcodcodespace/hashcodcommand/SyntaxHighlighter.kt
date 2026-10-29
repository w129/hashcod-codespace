package dev.hashcodcodespace.hashcodcommand

import android.text.Editable
import android.text.Spannable
import android.text.style.ForegroundColorSpan
import java.util.regex.Pattern

/**
 * Same data-driven approach as the web platform's hatch-language-syntax.js/tokenizeToParts: one
 * generic regex built from each language's comment/string/keyword/type config (LangSyntax.kt),
 * instead of 38 hand-written grammars. Not pixel-identical to the web's colors, but a real,
 * working highlighter for every pane.
 */
private object SyntaxColors {
    const val COMMENT = 0xFF6B7280.toInt()
    const val STRING = 0xFF16A34A.toInt()
    const val NUMBER = 0xFF2563EB.toInt()
    const val KEYWORD = 0xFFDB2777.toInt()
    const val TYPE = 0xFF9333EA.toInt()
}

private fun buildRegex(cfg: LangSyntax): Regex {
    val alt = mutableListOf<String>()
    cfg.blockComment?.let { (open, close) -> alt.add(Pattern.quote(open) + "[\\s\\S]*?" + Pattern.quote(close)) }
    cfg.lineComment?.let { alt.add(Pattern.quote(it) + "[^\\n]*") }
    if (cfg.strings.contains("\"")) alt.add("\"(?:\\\\.|[^\"\\\\])*\"")
    if (cfg.strings.contains("'")) alt.add("'(?:\\\\.|[^'\\\\])*'")
    if (cfg.strings.contains("`")) alt.add("`(?:\\\\.|[^`\\\\])*`")
    if (cfg.keywords.isNotEmpty()) alt.add("\\b(?:" + cfg.keywords.joinToString("|") { Pattern.quote(it) } + ")\\b")
    if (cfg.types.isNotEmpty()) alt.add("\\b(?:" + cfg.types.joinToString("|") { Pattern.quote(it) } + ")\\b")
    alt.add("\\b\\d+(?:\\.\\d+)?\\b")
    return Regex("(?:" + alt.joinToString("|") + ")")
}

private fun classify(token: String, cfg: LangSyntax): Int {
    cfg.blockComment?.let { if (token.startsWith(it.first)) return SyntaxColors.COMMENT }
    cfg.lineComment?.let { if (token.startsWith(it)) return SyntaxColors.COMMENT }
    val first = token.firstOrNull()
    if (first == '"' || first == '\'' || first == '`') return SyntaxColors.STRING
    if (first != null && first.isDigit()) return SyntaxColors.NUMBER
    if (cfg.types.contains(token)) return SyntaxColors.TYPE
    return SyntaxColors.KEYWORD
}

private val regexCache = HashMap<String, Regex>()

fun applyHighlighting(editable: Editable, lang: String) {
    val spans = editable.getSpans(0, editable.length, ForegroundColorSpan::class.java)
    for (span in spans) editable.removeSpan(span)
    val cfg = LANG_SYNTAX[lang] ?: DEFAULT_LANG_SYNTAX
    val regex = regexCache.getOrPut(lang) { buildRegex(cfg) }
    for (match in regex.findAll(editable)) {
        if (match.value.isEmpty()) continue
        val color = classify(match.value, cfg)
        editable.setSpan(ForegroundColorSpan(color), match.range.first, match.range.last + 1, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}
