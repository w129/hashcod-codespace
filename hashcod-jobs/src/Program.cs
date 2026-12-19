// hashcod-jobs: background jobs of the platform in C# (docs/HASHCOD_JOBS.md).
//   hashcod-jobs ots-maintenance [--force]   confirm pending OpenTimestamps proofs and anchor the constancias that have none
//   hashcod-jobs selftest                    built-in checks (RIPEMD-160 vectors, OTS round trip)
//   hashcod-jobs parity-ots FILE             runs the cases tests/test_hashcod_jobs_parity.php wrote, prints the results as JSON
//   hashcod-jobs parity-pgurl URL...         how each HASHCOD_SEAL_DATABASE_URL is read, as JSON
//   hashcod-jobs parity-cod FILE             credential.json of a .cod package, base64 ("null" when the package is refused)
using System.Text;
using System.Text.Json;
using Hashcod.Jobs;

static void Log(string line) => Console.Error.WriteLine("[jobs] " + line);

static byte[] B64(JsonElement e) => Convert.FromBase64String(e.GetString() ?? "");

static int SelfTest()
{
    int failed = 0;
    void Check(bool ok, string name) { Console.WriteLine((ok ? "  [PASS] " : "  [FAIL] ") + name); if (!ok) failed++; }
    string Rmd(string s) => Convert.ToHexString(Ripemd160.Hash(Encoding.ASCII.GetBytes(s))).ToLowerInvariant();
    Check(Rmd("") == "9c1185a5c5e9fc54612808977ee8f548b2258d31", "RIPEMD-160 of the empty string");
    Check(Rmd("abc") == "8eb208f7e05d987a9b044a8e98c6b087f15a0bfc", "RIPEMD-160 of \"abc\"");
    Check(Rmd("12345678901234567890123456789012345678901234567890123456789012345678901234567890") == "9b752e45573d4b39f4dbd3323cab82bf63326bfb", "RIPEMD-160 of 80 digits");
    Check(Rmd(new string('a', 1000000)) == "52783243c1697bdbe16d37f97f68f08325dc1528", "RIPEMD-160 of a million a");
    var digest = System.Security.Cryptography.SHA256.HashData("x"u8.ToArray());
    var pending = (byte[])[0xf0, 0x01, (byte)'a', 0x08, 0x00, .. Ots.Pending, .. Ots.VarBytesOf(Ots.VarBytesOf("https://alice.btc.calendar.opentimestamps.org"u8.ToArray()))];
    var proof = Ots.Build(digest, [pending, pending]);
    int head = Ots.Magic.Length + 2;
    var tree = Ots.Parse(new OtsReader(proof[(head + 32)..]), digest);
    Check(proof[..(head + 32)].Concat(Ots.Serialize(tree)).SequenceEqual(proof), "parse + serialize gives back the exact proof bytes");
    var asked = new List<string>();
    Check(Ots.Upgrade(proof, u => { asked.Add(u); return null; }, Ots.DefaultCalendars) == null && asked.Count == 2, "a pending proof asks its calendar and stays pending");
    try { Ots.Parse(new OtsReader([0xf0, 0x05, (byte)'a', (byte)'b']), "x"u8.ToArray()); Check(false, "truncated proof refused"); }
    catch (OtsException) { Check(true, "truncated proof refused"); }
    Console.WriteLine(failed > 0 ? $"\n{failed} FAILED" : "\nAll passed");
    return failed > 0 ? 1 : 0;
}

