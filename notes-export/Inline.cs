using System.Net;
using System.Text;

namespace HashcodNotesExport;

/// El texto de un bloque llega como datos tipados (trozos Span con su formato), nunca como HTML. Aquí se escribe en Markdown o
/// en HTML escapando cada trozo: el texto nunca se interpreta como etiquetas.
public static class Inline
{
    public static bool SafeHref(string h) =>
        (h.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || h.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase) || h.StartsWith('#'))
        && h.Length <= 2048 && !h.Any(c => char.IsWhiteSpace(c) || char.IsControl(c) || c == '"' || c == '<' || c == '>' || c == '`' || c == '\'');

    public static string Plain(List<Span>? spans) => spans == null ? "" : string.Concat(spans.Select(s => s.T));

    public static string ToMarkdown(List<Span>? spans)
    {
        var sb = new StringBuilder();
        foreach (var s in spans ?? new())
        {
            if (string.IsNullOrEmpty(s.T)) continue;
            var lines = s.T.Split('\n');
            for (int k = 0; k < lines.Length; k++)
            {
                if (k > 0) sb.Append("  \n");
                sb.Append(Wrap(lines[k], s));
            }
        }
        return sb.ToString();
    }

    // Markdown no admite marcas pegadas a espacios: los espacios de los bordes quedan fuera de las marcas.
    static string Wrap(string text, Span s)
    {
        if (text.Length == 0) return "";
        var core = text.Trim(' ');
        if (core.Length == 0) return text;
        var lead = text[..(text.Length - text.TrimStart(' ').Length)];
        var trail = text[text.TrimEnd(' ').Length..];
        string inner;
        if (s.Code)
        {
            var tick = "`";
            while (core.Contains(tick)) tick += "`";
            inner = tick + (core.StartsWith('`') || core.EndsWith('`') ? " " + core + " " : core) + tick;
        }
        else inner = EscapeMd(core);
        if (s.S) inner = "~~" + inner + "~~";
        if (s.I) inner = "*" + inner + "*";
        if (s.B) inner = "**" + inner + "**";
        if (!string.IsNullOrEmpty(s.Href) && SafeHref(s.Href)) inner = "[" + inner + "](" + s.Href.Replace(")", "%29").Replace("(", "%28") + ")";
        return lead + inner + trail;
    }

    public static string ToHtml(List<Span>? spans)
    {
        var sb = new StringBuilder();
        foreach (var s in spans ?? new())
        {
            if (string.IsNullOrEmpty(s.T)) continue;
            var t = WebUtility.HtmlEncode(s.T).Replace("\n", "<br>");
            if (s.Code) t = "<code>" + t + "</code>";
            if (s.S) t = "<s>" + t + "</s>";
            if (s.U) t = "<u>" + t + "</u>";
            if (s.I) t = "<em>" + t + "</em>";
            if (s.B) t = "<strong>" + t + "</strong>";
            if (!string.IsNullOrEmpty(s.Color) && ColorOk(s.Color)) t = "<mark class=\"c-" + s.Color + "\">" + t + "</mark>";
            if (!string.IsNullOrEmpty(s.Href) && SafeHref(s.Href)) t = "<a href=\"" + WebUtility.HtmlEncode(s.Href) + "\" rel=\"noopener noreferrer\">" + t + "</a>";
            sb.Append(t);
        }
        return sb.ToString();
    }

    static readonly HashSet<string> Colors = new() { "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red" };
    static bool ColorOk(string c) => Colors.Contains(c.EndsWith("_bg") ? c[..^3] : c);

    public static string EscapeMd(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var c in s)
        {
            if ("\\`*_[]<>#|~".Contains(c)) sb.Append('\\');
            sb.Append(c);
        }
        return sb.ToString();
    }
}
