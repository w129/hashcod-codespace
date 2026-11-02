# SGSI de Hashcod Codespace — Índice y control de documentos

Sistema de Gestión de la Seguridad de la Información (SGSI) de DIKTATCART para la plataforma Hashcod Codespace,
basado en la norma ISO/IEC 27001:2022.

> Estado: **borradores para aprobación**. Ningún documento rige hasta que la Dirección lo apruebe (firma y fecha
> en la tabla de aprobación de cada uno). Mientras tanto, la comunicación pública permitida es:
> «Estamos implementando un Sistema de Gestión de la Seguridad de la Información basado en la norma ISO/IEC 27001:2022.»

## Documentos

| Código | Documento | Cláusulas / controles | Versión | Estado |
|---|---|---|---|---|
| SGSI-00 | Este índice y control de documentos | 7.5 | 1.0 | Borrador |
| SGSI-01 | [Contexto, partes interesadas y alcance](01-CONTEXTO-Y-ALCANCE.md) | 4.1, 4.2, 4.3, 4.4 | 1.0 | Borrador |
| SGSI-02 | [Política de seguridad de la información y compromiso de la Dirección](02-POLITICA-DE-SEGURIDAD.md) | 5.1, 5.2, A.5.1, A.5.4 | 1.0 | Borrador |
| SGSI-03 | [Roles, responsabilidades y controles compensatorios](03-ROLES-Y-RESPONSABILIDADES.md) | 5.3, A.5.2, A.5.3 | 1.0 | Borrador |
| SGSI-04 | [Inventario de activos y clasificación de la información](04-INVENTARIO-Y-CLASIFICACION.md) | A.5.9, A.5.12, A.5.13 | 1.0 | Borrador |
| SGSI-05 | [Gestión de riesgos: metodología, análisis y plan de tratamiento](05-GESTION-DE-RIESGOS.md) | 6.1, 8.2, 8.3 | 1.0 | Borrador |
| SGSI-06 | [Declaración de Aplicabilidad (SoA)](06-DECLARACION-DE-APLICABILIDAD.md) | 6.1.3 d) | 1.0 | Borrador |
| SGSI-07 | [Objetivos de seguridad y cómo se miden](07-OBJETIVOS.md) | 6.2, 9.1 | 1.0 | Borrador |
| REG-01 | [Registro de incidentes y lecciones aprendidas](REGISTRO-DE-INCIDENTES.md) | A.5.24–A.5.27, 10.2 | — | En uso |
| — | [Análisis de brechas (punto de partida)](ANALISIS-DE-BRECHAS.md) | Todas | 1.0 | Referencia |

Documentos técnicos existentes que forman parte del SGSI: `SECURITY.md`, `docs/SECURITY_OPERATIONS.md`,
`docs/ADMIN-DEVICE.md`, `docs/GATE_RUNBOOK.md`, `docs/ABUSE_GATE.md`, `docs/VPN_GATE.md`, `docs/SERVERS.md`,
`docs/TOKENIZATION.md`, `privacy.php` (política de privacidad) y `data-processing-addendum.php` (DPA).

## Reglas de control de documentos (7.5)

1. **Dónde viven:** en este repositorio, carpeta `docs/iso27001/`. Git guarda el historial completo de cambios,
   quién los hizo y cuándo; eso es la evidencia de control de versiones.
2. **Aprobación:** cada documento tiene al final una tabla de aprobación. La Dirección la completa (nombre, fecha,
   versión). Un cambio de fondo sube la versión (1.0 → 1.1 o 2.0) y requiere aprobar de nuevo.
3. **Revisión:** todos los documentos se revisan **al menos una vez al año** (en la revisión por la Dirección) y
   cada vez que cambie algo importante: proveedor nuevo, incidente grave, cambio de alcance o de la norma.
4. **Acceso:** los documentos del SGSI son información **Interna** (ver SGSI-04). El repositorio debe ser privado o,
   si es público, estos documentos no deben contener datos Confidenciales ni Restringidos (nunca valores de claves,
   IP completas de personas ni datos de usuarios).
5. **Registros:** los registros (incidentes, revisiones de acceso, pruebas de restauración, auditorías) se conservan
   **al menos 3 años** (un ciclo de certificación completo).
6. **Obsoletos:** un documento retirado se borra del árbol actual; queda en el historial de Git como referencia.
