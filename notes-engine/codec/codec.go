// Package codec envuelve el formato de segmentos escrito en C (hnseg.c) para el motor de notas.
package codec

/*
#cgo CFLAGS: -O2 -Wall -Wextra
#include "hnseg.h"
*/
import "C"

import (
	"errors"
	"unsafe"
)

// Record es un registro de un segmento: un tipo y sus bytes.
type Record struct {
	Type    byte
	Payload []byte
}

var (
	ErrMagic   = errors.New("segmento sin cabecera HNS1")
	ErrShort   = errors.New("segmento cortado")
	ErrVarint  = errors.New("longitud de registro inválida")
	ErrCRC     = errors.New("CRC del registro no coincide: datos dañados")
	ErrTooBig  = errors.New("registro demasiado grande")
	errUnknown = errors.New("error del formato")
)

const magic = C.HNSEG_MAGIC

func cErr(rc C.long) error {
	switch rc {
	case C.HNSEG_E_SHORT:
		return ErrShort
	case C.HNSEG_E_VARINT:
		return ErrVarint
	case C.HNSEG_E_CRC:
		return ErrCRC
	case C.HNSEG_E_SPACE:
		return ErrTooBig
	}
	return errUnknown
}

func bptr(b []byte) *C.uint8_t {
	if len(b) == 0 {
		return nil
	}
	return (*C.uint8_t)(unsafe.Pointer(&b[0]))
}

// CRC32C devuelve el CRC-32C (Castagnoli) de b, calculado en C.
func CRC32C(b []byte) uint32 {
	return uint32(C.hnseg_crc32c(0, bptr(b), C.size_t(len(b))))
}

// Encode arma un segmento: cabecera y registros.
func Encode(recs []Record) ([]byte, error) {
	size := len(magic)
	for _, r := range recs {
		if len(r.Payload) > C.HNSEG_MAX_PAYLOAD {
			return nil, ErrTooBig
		}
		size += int(C.hnseg_record_size(C.size_t(len(r.Payload))))
	}
	out := make([]byte, size)
	copy(out, magic)
	p := len(magic)
	for _, r := range recs {
		n := C.hnseg_encode(C.uint8_t(r.Type), bptr(r.Payload), C.size_t(len(r.Payload)), bptr(out[p:]), C.size_t(len(out)-p))
		if n < 0 {
			return nil, cErr(n)
		}
		p += int(n)
	}
	return out, nil
}

// Decode lee todos los registros de un segmento y comprueba cada CRC.
func Decode(seg []byte) ([]Record, error) {
	if len(seg) < len(magic) || string(seg[:len(magic)]) != magic {
		return nil, ErrMagic
	}
	var recs []Record
	p := len(magic)
	for p < len(seg) {
		var t C.uint8_t
		var off, plen C.size_t
		n := C.hnseg_decode(bptr(seg[p:]), C.size_t(len(seg)-p), &t, &off, &plen)
		if n < 0 {
			return nil, cErr(n)
		}
		payload := make([]byte, int(plen))
		copy(payload, seg[p+int(off):p+int(off)+int(plen)])
		recs = append(recs, Record{Type: byte(t), Payload: payload})
		p += int(n)
	}
	return recs, nil
}
