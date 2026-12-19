// What the jobs need from constancia-lib.php / constancia-db.php, with the same rules: reading a .cod package and turning
// HASHCOD_SEAL_DATABASE_URL into a PostgreSQL connection (constanciaPgParse).
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using Npgsql;

namespace Hashcod.Jobs;

public static partial class Cod
{
    [GeneratedRegex("^[a-z0-9._-]+$")]
    private static partial Regex SafeName();

    /// <summary>constanciaReadCod: at most 5 MiB, 16 entries, safe names, 2 MiB per entry; anything else gives null.</summary>
    public static Dictionary<string, byte[]>? Read(byte[] bytes)
    {
        if (bytes.Length > 5242880) return null;
        try
        {
            using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            if (zip.Entries.Count > 16) return null;
            var files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
            foreach (var e in zip.Entries)
            {
                if (!SafeName().IsMatch(e.FullName) || e.Length > 2097152) return null;
                using var s = e.Open();
                using var m = new MemoryStream();
                s.CopyTo(m);
                files[e.FullName] = m.ToArray();
            }
            return files;
        }
        catch (InvalidDataException) { return null; }
    }
}

public sealed record PgTarget(string Host, int Port, string Database, string User, string Password, string SslMode, string Schema);

public static partial class PgUrl
{
    [GeneratedRegex("^[a-z_][a-z0-9_]{0,62}$")]
    private static partial Regex SchemaName();

    [GeneratedRegex(@"(^|\.)(supabase\.co|supabase\.com)$")]
    private static partial Regex SupabaseHost();

    private static readonly string[] SslModes = ["disable", "allow", "prefer", "require", "verify-ca", "verify-full"];

    /// <summary>constanciaPgParse: same checks, same defaults (Supabase: private schema, TLS required, session pooler only).</summary>
    public static PgTarget Parse(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.Host == ""
            || u.AbsolutePath.Trim('/') == "")
            throw new InvalidOperationException("seal_db_url_invalid");
        var q = ParseQuery(u.Query);
        var sslmode = q.TryGetValue("sslmode", out var sm) && SslModes.Contains(sm) ? sm : "prefer";
        int port = u.IsDefaultPort || u.Port <= 0 ? 5432 : u.Port;
        var host = u.Host.ToLowerInvariant();
        bool supabase = SupabaseHost().IsMatch(host);
        if (supabase && port == 6543) throw new InvalidOperationException("seal_db_use_session_pooler");
        var schema = q.TryGetValue("schema", out var sc) ? sc : (supabase ? "hashcod_private" : "");
        if (schema != "" && !SchemaName().IsMatch(schema)) throw new InvalidOperationException("seal_db_schema_invalid");
        if (supabase && schema == "public") throw new InvalidOperationException("seal_db_public_schema_refused");
        if (supabase && sslmode == "prefer") sslmode = "require";
        string user = "", pass = "";
        if (u.UserInfo != "")
        {
            var i = u.UserInfo.IndexOf(':');
            user = Uri.UnescapeDataString(i < 0 ? u.UserInfo : u.UserInfo[..i]);
            pass = i < 0 ? "" : Uri.UnescapeDataString(u.UserInfo[(i + 1)..]);
        }
        return new PgTarget(u.Host, port, Uri.UnescapeDataString(u.AbsolutePath.Trim('/')), user, pass, sslmode, schema);
    }

    // parse_str: "+" is a space, %XX decoded, the last value of a repeated key wins.
    private static Dictionary<string, string> ParseQuery(string query)
    {
        var d = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var pair in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var i = pair.IndexOf('=');
            string k = Uri.UnescapeDataString((i < 0 ? pair : pair[..i]).Replace('+', ' '));
            string v = i < 0 ? "" : Uri.UnescapeDataString(pair[(i + 1)..].Replace('+', ' '));
            d[k] = v;
        }
        return d;
    }

    public static NpgsqlDataSource Open(PgTarget t)
    {
        var cs = new NpgsqlConnectionStringBuilder
        {
            Host = t.Host,
            Port = t.Port,
            Database = t.Database,
            Username = t.User,
            Password = t.Password,
            Timeout = 5,
            SslMode = t.SslMode switch
            {
                "disable" => SslMode.Disable,
                "allow" => SslMode.Allow,
                "require" => SslMode.Require,
                "verify-ca" => SslMode.VerifyCA,
                "verify-full" => SslMode.VerifyFull,
                _ => SslMode.Prefer,
            },
            // PDO keeps no statements across calls; Supabase's session pooler is fine either way.
            MaxAutoPrepare = 0,
            ApplicationName = "hashcod-jobs",
        };
        var b = new NpgsqlSlimDataSourceBuilder(cs.ConnectionString);
        b.EnableTransportSecurity();
        return b.Build();
    }
}

/// <summary>The few JSON shapes the jobs write, exactly as PHP's json_encode() without flags writes them.</summary>
public static class PhpJson
{
    public static string String(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (var ch in s)
        {
            switch (ch)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '/': sb.Append("\\/"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (ch < 0x20 || ch > 0x7f) sb.Append("\\u").Append(((int)ch).ToString("x4")); else sb.Append(ch);
                    break;
            }
        }
        return sb.Append('"').ToString();
    }

    public static string StringList(IEnumerable<string> items) => "[" + string.Join(",", items.Select(String)) + "]";
}