static int ParityOts(string path)
{
    using var doc = JsonDocument.Parse(File.ReadAllBytes(path));
    using var stdout = Console.OpenStandardOutput();
    using var w = new Utf8JsonWriter(stdout);
    w.WriteStartArray();
    foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
    {
        w.WriteStartObject();
        var kind = c.GetProperty("kind").GetString();
        try
        {
            switch (kind)
            {
                case "upgrade":
                {
                    var configured = c.GetProperty("configured").EnumerateArray().Select(x => x.GetString()!).ToArray();
                    var responses = c.GetProperty("responses").EnumerateObject().ToDictionary(p => p.Name, p => B64(p.Value));
                    var fetched = new List<string>();
                    var r = Ots.Upgrade(B64(c.GetProperty("proof")), u => { fetched.Add(u); return responses.TryGetValue(u, out var b) ? b : null; }, configured);
                    if (r == null) { w.WriteNull("proof"); w.WriteNull("height"); }
                    else { w.WriteString("proof", Convert.ToBase64String(r.Value.Proof)); w.WriteNumber("height", r.Value.Height); }
                    w.WriteStartArray("fetched"); foreach (var f in fetched) w.WriteStringValue(f); w.WriteEndArray();
                    break;
                }
                case "roundtrip":
                {
                    var msg = c.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String ? B64(m) : null;
                    var node = Ots.Parse(new OtsReader(B64(c.GetProperty("tree"))), msg);
                    w.WriteString("bytes", Convert.ToBase64String(Ots.Serialize(node)));
                    w.WriteStartArray("heights"); foreach (var h in Ots.BitcoinHeights(node)) w.WriteNumberValue(h); w.WriteEndArray();
                    break;
                }
                case "build":
                    w.WriteString("bytes", Convert.ToBase64String(Ots.Build(B64(c.GetProperty("digest")), c.GetProperty("answers").EnumerateArray().Select(B64).ToList())));
                    break;
                case "apply":
                {
                    var arg = c.GetProperty("arg").ValueKind == JsonValueKind.String ? B64(c.GetProperty("arg")) : null;
                    var r = Ots.Apply((byte)c.GetProperty("tag").GetInt32(), arg, B64(c.GetProperty("msg")));
                    if (r == null) w.WriteNull("bytes"); else w.WriteString("bytes", Convert.ToBase64String(r));
                    break;
                }
                case "calendars":
                    w.WriteStartArray("calendars"); foreach (var x in Ots.Calendars(c.GetProperty("raw").GetString())) w.WriteStringValue(x); w.WriteEndArray();
                    w.WriteString("json", PhpJson.StringList(Ots.Calendars(c.GetProperty("raw").GetString())));
                    break;
            }
            w.WriteNull("error");
        }
        catch (OtsException e) { w.WriteString("error", e.Message); }
        w.WriteEndObject();
    }
    w.WriteEndArray();
    return 0;
}

static int ParityPgUrl(string[] urls)
{
    using var stdout = Console.OpenStandardOutput();
    using var w = new Utf8JsonWriter(stdout);
    w.WriteStartArray();
    foreach (var u in urls)
    {
        w.WriteStartObject();
        try
        {
            var t = PgUrl.Parse(u);
            w.WriteString("host", t.Host.ToLowerInvariant()); w.WriteNumber("port", t.Port); w.WriteString("dbname", t.Database);
            w.WriteString("user", t.User); w.WriteString("pass", t.Password); w.WriteString("sslmode", t.SslMode); w.WriteString("schema", t.Schema);
        }
        catch (InvalidOperationException e) { w.WriteString("error", e.Message); }
        w.WriteEndObject();
    }
    w.WriteEndArray();
    return 0;
}

var cmd = args.Length > 0 ? args[0] : "";
try
{
    return cmd switch
    {
        "ots-maintenance" => await OtsJob.RunMain(args.Contains("--force"), Log),
        "selftest" => SelfTest(),
        "parity-ots" when args.Length == 2 => ParityOts(args[1]),
        "parity-pgurl" => ParityPgUrl(args[1..]),
        "parity-cod" when args.Length == 2 => Print(Cod.Read(File.ReadAllBytes(args[1])) is { } f && f.TryGetValue("credential.json", out var cred) ? Convert.ToBase64String(cred) : "null"),
        _ => Usage(),
    };
}
catch (Exception e)
{
    Log($"{cmd}: {e.GetType().Name}: {e.Message}");
    Console.WriteLine("{\"ok\":false,\"error\":" + PhpJson.String(e.GetType().Name) + "}");
    return 1;
}

static int Print(string s) { Console.WriteLine(s); return 0; }
static int Usage() { Console.Error.WriteLine("usage: hashcod-jobs ots-maintenance [--force] | selftest | parity-ots FILE | parity-pgurl URL... | parity-cod FILE"); return 2; }
