#include "hnseg.h"

/* CRC-32C (Castagnoli, polinomio reflejado 0x82F63B78) con tabla de 256 entradas creada una vez. */
static uint32_t crc_table[256];
static int crc_ready = 0;

static void crc_init(void) {
    for (uint32_t i = 0; i < 256; i++) {
        uint32_t c = i;
        for (int k = 0; k < 8; k++) c = (c & 1u) ? (c >> 1) ^ 0x82F63B78u : (c >> 1);
        crc_table[i] = c;
    }
    crc_ready = 1;
}

uint32_t hnseg_crc32c(uint32_t crc, const uint8_t *buf, size_t len) {
    if (!crc_ready) crc_init();
    crc = ~crc;
    for (size_t i = 0; i < len; i++) crc = crc_table[(crc ^ buf[i]) & 0xFFu] ^ (crc >> 8);
    return ~crc;
}

static size_t varint_len(size_t v) {
    size_t n = 1;
    while (v >= 0x80) { v >>= 7; n++; }
    return n;
}

size_t hnseg_record_size(size_t payload_len) {
    return varint_len(payload_len) + 1 + payload_len + 4;
}

long hnseg_encode(uint8_t type, const uint8_t *payload, size_t len, uint8_t *out, size_t cap) {
    if (!out || (len && !payload)) return HNSEG_E_ARG;
    if (len > HNSEG_MAX_PAYLOAD) return HNSEG_E_VARINT;
    size_t need = hnseg_record_size(len);
    if (cap < need) return HNSEG_E_SPACE;
    size_t p = 0, v = len;
    while (v >= 0x80) { out[p++] = (uint8_t)(v | 0x80); v >>= 7; }
    out[p++] = (uint8_t)v;
    size_t body = p;
    out[p++] = type;
    for (size_t i = 0; i < len; i++) out[p++] = payload[i];
    uint32_t c = hnseg_crc32c(0, out + body, 1 + len);
    out[p++] = (uint8_t)c; out[p++] = (uint8_t)(c >> 8); out[p++] = (uint8_t)(c >> 16); out[p++] = (uint8_t)(c >> 24);
    return (long)p;
}

long hnseg_decode(const uint8_t *buf, size_t len, uint8_t *type, size_t *payload_off, size_t *payload_len) {
    if (!buf || !type || !payload_off || !payload_len) return HNSEG_E_ARG;
    size_t p = 0, v = 0;
    int shift = 0;
    for (;;) {
        if (p >= len) return HNSEG_E_SHORT;
        if (shift > 28) return HNSEG_E_VARINT;
        uint8_t b = buf[p++];
        v |= (size_t)(b & 0x7F) << shift;
        if (!(b & 0x80)) break;
        shift += 7;
    }
    if (v > HNSEG_MAX_PAYLOAD) return HNSEG_E_VARINT;
    if (len - p < 1 + v + 4) return HNSEG_E_SHORT;
    uint32_t want = (uint32_t)buf[p + 1 + v] | ((uint32_t)buf[p + 2 + v] << 8) | ((uint32_t)buf[p + 3 + v] << 16) | ((uint32_t)buf[p + 4 + v] << 24);
    if (hnseg_crc32c(0, buf + p, 1 + v) != want) return HNSEG_E_CRC;
    *type = buf[p];
    *payload_off = p + 1;
    *payload_len = v;
    return (long)(p + 1 + v + 4);
}
