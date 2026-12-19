// OpenTimestamps: the same parser, serializer and upgrade as constancia-ots.php, byte for byte (tests/test_hashcod_jobs_parity.php
// compares both). Format as in python-opentimestamps: a node is a list of items, every item but the last prefixed by 0xff; an item
// is 0x00 + attestation (8-byte tag + varbytes payload) or an op (0xf0 append / 0xf1 prepend with a varbytes argument; 0x08 sha256,
// 0x02 sha1, 0x03 ripemd160, 0xf2 reverse, 0xf3 hex, 0x67 keccak256) followed by its node.
using System.Security.Cryptography;
using System.Text;

namespace Hashcod.Jobs;

public sealed class OtsException(string message) : Exception(message);

public sealed class OtsReader(byte[] bytes)
{
    private readonly byte[] _b = bytes;
    public int Pos;

    public byte Byte()
    {
        if (Pos >= _b.Length) throw new OtsException("ots: truncated");
        return _b[Pos++];
    }

    public byte[] Bytes(long n)
    {
        if (n < 0 || Pos + n > _b.Length) throw new OtsException("ots: truncated");
        var s = _b.AsSpan(Pos, (int)n).ToArray();
        Pos += (int)n;
        return s;
    }

    /// <summary>Like PHP's: at most 8 bytes (the shift check runs after every byte, the last one too).</summary>
    public long VarUint()
    {
        long v = 0; int shift = 0; byte c;
        do
        {
            c = Byte();
            v |= (long)(c & 0x7f) << shift;
            shift += 7;
            if (shift > 56) throw new OtsException("ots: varuint");
        } while ((c & 0x80) != 0);
        return v;
    }

    public byte[] VarBytes(int max = 8192)
    {
        long n = VarUint();
        if (n > max) throw new OtsException("ots: too long");
        return Bytes(n);
    }
}

public sealed record OtsAttestation(byte[] Tag, byte[] Payload)
{
    public bool SameAs(OtsAttestation o) => Tag.AsSpan().SequenceEqual(o.Tag) && Payload.AsSpan().SequenceEqual(o.Payload);
}

public sealed record OtsOp(byte Tag, byte[]? Arg, OtsNode Child);

public sealed class OtsNode(byte[]? msg)
{
    public byte[]? Msg = msg;
    public List<OtsAttestation> Atts = [];
    public List<OtsOp> Ops = [];
}

public static class Ots
{
    public static readonly byte[] Magic = [0x00, .. "OpenTimestamps"u8, 0x00, 0x00, .. "Proof"u8, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94];
    public static readonly byte[] Pending = [0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e];
    public static readonly byte[] Bitcoin = [0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01];
    public static readonly string[] DefaultCalendars = ["https://alice.btc.calendar.opentimestamps.org", "https://bob.btc.calendar.opentimestamps.org"];

    private static readonly byte[] NoArgOps = [0x08, 0x02, 0x03, 0xf2, 0xf3, 0x67];

    public static byte[] VarUintBytes(long v)
    {
        var s = new List<byte>();
        do
        {
            byte c = (byte)(v & 0x7f);
            v >>= 7;
            s.Add((byte)(c | (v != 0 ? 0x80 : 0)));
        } while (v != 0);
        return [.. s];
    }

    public static byte[] VarBytesOf(byte[] b) => [.. VarUintBytes(b.Length), .. b];

    public static byte[]? Apply(byte tag, byte[]? arg, byte[] msg) => tag switch
    {
        0xf0 => [.. msg, .. arg!],
        0xf1 => [.. arg!, .. msg],
        0x08 => SHA256.HashData(msg),
        0x02 => SHA1.HashData(msg),
        0x03 => Ripemd160.Hash(msg),
        0xf2 => [.. msg.Reverse()],
        0xf3 => Encoding.ASCII.GetBytes(Convert.ToHexString(msg).ToLowerInvariant()),
        _ => null,   // e.g. keccak256: not computable here, the branch is kept as is
    };

    /// <summary>Parses one node. <paramref name="msg"/> is the message the node commits to (null below an op we cannot compute).</summary>
    public static OtsNode Parse(OtsReader r, byte[]? msg, int depth = 0)
    {
        if (depth > 256) throw new OtsException("ots: too deep");
        var node = new OtsNode(msg);
        void Item(byte tag)
        {
            if (tag == 0x00)
            {
                var t = r.Bytes(8);
                node.Atts.Add(new OtsAttestation(t, r.VarBytes()));
                return;
            }
            byte[]? arg = tag is 0xf0 or 0xf1 ? r.VarBytes(4096) : null;
            if (arg == null && Array.IndexOf(NoArgOps, tag) < 0) throw new OtsException("ots: unknown op");
            node.Ops.Add(new OtsOp(tag, arg, Parse(r, msg == null ? null : Apply(tag, arg, msg), depth + 1)));
        }
        byte tag = r.Byte();
        while (tag == 0xff) { Item(r.Byte()); tag = r.Byte(); }
        Item(tag);
        return node;
    }

    public static byte[] Serialize(OtsNode node)
    {
        var items = new List<byte[]>();
        foreach (var a in node.Atts) items.Add([0x00, .. a.Tag, .. VarBytesOf(a.Payload)]);
        foreach (var op in node.Ops) items.Add([op.Tag, .. (op.Arg == null ? [] : VarBytesOf(op.Arg)), .. Serialize(op.Child)]);
        var outp = new List<byte>();
        for (int i = 0; i < items.Count; i++)
        {
            if (i < items.Count - 1) outp.Add(0xff);
            outp.AddRange(items[i]);
        }
        return [.. outp];
    }

