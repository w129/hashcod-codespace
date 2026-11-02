# SGSI-04 · Inventario de activos y clasificación de la información

## 1. Clasificación (A.5.12) y etiquetado (A.5.13)

| Nivel | Qué es | Ejemplos | Cómo se trata |
|---|---|---|---|
| **Pública** | Se puede publicar sin daño | Páginas de la web, precios, política de privacidad, DPA, documentación pública | Sin restricciones; revisar antes de publicar. |
| **Interna** | Uso de DIKTATCART; su filtración molesta pero no daña gravemente | Código fuente, documentos del SGSI, runbooks, métricas agregadas | Repositorio con acceso controlado; no se envía a terceros sin motivo. |
| **Confidencial** | Su filtración daña a usuarios o al negocio | Correos y datos de cuentas, archivos de usuarios, datos de contacto de quien sube archivos, denuncias, registros con IP, facturación | Solo en sistemas del alcance; acceso de admin con credencial; cifrado en tránsito; nunca en capturas o chats. |
| **Restringida** | Su filtración compromete la plataforma entera o a una persona | Claves y tokens (variables de Railway), clave maestra de la bóveda, ubicación en vivo de usuarios, códigos de vinculación y tokens de servidores, credencial del admin | Solo en el gestor de secretos / variables de producción o cifrado; se rota si se expone; mínimo número de copias. |

**Etiquetado:**
- Documentos: la clasificación va en el encabezado cuando no es Pública (los del SGSI son Internos).
- Código: los campos sensibles se marcan en el propio código (p. ej. `data-webmcp-sensitive` en los formularios de
  contraseña) y las tablas o claves de almacenamiento con datos Confidenciales/Restringidos se documentan aquí.
- Variables de entorno: todas las de producción se consideran Restringidas salvo que se indique lo contrario.

## 2. Inventario de activos (A.5.9)

Responsable de todos los activos: Emil Enmanuel Pieter Mora (Dirección), salvo indicación.

### Información

| ID | Activo | Dónde está | Clasificación |
|---|---|---|---|
| I-01 | Cuentas de usuario (correo, identificadores, sesiones) | Supabase Auth | Confidencial |
| I-02 | Archivos de usuarios (Files, bóveda, Hashcod Send, espacio de trabajo) | Supabase Storage / almacenamiento compartido | Confidencial |
| I-03 | Datos de contacto de quien sube archivos (solo para el admin) | Almacenamiento compartido (PostgreSQL de Railway) | Confidencial |
| I-04 | Ubicación en vivo capturada por la herramienta de ubicación | Almacenamiento de la plataforma | **Restringida** |
| I-05 | Solicitudes de tokenización y datos tokenizados | Área de tokenización (solo admin) | Confidencial |
| I-06 | Constancias PSOT y su registro | Almacenamiento + libro de constancias | Confidencial |
| I-07 | Registro de servidores de usuarios (dueño, nombre, estado, consumo) y sus tokens | PostgreSQL de Railway (`hnodes`) | Confidencial / tokens Restringidos |
| I-08 | Denuncias de abuso | PostgreSQL de Railway | Confidencial |
| I-09 | Registros técnicos (IP, puerta anti-abuso, visitas, errores) | Railway, almacenamiento de la puerta | Confidencial |
| I-10 | Suscripciones y planes Pro | Cookies firmadas + cuentas | Confidencial |
| I-11 | Código fuente y pruebas | GitHub `w129/hashcod-codespace` | Interna |
| I-12 | Documentos del SGSI y runbooks | `docs/` del repositorio | Interna |
| I-13 | Evidencia legal (ONAPI, Registro Mercantil, RNC) | `legal-evidence/`, imágenes publicadas | Pública |

### Secretos (todos Restringidos)

| ID | Secreto | Dónde vive |
|---|---|---|
| S-01 | `L8_VAULT_MASTER_KEY` (bóveda AES-256-GCM) | Variables de Railway + copia offline cifrada |
| S-02 | `L8_ACCESS_GATE_COOKIE_SECRET`, `L8_COUPON_SIGNING_KEY`, `L8_AUTH_PEPPER`, `L8_DILITHIUM5_REGISTER_KEY` | Variables de Railway + gestor de secretos |
| S-03 | Claves de Supabase (`SUPABASE_SECRET_KEY`, claves de cuentas) | Variables de Railway |
| S-04 | `CLOUDFLARE_API_TOKEN` (rotado tras exposición, ver REG-01 INC-2026-001) | Variables de Railway |
| S-05 | `IPQS_API_KEY`, `HASHCOD_TOKENIZATION_AREA_KEY`, `HASHCOD_SHARED_CLOUD_SERVICE_KEY` | Variables de Railway |
| S-06 | `HASHCOD_STATE_DATABASE_URL` (credencial de PostgreSQL) | Referencia de Railway `${{Postgres.DATABASE_URL}}` |
| S-07 | Credencial ES256 del admin (Windows Hello) | Chip de la laptop; nunca sale del equipo |
| S-08 | Claves de firma ML-DSA de acciones | Variables de Railway |

### Servicios y software

| ID | Activo | Proveedor / ubicación | Función |
|---|---|---|---|
| SW-01 | Aplicación PHP + Caddy (imagen Docker) | Railway | Plataforma |
| SW-02 | PostgreSQL | Railway | Estado compartido |
| SW-03 | Supabase (Auth, Storage, BD) | Supabase, us-east-1 | Cuentas y archivos |
| SW-04 | DNS, protección, Turnstile, túneles | Cloudflare | Red y borde |
| SW-05 | Repositorio y GitHub Actions | GitHub | Código, CI, uptime |
| SW-06 | Reputación de IP / VPN | IPQS | Puerta de entrada |
| SW-07 | Agente local de servidores (`local-agent/`) | Equipos de usuarios (fuera del alcance), distribuido por la plataforma | Publicar servidores |
| SW-08 | Revisión de código por IA | Anthropic (a petición del usuario) | Revisión /test |
| SW-09 | Agentes de IA de desarrollo | Proveedores de IA | Escribir código y documentos |
| SW-10 | Dominio hashcodcodespace.dev | Registrador + Cloudflare DNS | Identidad de la plataforma |

### Equipos y personas

| ID | Activo | Notas |
|---|---|---|
| HW-01 | Laptop de administración (Windows, Windows Hello) | Única desde la que funciona el admin; red 38.196.115.0/24. Debe tener BitLocker. |
| HW-02 | Teléfono del fundador | 2FA de proveedores, WhatsApp de soporte. |
| HW-03 | Discos externos | Uso puntual; no deben guardar datos Confidenciales sin cifrar. |
| P-01 | Fundador | Conocimiento crítico; ver plan de continuidad en SGSI-03. |

## 3. Mantenimiento

Este inventario se revisa cada trimestre junto con la revisión de accesos y cada vez que se añade una herramienta,
proveedor o variable de producción.

## Aprobación

| Versión | Fecha | Cambios | Aprobado por |
|---|---|---|---|
| 1.0 | | Primera versión | |
