# Comandos de OpencriptG Desktop v0.1.0

En la terminal central escribe exactamente uno de estos ejemplos:

```text
help
version
status
ocg test
ocg catalog
ocg catalog aes
ocg gen sha256 mi_hash
ocg gen sha512 resumen
ocg gen aes256-gcm sobre
ocg gen ed25519 firma
ocg gen uuidv4 identificador
ocg gen token llave
ocg list
ocg open codes/hash/mi_hash.coffee
ocg run codes/hash/mi_hash.coffee
ocg hash sha256 "prueba"
ocg hash sha512 "texto"
ocg token 32
ocg uuid
ocg keygen ed25519
ocg sign codes/hash/mi_hash.coffee
ocg verify-signature codes/hash/mi_hash.coffee
ocg seal codes/hash/mi_hash.coffee
ocg verify codes/hash/mi_hash.coffee
ocg count codes/hash/mi_hash.coffee
ocg variables set PROYECTO OpencriptG
ocg variables get PROYECTO
ocg variables list
clear
```

La terminal no ejecuta comandos de CMD, PowerShell ni `eval`. Los códigos generados `.coffee` son editables; `ocg run` ejecuta el motor interno del preset, no el contenido fuente modificado. El catálogo tiene 7 plantillas operativas, 6 entradas informativas pendientes y carece todavía de integración integral de la biblioteca original.