    public static List<long> BitcoinHeights(OtsNode node)
    {
        var h = new List<long>();
        foreach (var a in node.Atts) if (a.Tag.AsSpan().SequenceEqual(Bitcoin)) h.Add(new OtsReader(a.Payload).VarUint());
        foreach (var op in node.Ops) h.AddRange(BitcoinHeights(op.Child));
        return h;
    }

    /// <summary>Detached .ots file: magic, version 1, file-hash op SHA-256, digest, then the calendars' timestamps as forks.</summary>
    public static byte[] Build(byte[] sha256Raw, IReadOnlyList<byte[]> calendarTimestamps)
    {
        var outp = new List<byte>(Magic) { 0x01, 0x08 };
        outp.AddRange(sha256Raw);
        for (int i = 0; i < calendarTimestamps.Count; i++)
        {
            if (i < calendarTimestamps.Count - 1) outp.Add(0xff);
            outp.AddRange(calendarTimestamps[i]);
        }
        return [.. outp];
    }

    /// <summary>constanciaOtsCalendars() as the web server sees it: HASHCOD_OTS_CALENDARS, "off" disables, empty means the defaults.</summary>
    public static string[] Calendars(string? raw)
    {
        raw = (raw ?? "").Trim();
        if (raw == "off") return [];
        if (raw == "") return DefaultCalendars;
        return [.. raw.Split(',').Select(u => u.Trim()).Where(u => u.StartsWith("https://", StringComparison.Ordinal))];
    }

    private static string PhpRtrimSlash(string s) => s.TrimEnd('/');

    /// <summary>Only calendars we stamp with (or configured ones) are ever contacted: the URI inside a proof is not trusted.</summary>
    public static bool TrustedCalendar(byte[] uri, IEnumerable<string> configured)
    {
        // PHP compares bytes; a URI that is not valid UTF-8 can never equal an ASCII calendar URL.
        string? u;
        try { u = new UTF8Encoding(false, true).GetString(uri); } catch (DecoderFallbackException) { return false; }
        var want = PhpRtrimSlash(u);
        return DefaultCalendars.Concat(configured).Any(c => PhpRtrimSlash(c) == want);
    }

    /// <summary>Walks the tree; for each pending attestation asks its calendar for the upgraded timestamp and merges it.</summary>
    public static void UpgradeNode(OtsNode node, Func<string, byte[]?> fetch, IReadOnlyList<string> configured, ref int merged)
    {
        int attCount = node.Atts.Count;   // PHP's foreach walks a snapshot: attestations merged below are not revisited
        for (int i = 0; i < attCount; i++)
        {
            var a = node.Atts[i];
            if (!a.Tag.AsSpan().SequenceEqual(Pending) || node.Msg == null) continue;
            var uri = new OtsReader(a.Payload).VarBytes(1000);
            if (!TrustedCalendar(uri, configured)) continue;
            var url = PhpRtrimSlash(Encoding.UTF8.GetString(uri)) + "/timestamp/" + Convert.ToHexString(node.Msg).ToLowerInvariant();
            var answer = fetch(url);
            if (answer == null || answer.Length == 0) continue;
            OtsNode upgrade;
            try { upgrade = Parse(new OtsReader(answer), node.Msg); } catch (Exception) { continue; }
            if (BitcoinHeights(upgrade).Count == 0) continue;   // only merge what actually completes the proof
            foreach (var ua in upgrade.Atts) if (!node.Atts.Any(x => x.SameAs(ua))) node.Atts.Add(ua);
            node.Ops.AddRange(upgrade.Ops);
            merged++;
        }
        int opCount = node.Ops.Count;
        for (int i = 0; i < opCount; i++) UpgradeNode(node.Ops[i].Child, fetch, configured, ref merged);
    }

    /// <summary>
    /// The upgrade of one stored proof (constanciaOtsUpgrade without the database): returns the new proof bytes and the lowest
    /// Bitcoin block height once complete, or null while it is still pending (or when the bytes are not a proof we issue).
    /// </summary>
    public static (byte[] Proof, long Height)? Upgrade(byte[] bin, Func<string, byte[]?> fetch, IReadOnlyList<string> configured)
    {
        int head = Magic.Length + 2;   // magic, version, file-hash op (sha256)
        if (bin.Length < head || !bin.AsSpan(0, Magic.Length).SequenceEqual(Magic) || bin[Magic.Length] != 0x01 || bin[Magic.Length + 1] != 0x08) return null;
        // PHP's substr() clips silently; a short digest makes the parse below fail just as it does there.
        var digest = bin.AsSpan(head, Math.Min(32, bin.Length - head)).ToArray();
        var rest = bin.Length > head + 32 ? bin.AsSpan(head + 32).ToArray() : [];
        var root = Parse(new OtsReader(rest), digest);
        int merged = 0;
        UpgradeNode(root, fetch, configured, ref merged);
        var heights = BitcoinHeights(root);
        if (heights.Count == 0) return null;
        return ([.. bin.AsSpan(0, head + 32), .. Serialize(root)], heights.Min());
    }
}
