// RIPEMD-160 (Dobbertin, Bosselaers, Preneel 1996): .NET has no built-in implementation, and OpenTimestamps proofs may use it
// (op 0x03). Checked against the reference test vectors in the self-test (Program.cs) and against PHP's hash('ripemd160') in
// tests/test_hashcod_jobs_parity.php.
namespace Hashcod.Jobs;

public static class Ripemd160
{
    private static readonly int[] R = [
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
        3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12, 1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2,
        4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13];
    private static readonly int[] Rp = [
        5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
        15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13, 8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14,
        12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11];
    private static readonly int[] S = [
        11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
        11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5, 11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12,
        9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6];
    private static readonly int[] Sp = [
        8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
        9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5, 15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8,
        8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11];
    private static readonly uint[] K = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
    private static readonly uint[] Kp = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000];

    private static uint F(int j, uint x, uint y, uint z) => (j / 16) switch
    {
        0 => x ^ y ^ z,
        1 => (x & y) | (~x & z),
        2 => (x | ~y) ^ z,
        3 => (x & z) | (y & ~z),
        _ => x ^ (y | ~z),
    };

    private static uint Rol(uint x, int n) => (x << n) | (x >> (32 - n));

    public static byte[] Hash(byte[] message)
    {
        long bitLen = (long)message.Length * 8;
        int padLen = (int)((56 - (message.Length + 1) % 64 + 64) % 64);
        var data = new byte[message.Length + 1 + padLen + 8];
        message.CopyTo(data, 0);
        data[message.Length] = 0x80;
        for (int i = 0; i < 8; i++) data[data.Length - 8 + i] = (byte)(bitLen >> (8 * i));

        uint h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
        var x = new uint[16];
        for (int off = 0; off < data.Length; off += 64)
        {
            for (int i = 0; i < 16; i++) x[i] = BitConverter.ToUInt32(BitConverter.IsLittleEndian ? data.AsSpan(off + 4 * i, 4) : data.AsSpan(off + 4 * i, 4).ToArray().Reverse().ToArray());
            uint a = h0, b = h1, c = h2, d = h3, e = h4;
            uint ap = h0, bp = h1, cp = h2, dp = h3, ep = h4;
            for (int j = 0; j < 80; j++)
            {
                uint t = Rol(a + F(j, b, c, d) + x[R[j]] + K[j / 16], S[j]) + e;
                a = e; e = d; d = Rol(c, 10); c = b; b = t;
                t = Rol(ap + F(79 - j, bp, cp, dp) + x[Rp[j]] + Kp[j / 16], Sp[j]) + ep;
                ap = ep; ep = dp; dp = Rol(cp, 10); cp = bp; bp = t;
            }
            uint tt = h1 + c + dp;
            h1 = h2 + d + ep; h2 = h3 + e + ap; h3 = h4 + a + bp; h4 = h0 + b + cp; h0 = tt;
        }
        var outp = new byte[20];
        foreach (var (v, i) in new[] { h0, h1, h2, h3, h4 }.Select((v, i) => (v, i)))
            for (int k = 0; k < 4; k++) outp[4 * i + k] = (byte)(v >> (8 * k));
        return outp;
    }
}
