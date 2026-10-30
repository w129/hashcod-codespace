package dev.hashcodcodespace.hashcodcommand

import android.graphics.Typeface
import android.text.Editable
import android.text.Spannable
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import java.util.regex.Pattern

/**
 * The 6 core panes use the exact regexes and classifiers of the web's tokenizeTsx / tokenizeJava /
 * tokenizeJavaScript / tokenizePython / tokenizeCss / tokenizeHtml (center-empty-state-build/entry.jsx),
 * so they color identically. The 32 extra languages use the data-driven tokenizer built from
 * LangSyntax.kt, the same approach as the web's hatch-language-syntax.js. Colors are the web's
 * .hatch-token-* palette (HatchTheme).
 */
private class Tokenizer(val regex: Regex, val classify: (String) -> Int)

private fun startsQuote(t: String) = t.startsWith("'") || t.startsWith("\"") || t.startsWith("`")
private fun isNumber(t: String) = t.firstOrNull()?.isDigit() == true

private val CORE: Map<String, Tokenizer> = mapOf(
    "tsx" to Tokenizer(
        Regex("""(/\*[\s\S]*?\*/|//[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b(?:import|from|as|type|function|return|export|const|let|var|interface|extends|new|if|else|true|false|null|undefined)\b|\b(?:React|ComponentProps|MyComponentProps|MyComponent|string)\b|</?[A-Za-z][^>]*>|\b\d+(?:\.\d+)?\b)"""),
    ) { t ->
        when {
            t.startsWith("//") || t.startsWith("/*") -> HatchTheme.TOKEN_COMMENT
            t.startsWith("'") || t.startsWith("\"") -> HatchTheme.TOKEN_STRING
            t.startsWith("<") -> HatchTheme.TOKEN_TAG
            isNumber(t) -> HatchTheme.TOKEN_NUMBER
            t in setOf("React", "ComponentProps", "MyComponentProps", "MyComponent", "string") -> HatchTheme.TOKEN_TYPE
            else -> HatchTheme.TOKEN_KEYWORD
        }
    },
    "java" to Tokenizer(
        Regex("""(/\*[\s\S]*?\*/|//[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|\b(?:public|private|protected|class|static|void|int|long|double|float|boolean|char|byte|short|new|return|if|else|for|while|do|switch|case|break|continue|package|import|extends|implements|try|catch|finally|throw|throws|final|this|super|null|true|false)\b|\b(?:String|System|Main|Object|Integer|Double|Boolean|Exception|RuntimeException)\b|\b\d+(?:\.\d+)?\b)"""),
    ) { t ->
        when {
            t.startsWith("//") || t.startsWith("/*") -> HatchTheme.TOKEN_COMMENT
            t.startsWith("\"") || t.startsWith("'") -> HatchTheme.TOKEN_STRING
            isNumber(t) -> HatchTheme.TOKEN_NUMBER
            t in setOf("String", "System", "Main", "Object", "Integer", "Double", "Boolean", "Exception", "RuntimeException") -> HatchTheme.TOKEN_TYPE
            else -> HatchTheme.TOKEN_KEYWORD
        }
    },
    "javascript" to Tokenizer(
        Regex("""(/\*[\s\S]*?\*/|//[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|import|export|from|async|await|try|catch|finally|throw|typeof|instanceof|true|false|null|undefined)\b|\b(?:console|Math|Array|Object|String|Number|Boolean|Promise|Date|JSON)\b|\b\d+(?:\.\d+)?\b)"""),
    ) { t ->
        when {
            t.startsWith("//") || t.startsWith("/*") -> HatchTheme.TOKEN_COMMENT
            startsQuote(t) -> HatchTheme.TOKEN_STRING
            isNumber(t) -> HatchTheme.TOKEN_NUMBER
            t in setOf("console", "Math", "Array", "Object", "String", "Number", "Boolean", "Promise", "Date", "JSON") -> HatchTheme.TOKEN_TYPE
            else -> HatchTheme.TOKEN_KEYWORD
        }
    },
    "python" to Tokenizer(
        Regex("""(#[^\n]*|'''[\s\S]*?'''|""${'"'}[\s\S]*?""${'"'}|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b(?:def|class|return|if|elif|else|for|while|in|import|from|as|try|except|finally|raise|with|lambda|yield|async|await|pass|break|continue|and|or|not|is|None|True|False)\b|\b(?:print|len|range|str|int|float|list|dict|set|tuple|bool|main)\b|\b\d+(?:\.\d+)?\b)"""),
    ) { t ->
        when {
            t.startsWith("#") -> HatchTheme.TOKEN_COMMENT
            t.startsWith("'") || t.startsWith("\"") -> HatchTheme.TOKEN_STRING
            isNumber(t) -> HatchTheme.TOKEN_NUMBER
            t in setOf("print", "len", "range", "str", "int", "float", "list", "dict", "set", "tuple", "bool", "main") -> HatchTheme.TOKEN_TYPE
            else -> HatchTheme.TOKEN_KEYWORD
        }
    },
    "css" to Tokenizer(
        Regex("""(/\*[\s\S]*?\*/|#[0-9a-fA-F]{3,8}\b|\b(?:px|rem|em|vh|vw|%|s|ms|deg)\b|\b(?:display|position|width|height|margin|padding|color|background|font|font-size|font-family|line-height|border|border-radius|gap|grid|grid-template-columns|grid-template-rows|align-items|justify-content|min-height|max-width|overflow|opacity|transform|transition)\b|:[a-zA-Z-]+|\.[a-zA-Z_-][\w-]*|#[a-zA-Z_-][\w-]*|\b\d+(?:\.\d+)?\b)"""),
    ) { t ->
        val hex = Regex("^#[0-9a-fA-F]{3,8}$").matches(t)
        when {
            t.startsWith("/*") -> HatchTheme.TOKEN_COMMENT
            t.startsWith(".") || (t.startsWith("#") && !hex) -> HatchTheme.TOKEN_TAG
            hex -> HatchTheme.TOKEN_STRING
            isNumber(t) -> HatchTheme.TOKEN_NUMBER
            t.startsWith(":") -> HatchTheme.TOKEN_TYPE
            else -> HatchTheme.TOKEN_KEYWORD
        }
    },
    "html" to Tokenizer(
        Regex("""(<!--[\s\S]*?-->|<!doctype[^>]*>|</?[A-Za-z][^>]*>|\b(?:class|id|href|src|alt|title|name|content|charset|lang|type|rel|value|placeholder)\b|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')""", RegexOption.IGNORE_CASE),
    ) { t ->
        when {
            t.startsWith("<!--") -> HatchTheme.TOKEN_COMMENT
            t.startsWith("<") -> HatchTheme.TOKEN_TAG
            t.startsWith("\"") || t.startsWith("'") -> HatchTheme.TOKEN_STRING
            else -> HatchTheme.TOKEN_TYPE
        }
    },
)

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

