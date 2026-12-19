/* Formato de los segmentos de Notas (docs/NOTES.md): cabecera "HNS1" y registros
 *   varint(len(payload)) | tipo (1 byte) | payload | crc32c(tipo|payload) en little-endian
 * El motor en Go (notes-engine) lo usa por cgo para escribir y leer instantáneas y deltas.
 */
#ifndef HNSEG_H
#define HNSEG_H
#include <stddef.h>
#include <stdint.h>

#define HNSEG_MAGIC "HNS1"
#define HNSEG_MAGIC_LEN 4
#define HNSEG_MAX_PAYLOAD (16u * 1024u * 1024u)

/* Errores (negativos). */
#define HNSEG_E_SHORT   -1  /* faltan bytes: el registro está cortado */
#define HNSEG_E_VARINT  -2  /* longitud mal codificada o demasiado grande */
#define HNSEG_E_CRC     -3  /* el CRC no coincide: datos dañados */
#define HNSEG_E_SPACE   -4  /* el búfer de salida no alcanza */
#define HNSEG_E_ARG     -5

uint32_t hnseg_crc32c(uint32_t crc, const uint8_t *buf, size_t len);
/* Tamaño exacto que ocupará un registro con este payload. */
size_t hnseg_record_size(size_t payload_len);
/* Escribe un registro en out; devuelve los bytes escritos o un error negativo. */
long hnseg_encode(uint8_t type, const uint8_t *payload, size_t len, uint8_t *out, size_t cap);
/* Lee un registro desde buf; devuelve los bytes consumidos o un error negativo. */
long hnseg_decode(const uint8_t *buf, size_t len, uint8_t *type, size_t *payload_off, size_t *payload_len);
#endif
