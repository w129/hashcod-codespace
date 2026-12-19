using System.Text.Json.Serialization;

namespace HashcodNotesExport;

public sealed class ExportInput
{
    [JsonPropertyName("exported")] public string Exported { get; set; } = "";
    [JsonPropertyName("pages")] public List<Page> Pages { get; set; } = new();
}

public sealed class Page
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("parent")] public string? Parent { get; set; }
    [JsonPropertyName("kind")] public string Kind { get; set; } = "page";
    [JsonPropertyName("title")] public string Title { get; set; } = "";
    [JsonPropertyName("icon")] public string? Icon { get; set; }
    [JsonPropertyName("updated")] public long Updated { get; set; }
    [JsonPropertyName("blocks")] public List<Block> Blocks { get; set; } = new();
    [JsonPropertyName("codes")] public List<CodeRow>? Codes { get; set; }
}

public sealed class Block
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("type")] public string Type { get; set; } = "text";
    [JsonPropertyName("rich")] public List<Span>? Rich { get; set; }
    [JsonPropertyName("text")] public string? Text { get; set; }
    [JsonPropertyName("checked")] public bool Checked { get; set; }
    [JsonPropertyName("indent")] public int Indent { get; set; }
    [JsonPropertyName("lang")] public string? Lang { get; set; }
    [JsonPropertyName("url")] public string? Url { get; set; }
    [JsonPropertyName("icon")] public string? Icon { get; set; }
    [JsonPropertyName("caption")] public string? Caption { get; set; }
    [JsonPropertyName("title")] public string? Title { get; set; }
    [JsonPropertyName("page")] public string? PageRef { get; set; }
    [JsonPropertyName("open")] public bool Open { get; set; }
    /// Tabla simple: celdas de texto plano, fila por fila.
    [JsonPropertyName("rows")] public List<List<string>>? Rows { get; set; }
    [JsonPropertyName("header")] public bool Header { get; set; }
}

/// Trozo de texto con formato (los mismos campos que Span en notes-engine/rich.go).
public sealed class Span
{
    [JsonPropertyName("t")] public string T { get; set; } = "";
    [JsonPropertyName("b")] public bool B { get; set; }
    [JsonPropertyName("i")] public bool I { get; set; }
    [JsonPropertyName("u")] public bool U { get; set; }
    [JsonPropertyName("s")] public bool S { get; set; }
    [JsonPropertyName("code")] public bool Code { get; set; }
    [JsonPropertyName("color")] public string? Color { get; set; }
    [JsonPropertyName("href")] public string? Href { get; set; }
}

public sealed class CodeRow
{
    [JsonPropertyName("code")] public string Code { get; set; } = "";
    [JsonPropertyName("names")] public List<string>? Names { get; set; }
    [JsonPropertyName("count")] public int Count { get; set; }
    [JsonPropertyName("bytes")] public long Bytes { get; set; }
    [JsonPropertyName("expires")] public long Expires { get; set; }
    [JsonPropertyName("created")] public long Created { get; set; }
}

// Serialización generada en compilación: NativeAOT no permite reflexión.
[JsonSerializable(typeof(ExportInput))]
internal partial class ExportJson : JsonSerializerContext { }
