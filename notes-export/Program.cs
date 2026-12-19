using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.Json;
using HashcodNotesExport;

// Entrada: {"exported": "...", "pages": [...]} por stdin. Salida: un .zip por stdout con
//   README.md · index.html · markdown/NN-titulo.md · html/NN-titulo.html · codigos.csv (si hay página de Códigos)
try
{
    using var stdin = Console.OpenStandardInput();
    using var buf = new MemoryStream();
    stdin.CopyTo(buf);
    var input = JsonSerializer.Deserialize(buf.ToArray(), ExportJson.Default.ExportInput) ?? new ExportInput();
    var zip = Exporter.Build(input);
    using var stdout = Console.OpenStandardOutput();
    stdout.Write(zip);
    return 0;
}
catch (Exception e)
{
    Console.Error.WriteLine("exportar: " + e.Message);
    return 2;
}

public static class Exporter
{
    public static byte[] Build(ExportInput input)
    {
        input.Pages ??= new();
        if (input.Pages.Count > 5000) throw new InvalidOperationException("demasiadas páginas");
        foreach (var pg in input.Pages) pg.Blocks ??= new(); // JSON "blocks": null
        var names = new Dictionary<string, string>();
        for (int i = 0; i < input.Pages.Count; i++)
            names[input.Pages[i].Id] = $"{i + 1:000}-{Slug(input.Pages[i].Title)}";
        using var ms = new MemoryStream();
        using (var z = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var readme = new StringBuilder("# Notas de Hashcod\n\n");
            readme.Append("Exportado el ").Append(input.Exported).Append(". Cada página está en Markdown (`markdown/`) y en HTML (`html/`).\n\n");
            var index = new StringBuilder();
            foreach (var p in Tree(input.Pages))
            {
                var (page, depth) = p;
                var name = names[page.Id];
                var title = Title(page);
                readme.Append(new string(' ', depth * 2)).Append("- [").Append(Inline.EscapeMd(title)).Append("](markdown/").Append(name).Append(".md)\n");
                index.Append("<li style=\"margin-left:").Append(depth * 20).Append("px\"><a href=\"html/").Append(name).Append(".html\">")
                     .Append(WebUtility.HtmlEncode(title)).Append("</a></li>\n");
                Add(z, $"markdown/{name}.md", ToMarkdown(page, names));
                Add(z, $"html/{name}.html", ToHtml(page, names));
                if (page.Kind == "codes" && page.Codes is { Count: > 0 }) Add(z, "codigos.csv", Csv(page.Codes));
            }
            Add(z, "README.md", readme.ToString());
            Add(z, "index.html", Shell("Notas de Hashcod", $"<h1>Notas de Hashcod</h1><p class=\"muted\">Exportado el {WebUtility.HtmlEncode(input.Exported)}</p><ul class=\"tree\">{index}</ul>", ""));
        }
        return ms.ToArray();
    }

    static void Add(ZipArchive z, string path, string content)
    {
        var e = z.CreateEntry(path, CompressionLevel.Optimal);
        e.LastWriteTime = new DateTimeOffset(2000, 1, 1, 0, 0, 0, TimeSpan.Zero); // zip reproducible
        using var w = new StreamWriter(e.Open(), new UTF8Encoding(false));
        w.Write(content);
    }

    static string Title(Page p) => string.IsNullOrWhiteSpace(p.Title) ? "Sin título" : p.Title;

    /// Páginas en orden de árbol (madre y luego sus hijas), con su profundidad.
    static IEnumerable<(Page, int)> Tree(List<Page> pages)
    {
        var ids = pages.Select(p => p.Id).ToHashSet();
        var kids = pages.GroupBy(p => p.Parent is { Length: > 0 } par && ids.Contains(par) ? par : "").ToDictionary(g => g.Key, g => g.ToList());
        var seen = new HashSet<string>();
        IEnumerable<(Page, int)> Walk(string parent, int depth)
        {
            if (!kids.TryGetValue(parent, out var list) || depth > 32) yield break;
            foreach (var p in list)
            {
                if (!seen.Add(p.Id)) continue;
                yield return (p, depth);
                foreach (var c in Walk(p.Id, depth + 1)) yield return c;
            }
        }
        return Walk("", 0);
    }

