// The OpenTimestamps part of the constancias' maintenance (constancia-maintenance.php), out of the PHP process: confirm pending
// proofs on the calendars and anchor constancias that have no proof yet. Same queries, same limits, same rows as PHP, so PHP's own
// hourly run (still there as the fallback) simply finds nothing left to do. PostgreSQL only (HASHCOD_SEAL_DATABASE_URL): with the
// SQLite ledger PHP keeps doing it, because SQLite allows one writer.
using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using Npgsql;

namespace Hashcod.Jobs;

public sealed class OtsJob(string[] calendars, HttpClient http, Action<string> log)
{
    public const long PgDdlLock = 727002;        // CONSTANCIA_PG_DDL_LOCK in constancia-db.php
    public const int PendingMinAge = 1800;       // constanciaMaintenanceRun: constanciaOtsPendingDue($pdo, 1800, 50)
    public const int PendingLimit = 50;
    public const int MissingLimit = 20;

    public static long Now() => DateTimeOffset.UtcNow.ToUnixTimeSeconds();

    public static HttpClient NewHttp()
    {
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,                          // CURLOPT_FOLLOWLOCATION => false
            ConnectTimeout = TimeSpan.FromSeconds(5),           // CURLOPT_CONNECTTIMEOUT => 5
            AutomaticDecompression = DecompressionMethods.None,
            UseProxy = true,
        };
        var http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(15) };   // CURLOPT_TIMEOUT => 15
        http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.opentimestamps.v1");
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Hashcod-Constancias/1");
        return http;
    }

    private static async Task<byte[]?> ReadLimited(HttpResponseMessage resp, int limit)
    {
        await using var s = await resp.Content.ReadAsStreamAsync();
        var buf = new byte[limit + 1];
        int total = 0, n;
        while (total < buf.Length && (n = await s.ReadAsync(buf.AsMemory(total, buf.Length - total))) > 0) total += n;
        return total > limit ? null : buf.AsSpan(0, total).ToArray();
    }

    /// <summary>constanciaOtsHttpGet: HTTPS only, 200 and under 20000 bytes, else null (404 = not in a block yet).</summary>
    public byte[]? Get(string url)
    {
        if (!url.StartsWith("https://", StringComparison.Ordinal)) return null;
        try
        {
            using var resp = http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead).GetAwaiter().GetResult();
            if (resp.StatusCode != HttpStatusCode.OK) return null;
            var body = ReadLimited(resp, 19999).GetAwaiter().GetResult();
            return body;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException) { return null; }
    }

    /// <summary>The POST of constanciaOtsStamp: 200 with a body of 9..9999 bytes counts as the calendar's timestamp.</summary>
    public async Task<byte[]?> PostDigest(string calendar, byte[] digest)
    {
        if (!calendar.StartsWith("https://", StringComparison.Ordinal)) return null;
        try
        {
            using var content = new ByteArrayContent(digest);
            content.Headers.ContentType = new MediaTypeHeaderValue("application/x-www-form-urlencoded");
            using var resp = await http.PostAsync(calendar.TrimEnd('/') + "/digest", content);
            if (resp.StatusCode != HttpStatusCode.OK) return null;
            var body = await ReadLimited(resp, 9999);
            return body != null && body.Length > 8 ? body : null;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException) { return null; }
    }

    public static async Task<NpgsqlConnection> Connect(NpgsqlDataSource db, string schema)
    {
        var c = await db.OpenConnectionAsync();
        await using (var cmd = new NpgsqlCommand("SET lock_timeout = '20s'; SET statement_timeout = '60s'; SET TIME ZONE 'UTC'", c)) await cmd.ExecuteNonQueryAsync();
        if (schema != "")
        {
            await using (var chk = new NpgsqlCommand("SELECT 1 FROM pg_namespace WHERE nspname = $1", c) { Parameters = { new() { Value = schema } } })
                if (await chk.ExecuteScalarAsync() == null) { await c.DisposeAsync(); throw new InvalidOperationException("schema_missing"); }
            await using var sp = new NpgsqlCommand("SET search_path TO \"" + schema + "\"", c);
            await sp.ExecuteNonQueryAsync();
        }
        return c;
    }

    private static async Task<object?> Scalar(NpgsqlConnection c, string sql, params object[] args)
    {
        await using var cmd = new NpgsqlCommand(sql, c);
        foreach (var a in args) cmd.Parameters.Add(new NpgsqlParameter { Value = a });
        var v = await cmd.ExecuteScalarAsync();
        return v is DBNull ? null : v;
    }

    private static async Task<int> Exec(NpgsqlConnection c, string sql, NpgsqlTransaction? tx, params object[] args)
    {
        await using var cmd = new NpgsqlCommand(sql, c, tx);
        foreach (var a in args) cmd.Parameters.Add(new NpgsqlParameter { Value = a });
        return await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<List<string>> Column(NpgsqlConnection c, string sql, params object[] args)
    {
        await using var cmd = new NpgsqlCommand(sql, c);
        foreach (var a in args) cmd.Parameters.Add(new NpgsqlParameter { Value = a });
        var list = new List<string>();
        await using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync()) list.Add(r.GetString(0));
        return list;
    }

    /// <summary>
    /// Tables this job writes (constanciaOtsSchema, constanciaMaintenanceClaim), created the way PHP creates them, under PHP's DDL
    /// lock. Returns false when the ledger itself does not exist yet: nothing to do then.
    /// </summary>
    public static async Task<bool> EnsureSchema(NpgsqlConnection c)
    {
        if (await Scalar(c, "SELECT to_regclass('constancias')::text") == null) return false;
        if (await Scalar(c, "SELECT to_regclass('ots_proofs')::text") != null && await Scalar(c, "SELECT to_regclass('maintenance_runs')::text") != null
            && await Scalar(c, "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'ots_proofs' AND column_name = 'bitcoin_height'") != null)
            return true;
        await Exec(c, "SELECT pg_advisory_lock(" + PgDdlLock + ")", null);
        try
        {
            await Exec(c, "CREATE TABLE IF NOT EXISTS ots_proofs (number TEXT PRIMARY KEY, sha256 TEXT NOT NULL, proof_b64 TEXT NOT NULL, calendars TEXT NOT NULL, "
                + "status TEXT NOT NULL DEFAULT 'pending', created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)", null);
            await Exec(c, "ALTER TABLE ots_proofs ADD COLUMN IF NOT EXISTS bitcoin_height BIGINT", null);
            await Exec(c, "CREATE TABLE IF NOT EXISTS maintenance_runs (name TEXT PRIMARY KEY, at BIGINT NOT NULL)", null);
        }
        finally { await Exec(c, "SELECT pg_advisory_unlock(" + PgDdlLock + ")", null); }
        return true;
    }

    /// <summary>constanciaMaintenanceClaim with its own slot: at most one run per <paramref name="every"/> seconds, across instances.</summary>
    public static async Task<bool> Claim(NpgsqlConnection c, string name, long every, long now)
    {
        var last = await Scalar(c, "SELECT at FROM maintenance_runs WHERE name = $1", name);
        if (last == null)
        {
            try { return await Exec(c, "INSERT INTO maintenance_runs (name, at) VALUES ($1, $2)", null, name, now) == 1; }
            catch (PostgresException) { return false; }   // another run inserted it first
        }
        long at = Convert.ToInt64(last);
        if (now - at < every) return false;
        return await Exec(c, "UPDATE maintenance_runs SET at = $1 WHERE name = $2 AND at = $3", null, now, name, at) == 1;
    }

    /// <summary>Upgrades one stored proof (constanciaOtsUpgrade). Returns the block height once complete, null while pending.</summary>
    public async Task<long?> Upgrade(NpgsqlConnection c, string number)
    {
        await using var cmd = new NpgsqlCommand("SELECT proof_b64, status, bitcoin_height FROM ots_proofs WHERE number = $1", c) { Parameters = { new() { Value = number } } };
        string b64; string status; long? stored;
        await using (var r = await cmd.ExecuteReaderAsync())
        {
            if (!await r.ReadAsync()) return null;
            b64 = r.GetString(0); status = r.GetString(1); stored = r.IsDBNull(2) ? null : r.GetInt64(2);
        }
        if (status == "complete" && stored != null) return stored;
        byte[] bin;
        try { bin = Convert.FromBase64String(b64); } catch (FormatException) { bin = []; }   // base64_decode(…, true) ?: ''
        var result = Ots.Upgrade(bin, Get, calendars);
        if (result == null) return null;
        await Exec(c, "UPDATE ots_proofs SET proof_b64 = $1, status = 'complete', bitcoin_height = $2, updated_at = $3 WHERE number = $4", null,
            Convert.ToBase64String(result.Value.Proof), result.Value.Height, Now(), number);
        return result.Value.Height;
    }

    /// <summary>constanciaOtsCredentialBytes: the signed credential inside the constancia's .cod (stored base64 in PostgreSQL).</summary>
    public static async Task<byte[]?> CredentialBytes(NpgsqlConnection c, string number)
    {
        var cod = await Scalar(c, "SELECT cod FROM constancias WHERE number = $1", number) as string;
        if (cod == null) return null;
        byte[] bytes;
        try { bytes = Convert.FromBase64String(cod); } catch (FormatException) { bytes = []; }
        var files = Cod.Read(bytes);
        return files != null && files.TryGetValue("credential.json", out var cred) && cred.Length > 0 ? cred : null;
    }

    /// <summary>constanciaOtsStamp: submits the credential's SHA-256 to every calendar and stores the proof. Returns how many answered.</summary>
    public async Task<int> Stamp(NpgsqlConnection c, string number)
    {
        if (calendars.Length == 0) return 0;
        var bytes = await CredentialBytes(c, number);
        if (bytes == null) return 0;
        var digest = SHA256.HashData(bytes);
        var replies = await Task.WhenAll(calendars.Select(cal => PostDigest(cal, digest)));   // in parallel, kept in calendar order
        var answers = new List<byte[]>(); var used = new List<string>();
        for (int i = 0; i < calendars.Length; i++) if (replies[i] != null) { answers.Add(replies[i]!); used.Add(calendars[i]); }
        if (answers.Count == 0) return 0;
        var proof = Ots.Build(digest, answers);
        long now = Now();
        await using var tx = await c.BeginTransactionAsync();
        await Exec(c, "DELETE FROM ots_proofs WHERE number = $1", tx, number);
        await Exec(c, "INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, created_at, updated_at) VALUES ($1,$2,$3,$4,'pending',$5,$6)", tx,
            number, Convert.ToHexString(digest).ToLowerInvariant(), Convert.ToBase64String(proof), PhpJson.StringList(used), now, now);
        await tx.CommitAsync();
        return answers.Count;
    }

    public sealed record Summary(int OtsConfirmed, int OtsStamped, int Errors);

    /// <summary>One bounded run: what constanciaMaintenanceRun does for OpenTimestamps.</summary>
    public async Task<Summary> Run(NpgsqlConnection c)
    {
        int confirmed = 0, stamped = 0, errors = 0;
        foreach (var n in await Column(c, "SELECT number FROM ots_proofs WHERE status = 'pending' AND updated_at <= $1 ORDER BY updated_at LIMIT " + PendingLimit, Now() - PendingMinAge))
        {
            // Bump first (as constanciaOtsUpgradeLater does) so PHP's own run or a page view does not check the same proof meanwhile.
            await Exec(c, "UPDATE ots_proofs SET updated_at = $1 WHERE number = $2 AND status = 'pending'", null, Now(), n);
            try { if (await Upgrade(c, n) != null) confirmed++; }
            catch (Exception e) when (e is OtsException or PostgresException or NpgsqlException) { errors++; log($"ots upgrade {n}: {e.Message}"); }
        }
        if (calendars.Length > 0)
        {
            var missing = await Column(c, "SELECT c.number FROM constancias c LEFT JOIN ots_proofs o ON o.number = c.number WHERE o.number IS NULL ORDER BY c.number LIMIT " + MissingLimit);
            foreach (var n in missing)
            {
                try { if (await Stamp(c, n) > 0) stamped++; }
                catch (Exception e) when (e is PostgresException or NpgsqlException) { errors++; log($"ots stamp {n}: {e.Message}"); }
            }
        }
        return new Summary(confirmed, stamped, errors);
    }

    public static async Task<int> RunMain(bool force, Action<string> log)
    {
        var sw = Stopwatch.StartNew();
        var url = (Environment.GetEnvironmentVariable("HASHCOD_SEAL_DATABASE_URL") ?? "").Trim();
        if (url == "") { Console.WriteLine("{\"ok\":true,\"skipped\":\"no_postgres\"}"); return 0; }
        if (Environment.GetEnvironmentVariable("HASHCOD_MAINTENANCE") == "off") { Console.WriteLine("{\"ok\":true,\"skipped\":\"maintenance_off\"}"); return 0; }
        var target = PgUrl.Parse(url);
        long every = long.TryParse(Environment.GetEnvironmentVariable("HASHCOD_JOBS_OTS_EVERY"), out var e) && e >= 60 ? e : 1200;
        await using var db = PgUrl.Open(target);
        NpgsqlConnection c;
        try { c = await Connect(db, target.Schema); }
        catch (InvalidOperationException ex) when (ex.Message == "schema_missing") { Console.WriteLine("{\"ok\":true,\"skipped\":\"no_schema\"}"); return 0; }
        await using (c)
        {
            if (!await EnsureSchema(c)) { Console.WriteLine("{\"ok\":true,\"skipped\":\"no_ledger\"}"); return 0; }
            if (!force && !await Claim(c, "ots-dotnet", every, Now())) { Console.WriteLine("{\"ok\":true,\"skipped\":\"not_due\"}"); return 0; }
            using var http = NewHttp();
            var job = new OtsJob(Ots.Calendars(Environment.GetEnvironmentVariable("HASHCOD_OTS_CALENDARS")), http, log);
            var s = await job.Run(c);
            Console.WriteLine($"{{\"ok\":true,\"otsConfirmed\":{s.OtsConfirmed},\"otsStamped\":{s.OtsStamped},\"errors\":{s.Errors},\"ms\":{sw.ElapsedMilliseconds}}}");
            return 0;
        }
    }
}