private fun dataDriven(cfg: LangSyntax) = Tokenizer(buildRegex(cfg)) { t ->
    when {
        cfg.blockComment?.let { t.startsWith(it.first) } == true -> HatchTheme.TOKEN_COMMENT
        cfg.lineComment?.let { t.startsWith(it) } == true -> HatchTheme.TOKEN_COMMENT
        startsQuote(t) -> HatchTheme.TOKEN_STRING
        isNumber(t) -> HatchTheme.TOKEN_NUMBER
        cfg.types.contains(t) -> HatchTheme.TOKEN_TYPE
        else -> HatchTheme.TOKEN_KEYWORD
    }
}

private val tokenizerCache = HashMap<String, Tokenizer>()

fun applyHighlighting(editable: Editable, lang: String) {
    editable.getSpans(0, editable.length, ForegroundColorSpan::class.java).forEach(editable::removeSpan)
    editable.getSpans(0, editable.length, StyleSpan::class.java).forEach(editable::removeSpan)
    val tokenizer = tokenizerCache.getOrPut(lang) { CORE[lang] ?: dataDriven(LANG_SYNTAX[lang] ?: DEFAULT_LANG_SYNTAX) }
    for (match in tokenizer.regex.findAll(editable)) {
        if (match.value.isEmpty()) continue
        val color = tokenizer.classify(match.value)
        val end = match.range.last + 1
        editable.setSpan(ForegroundColorSpan(color), match.range.first, end, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        // .hatch-token-comment is the one italic token on the web.
        if (color == HatchTheme.TOKEN_COMMENT) editable.setSpan(StyleSpan(Typeface.ITALIC), match.range.first, end, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}
