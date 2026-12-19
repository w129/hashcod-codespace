/* Prueba del formato en C, sin Go: cc -O2 -Wall -Wextra -Werror ../codec/hnseg.c hnseg_test.c && ./a.out */
#include "../codec/hnseg.h"
#include <stdio.h>
#include <string.h>

static int fails = 0;
#define CHECK(c) do { if (!(c)) { fprintf(stderr, "FALLA %s:%d %s\n", __FILE__, __LINE__, #c); fails++; } } while (0)

int main(void) {
    /* Vector conocido de CRC-32C: "123456789" -> 0xE3069283 (RFC 3720). */
    CHECK(hnseg_crc32c(0, (const uint8_t *)"123456789", 9) == 0xE3069283u);
    uint8_t out[512], t; size_t off, plen;
    const char *msg = "hola notas";
    long n = hnseg_encode(7, (const uint8_t *)msg, strlen(msg), out, sizeof out);
    CHECK(n == (long)hnseg_record_size(strlen(msg)));
    CHECK(hnseg_decode(out, (size_t)n, &t, &off, &plen) == n);
    CHECK(t == 7 && plen == strlen(msg) && memcmp(out + off, msg, plen) == 0);
    /* Cortado y dañado. */
    CHECK(hnseg_decode(out, (size_t)n - 1, &t, &off, &plen) == HNSEG_E_SHORT);
    out[3] ^= 0x01;
    CHECK(hnseg_decode(out, (size_t)n, &t, &off, &plen) == HNSEG_E_CRC);
    /* Sin espacio y longitud de varios bytes (300 -> varint de 2 bytes). */
    CHECK(hnseg_encode(1, (const uint8_t *)msg, 3, out, 4) == HNSEG_E_SPACE);
    uint8_t big[300]; memset(big, 'x', sizeof big);
    n = hnseg_encode(2, big, sizeof big, out, sizeof out);
    CHECK(n == 2 + 1 + 300 + 4);
    CHECK(hnseg_decode(out, (size_t)n, &t, &off, &plen) == n && plen == 300 && off == 3);
    /* Payload vacío. */
    n = hnseg_encode(3, NULL, 0, out, sizeof out);
    CHECK(n == 6 && hnseg_decode(out, 6, &t, &off, &plen) == 6 && plen == 0 && t == 3);
    if (fails) return 1;
    puts("hnseg: todo bien");
    return 0;
}
