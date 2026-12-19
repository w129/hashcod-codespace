#!/bin/sh
# Certificados del enlace interno Caddy/gateway ⇄ motor de Notas (docs/NOTES.md): https con TLS mutuo, solo en esta máquina.
#   scripts/notes-tls.sh <carpeta>
# Crea una CA de un solo uso, el certificado del motor (hashcod-notes.internal, 127.0.0.1), los de cliente de Caddy y del gateway de
# Rust (solo este puede guardar códigos de Hashcod Send) y borra la clave de la CA: nadie puede emitir otro certificado de cliente. Se ejecuta en cada arranque (docker-entrypoint.sh).
set -eu
dir="${1:?uso: notes-tls.sh <carpeta>}"
umask 077
rm -rf "$dir"
mkdir -p "$dir"
cd "$dir"
ec="-newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes"
openssl req -x509 $ec -days 825 -subj "/CN=hashcod-notes-ca" -keyout ca.key -out ca.pem \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign" 2>/dev/null
leaf() { # nombre CN usos
  openssl req $ec -subj "/CN=$2" -keyout "$1.key" -out "$1.csr" 2>/dev/null
  printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=%s\nsubjectAltName=DNS:hashcod-notes.internal,IP:127.0.0.1\n' "$3" > "$1.ext"
  openssl x509 -req -in "$1.csr" -CA ca.pem -CAkey ca.key -CAcreateserial -days 825 -sha256 -extfile "$1.ext" -out "$1.pem" 2>/dev/null
}
leaf server hashcod-notes.internal serverAuth
leaf caddy hashcod-caddy clientAuth
leaf gateway hashcod-gateway clientAuth
rm -f ca.key ./*.csr ./*.ext ./*.srl
openssl verify -CAfile ca.pem server.pem caddy.pem gateway.pem >/dev/null