    public static string Slug(string s)
    {
        // Sin ICU (InvariantGlobalization) Normalize no separa los acentos: se pliegan a mano los del español y vecinos.
        const string from = "áàäâãåéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÅÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ";
        const string to = "aaaaaaeeeeiiiiooooouuuuncAAAAAAEEEEIIIIOOOOOUUUUNC";
        var sb = new StringBuilder();
        foreach (var ch in s ?? "")
        {
            var k = from.IndexOf(ch);
            var c = k >= 0 ? to[k] : ch;
            if (char.IsAsciiLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
            else if (sb.Length > 0 && sb[^1] != '-') sb.Append('-');
            if (sb.Length >= 60) break;
        }
        var r = sb.ToString().Trim('-');
        return r.Length == 0 ? "pagina" : r;
    }

    static string Fence(string code)
    {
        var f = "```";
        while (code.Contains(f)) f += "`";
        return f;
    }

    public static string ToMarkdown(Page p, Dictionary<string, string> names)
    {
        var sb = new StringBuilder();
        var emoji = EmojiIcon(p.Icon);
        sb.Append("# ").Append(emoji.Length == 0 ? "" : emoji + " ").Append(Inline.EscapeMd(Title(p))).Append("\n\n");
        int n = 0;
        var inList = false;
        foreach (var b in p.Blocks)
        {
            var isList = b.Type is "bullet" or "number" or "todo" or "toggle";
            if (inList && !isList) sb.Append('\n'); // una línea en blanco cierra la lista
            inList = isList;
            var pad = new string(' ', Math.Clamp(b.Indent, 0, 8) * 2);
            var t = Inline.ToMarkdown(b.Rich);
            n = b.Type == "number" ? n + 1 : 0;
            switch (b.Type)
            {
                case "h1": sb.Append("## ").Append(t).Append("\n\n"); break;
                case "h2": sb.Append("### ").Append(t).Append("\n\n"); break;
                case "h3": sb.Append("#### ").Append(t).Append("\n\n"); break;
                case "th1": sb.Append("## ▸ ").Append(t).Append("\n\n"); break;
                case "th2": sb.Append("### ▸ ").Append(t).Append("\n\n"); break;
                case "th3": sb.Append("#### ▸ ").Append(t).Append("\n\n"); break;
                case "table": AppendMdTable(sb, b); break;
                case "toc":
                    foreach (var h in p.Blocks.Where(x => x.Type is "h1" or "h2" or "h3" or "th1" or "th2" or "th3"))
                        sb.Append(new string(' ', (h.Type[^1] - '1') * 2)).Append("- ").Append(Inline.EscapeMd(Inline.Plain(h.Rich))).Append('\n');
                    sb.Append('\n');
                    break;
                case "breadcrumb": break; // la ruta depende de dónde se abra; en el .zip ya está en las carpetas
                case "audio":
                    sb.Append("🔊 ").Append(Inline.EscapeMd(string.IsNullOrEmpty(b.Title) ? "Audio" : b.Title)).Append(" (dentro de la nota)\n\n");
                    break;
                case "bullet": sb.Append(pad).Append("- ").Append(t).Append('\n'); break;
                case "number": sb.Append(pad).Append(n).Append(". ").Append(t).Append('\n'); break;
                case "todo": sb.Append(pad).Append(b.Checked ? "- [x] " : "- [ ] ").Append(t).Append('\n'); break;
                case "toggle": sb.Append(pad).Append("- ▸ ").Append(t).Append('\n'); break;
                case "quote": sb.Append("> ").Append(t.Replace("\n", "\n> ")).Append("\n\n"); break;
                case "callout": sb.Append("> ").Append(EmojiIcon(b.Icon, "💡")).Append(' ').Append(t).Append("\n\n"); break;
                case "divider": sb.Append("---\n\n"); break;
                case "code":
                    var code = b.Text ?? "";
                    var f = Fence(code);
                    sb.Append(f).Append(b.Lang ?? "").Append('\n').Append(code).Append('\n').Append(f).Append("\n\n");
                    break;
                case "equation": sb.Append("$$\n").Append(b.Text ?? "").Append("\n$$\n\n"); break;
                case "image": if (Inline.SafeHref(b.Url ?? "")) sb.Append("![").Append(Inline.EscapeMd(b.Caption ?? "")).Append("](").Append(b.Url).Append(")\n\n"); break;
                case "file" when !Inline.SafeHref(b.Url ?? ""):
                    sb.Append("📎 ").Append(Inline.EscapeMd(string.IsNullOrEmpty(b.Title) ? "Archivo" : b.Title)).Append(" (dentro de la nota)\n\n");
                    break;
                case "bookmark" or "video" or "file":
                    if (Inline.SafeHref(b.Url ?? "")) sb.Append('[').Append(string.IsNullOrEmpty(b.Title) ? b.Url : b.Title).Append("](").Append(b.Url).Append(")\n\n");
                    break;
                case "page" or "link":
                    if (b.PageRef != null && names.TryGetValue(b.PageRef, out var nm)) sb.Append(b.Type == "link" ? "↗ [" : "📄 [").Append(string.IsNullOrEmpty(b.Title) ? (b.Type == "link" ? "Página enlazada" : "Subpágina") : b.Title).Append("](").Append(nm).Append(".md)\n\n");
                    break;
                default: sb.Append(t).Append("\n\n"); break;
            }
        }
        if (p.Codes is { Count: > 0 })
        {
            sb.Append("\n| Código | Archivos | Tamaño | Creado |\n|---|---|---|---|\n");
            foreach (var c in p.Codes)
                sb.Append("| `").Append(c.Code).Append("` | ").Append(string.Join(", ", c.Names ?? new()).Replace("|", "\\|")).Append(" | ")
                  .Append(Size(c.Bytes)).Append(" | ").Append(Date(c.Created)).Append(" |\n");
        }
        return sb.ToString();
    }

    // Iconos: emoji (texto), «icon:<nombre>:<color>» (set de Lucide) o imagen subida (data URL). En Markdown solo cabe el emoji;
    // en HTML la imagen va como <img> y el icono de Lucide como su nombre.
    static string EmojiIcon(string? icon, string fallback = "") =>
        string.IsNullOrEmpty(icon) ? fallback : icon.StartsWith("data:") || icon.StartsWith("icon:") ? fallback : icon;

    // solo imágenes de mapa de bits (nunca SVG, que puede llevar código): la misma regla que el motor aplica al guardar
    static bool RasterIcon(string icon) =>
        icon.StartsWith("data:image/png;base64,") || icon.StartsWith("data:image/jpeg;base64,") || icon.StartsWith("data:image/webp;base64,") || icon.StartsWith("data:image/gif;base64,");

    static string IconHtml(string? icon, string fallback = "")
    {
        if (string.IsNullOrEmpty(icon)) return WebUtility.HtmlEncode(fallback);
        if (RasterIcon(icon)) return "<img src=\"" + WebUtility.HtmlEncode(icon) + "\" alt=\"\" width=\"28\" height=\"28\">";
        if (icon.StartsWith("data:")) return WebUtility.HtmlEncode(fallback);
        if (icon.StartsWith("icon:")) return "<small>" + WebUtility.HtmlEncode(icon.Split(':')[1]) + "</small>";
        return WebUtility.HtmlEncode(icon);
    }

    static string Cell(string c) => c.Replace("\\", "\\\\").Replace("|", "\\|").Replace("\n", "<br>");

    static void AppendMdTable(StringBuilder sb, Block b)
    {
        var rows = b.Rows ?? new();
        if (rows.Count == 0) return;
        var cols = rows.Max(r => r.Count);
        var head = b.Header ? rows[0] : Enumerable.Repeat("", cols).ToList();
        sb.Append("| ").Append(string.Join(" | ", Enumerable.Range(0, cols).Select(i => Cell(i < head.Count ? head[i] : "")))).Append(" |\n");
        sb.Append('|').Append(string.Concat(Enumerable.Repeat("---|", cols))).Append('\n');
        foreach (var r in rows.Skip(b.Header ? 1 : 0))
            sb.Append("| ").Append(string.Join(" | ", Enumerable.Range(0, cols).Select(i => Cell(i < r.Count ? r[i] : "")))).Append(" |\n");
        sb.Append('\n');
    }

    static void AppendHtmlTable(StringBuilder body, Block b)
    {
        var rows = b.Rows ?? new();
        body.Append("<table>");
        for (var i = 0; i < rows.Count; i++)
        {
            var th = b.Header && i == 0;
            body.Append("<tr>");
            foreach (var c in rows[i]) body.Append(th ? "<th>" : "<td>").Append(WebUtility.HtmlEncode(c).Replace("\n", "<br>")).Append(th ? "</th>" : "</td>");
            body.Append("</tr>");
        }
        body.Append("</table>");
    }

    public static string ToHtml(Page p, Dictionary<string, string> names)
    {
        var body = new StringBuilder();
        body.Append("<header><span class=\"icon\">").Append(IconHtml(p.Icon)).Append("</span><h1>")
            .Append(WebUtility.HtmlEncode(Title(p))).Append("</h1></header>");
        string? list = null;
        int n = 0;
        void CloseList() { if (list != null) { body.Append("</").Append(list).Append('>'); list = null; } }
        foreach (var b in p.Blocks)
        {
            var t = Inline.ToHtml(b.Rich);
            var tag = b.Type switch { "bullet" or "todo" or "toggle" => "ul", "number" => "ol", _ => null };
            if (tag != list) { CloseList(); if (tag != null) { body.Append('<').Append(tag).Append('>'); list = tag; } }
            n = b.Type == "number" ? n + 1 : 0;
            var style = b.Indent > 0 ? $" style=\"margin-left:{Math.Clamp(b.Indent, 0, 8) * 24}px\"" : "";
            switch (b.Type)
            {
                case "h1": body.Append("<h2>").Append(t).Append("</h2>"); break;
                case "h2": body.Append("<h3>").Append(t).Append("</h3>"); break;
                case "h3": body.Append("<h4>").Append(t).Append("</h4>"); break;
                case "th1" or "th2" or "th3":
                    var hx = "h" + (b.Type[^1] - '0' + 1);
                    body.Append("<details").Append(b.Open ? " open" : "").Append("><summary><").Append(hx).Append('>').Append(t).Append("</").Append(hx).Append("></summary></details>");
                    break;
                case "table": AppendHtmlTable(body, b); break;
                case "toc":
                    body.Append("<nav class=\"toc\"><ul>");
                    foreach (var h in p.Blocks.Where(x => x.Type is "h1" or "h2" or "h3" or "th1" or "th2" or "th3"))
                        body.Append("<li style=\"margin-left:").Append((h.Type[^1] - '1') * 16).Append("px\">").Append(WebUtility.HtmlEncode(Inline.Plain(h.Rich))).Append("</li>");
                    body.Append("</ul></nav>");
                    break;
                case "breadcrumb": break;
                case "audio":
                    body.Append("<p class=\"bookmark\">🔊 ").Append(WebUtility.HtmlEncode(string.IsNullOrEmpty(b.Title) ? "Audio" : b.Title)).Append(" (dentro de la nota)</p>");
                    break;
                case "bullet" or "number": body.Append("<li").Append(style).Append('>').Append(t).Append("</li>"); break;
                case "toggle": body.Append("<li class=\"toggle\"").Append(style).Append("><details><summary>").Append(t).Append("</summary></details></li>"); break;
                case "todo": body.Append("<li class=\"todo\"").Append(style).Append("><input type=\"checkbox\" disabled").Append(b.Checked ? " checked" : "").Append("> <span").Append(b.Checked ? " class=\"done\"" : "").Append('>').Append(t).Append("</span></li>"); break;
                case "quote": body.Append("<blockquote>").Append(t).Append("</blockquote>"); break;
                case "callout": body.Append("<aside class=\"callout\"><span>").Append(IconHtml(b.Icon, "💡")).Append("</span><div>").Append(t).Append("</div></aside>"); break;
                case "divider": body.Append("<hr>"); break;
                case "code": body.Append("<pre><code>").Append(WebUtility.HtmlEncode(b.Text ?? "")).Append("</code></pre>"); break;
                case "equation": body.Append("<pre class=\"eq\">").Append(WebUtility.HtmlEncode(b.Text ?? "")).Append("</pre>"); break;
                case "image":
                    if (Inline.SafeHref(b.Url ?? "")) body.Append("<figure><img src=\"").Append(WebUtility.HtmlEncode(b.Url)).Append("\" alt=\"\" loading=\"lazy\"><figcaption>").Append(WebUtility.HtmlEncode(b.Caption ?? "")).Append("</figcaption></figure>");
                    break;
                case "file" when !Inline.SafeHref(b.Url ?? ""):
                    body.Append("<p class=\"bookmark\">📎 ").Append(WebUtility.HtmlEncode(string.IsNullOrEmpty(b.Title) ? "Archivo" : b.Title)).Append(" (dentro de la nota)</p>");
                    break;
                case "bookmark" or "video" or "file":
                    if (Inline.SafeHref(b.Url ?? "")) body.Append("<p class=\"bookmark\"><a href=\"").Append(WebUtility.HtmlEncode(b.Url)).Append("\" rel=\"noopener noreferrer\">").Append(WebUtility.HtmlEncode(string.IsNullOrEmpty(b.Title) ? b.Url! : b.Title)).Append("</a></p>");
                    break;
                case "page" or "link":
                    if (b.PageRef != null && names.TryGetValue(b.PageRef, out var nm)) body.Append("<p class=\"subpage\">").Append(b.Type == "link" ? "↗" : "📄").Append(" <a href=\"").Append(nm).Append(".html\">").Append(WebUtility.HtmlEncode(string.IsNullOrEmpty(b.Title) ? (b.Type == "link" ? "Página enlazada" : "Subpágina") : b.Title)).Append("</a></p>");
                    break;
                default: body.Append("<p>").Append(t.Length == 0 ? "&nbsp;" : t).Append("</p>"); break;
            }
        }
        CloseList();
        if (p.Codes is { Count: > 0 })
        {
            body.Append("<table><thead><tr><th>Código</th><th>Archivos</th><th>Tamaño</th><th>Creado</th></tr></thead><tbody>");
            foreach (var c in p.Codes)
                body.Append("<tr><td><code>").Append(WebUtility.HtmlEncode(c.Code)).Append("</code></td><td>").Append(WebUtility.HtmlEncode(string.Join(", ", c.Names ?? new())))
                    .Append("</td><td>").Append(Size(c.Bytes)).Append("</td><td>").Append(Date(c.Created)).Append("</td></tr>");
            body.Append("</tbody></table>");
        }
        return Shell(Title(p), body.ToString(), "<p class=\"muted\"><a href=\"../index.html\">← Todas las notas</a></p>");
    }

    static string Shell(string title, string body, string nav) =>
        "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
        "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src https: data:; style-src 'unsafe-inline'\">" +
        "<title>" + WebUtility.HtmlEncode(title) + "</title><style>" + Css + "</style></head><body><main>" + nav + body + "</main></body></html>";

    // Estética de página de Notion: columna de 720 px, tinta #37352f, filetes #e9e9e7, Inter/sistema.
    const string Css = ":root{color-scheme:light dark;--ink:#37352f;--muted:#787774;--line:#e9e9e7;--bg:#fff;--code:#f7f6f3}" +
        "@media(prefers-color-scheme:dark){:root{--ink:#e6e6e4;--muted:#9b9a97;--line:#373737;--bg:#191919;--code:#252525}}" +
        "body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif}" +
        "main{max-width:720px;margin:0 auto;padding:64px 20px}header .icon{font-size:56px}h1{font-size:40px;line-height:1.2;margin:8px 0 24px}" +
        "h2{font-size:30px;margin:32px 0 8px}h3{font-size:24px;margin:24px 0 6px}h4{font-size:20px;margin:20px 0 4px}" +
        "a{color:inherit;text-decoration:underline;text-decoration-color:var(--muted)}.muted{color:var(--muted);font-size:14px}" +
        "blockquote{border-left:3px solid currentColor;margin:8px 0;padding:0 14px}.callout{display:flex;gap:10px;background:var(--code);border-radius:4px;padding:16px;margin:8px 0}" +
        "pre{background:var(--code);border-radius:4px;padding:16px;overflow:auto;font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}" +
        "code{background:var(--code);border-radius:4px;padding:2px 4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:85%}pre code{padding:0;background:none}" +
        "hr{border:0;border-top:1px solid var(--line);margin:16px 0}img{max-width:100%;border-radius:4px}figcaption{color:var(--muted);font-size:14px}" +
        "li.todo{list-style:none;margin-left:-22px}.done{text-decoration:line-through;color:var(--muted)}mark{background:none;color:inherit}" +
        "mark.c-gray{color:#787774}mark.c-brown{color:#9f6b53}mark.c-orange{color:#d9730d}mark.c-yellow{color:#cb912f}mark.c-green{color:#448361}mark.c-blue{color:#337ea9}mark.c-purple{color:#9065b0}mark.c-pink{color:#c14c8a}mark.c-red{color:#d44c47}" +
        "mark.c-gray_bg{background:#f1f1ef}mark.c-brown_bg{background:#f4eeee}mark.c-orange_bg{background:#fbecdd}mark.c-yellow_bg{background:#fbf3db}mark.c-green_bg{background:#edf3ec}mark.c-blue_bg{background:#e7f3f8}mark.c-purple_bg{background:#f6f3f9}mark.c-pink_bg{background:#faf1f5}mark.c-red_bg{background:#fdebec}" +
        "table{border-collapse:collapse;width:100%;font-size:14px;margin-top:16px}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left}th{color:var(--muted);font-weight:500}" +
        ".tree{list-style:none;padding:0}.tree li{padding:4px 0}";

    static string Size(long b)
    {
        string[] u = { "B", "KB", "MB", "GB", "TB" };
        double v = b; int i = 0;
        while (v >= 1024 && i < u.Length - 1) { v /= 1024; i++; }
        return v.ToString(i == 0 ? "0" : "0.0", CultureInfo.InvariantCulture) + " " + u[i];
    }

    static string Date(long ms) => ms <= 0 ? "" : DateTimeOffset.FromUnixTimeMilliseconds(ms).UtcDateTime.ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture);

    static string CsvCell(string s)
    {
        // Las celdas que empiezan con = + - @ se abrirían como fórmula en una hoja de cálculo: van con un apóstrofo delante.
        if (s.Length > 0 && "=+-@\t\r".Contains(s[0])) s = "'" + s;
        return "\"" + s.Replace("\"", "\"\"") + "\"";
    }

    public static string Csv(List<CodeRow> codes)
    {
        var sb = new StringBuilder("codigo,archivos,cantidad,bytes,creado,vence\n");
        foreach (var c in codes)
            sb.Append(CsvCell(c.Code)).Append(',').Append(CsvCell(string.Join("; ", c.Names ?? new()))).Append(',').Append(c.Count).Append(',')
              .Append(c.Bytes).Append(',').Append(CsvCell(Date(c.Created))).Append(',').Append(CsvCell(Date(c.Expires))).Append('\n');
        return sb.ToString();
    }
}
