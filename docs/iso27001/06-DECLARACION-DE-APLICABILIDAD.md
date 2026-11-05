# SGSI-06 · Declaración de Aplicabilidad (SoA)

Documento exigido por la cláusula 6.1.3 d) de ISO/IEC 27001:2022. Para cada uno de los 93 controles del Anexo A
indica si se aplica, por qué, en qué estado está y cómo se implementa. Se generó a partir del
[análisis de brechas](ANALISIS-DE-BRECHAS.md) y del [análisis de riesgos](05-GESTION-DE-RIESGOS.md); al cambiar
cualquiera de los dos hay que actualizar esta tabla.

**Resumen:** se aplican **91** controles y se excluyen **2** (5.11 y 8.23, con justificación).
De los aplicables: 18 implementados, 48 parciales, 18 planificados y 7 heredados de proveedores
(se acreditan con sus informes SOC 2 / ISO 27001, que hay que guardar como evidencia).

**Avance de la Fase 1:** los documentos SGSI-01 a SGSI-07 y el registro REG-01 (2 de noviembre de 2026) cubren
los controles 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.9, 5.12, 5.13 y 5.27. Pasan a **Implementado** cuando la Dirección los
apruebe y, en 5.5/5.6, cuando se completen los contactos.

Estados: **Implementado** (funciona y hay evidencia) · **Parcial** (existe; falta documento, registro o completar) ·
**Planificado** (en el plan de tratamiento o en la Fase 2 de políticas) · **Heredado** (lo cumple el proveedor).

### A.5 Controles organizacionales

| Control | Aplica | Justificación | Estado | Implementación / pendiente |
|---|---|---|---|---|
| 5.1 Políticas de seguridad | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Parcial | `SECURITY.md`, `docs/SECURITY_OPERATIONS.md`. Falta política aprobada + políticas temáticas. |
| 5.2 Roles y responsabilidades | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Parcial | `docs/GATE_RUNBOOK.md`. Falta documento general. |
| 5.3 Segregación de funciones | Sí | Riesgos R-02, R-11 | Parcial | Una sola persona (lo reconoce el runbook). Documentar **controles compensatorios**: CI obligatorio, registro de acciones del admin, revisión periódica. |
| 5.4 Responsabilidades de la dirección | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Planificado | Compromiso firmado de la dirección. |
| 5.5 Contacto con autoridades | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Planificado | Lista: CSIRT-RD, Policía (delitos de alta tecnología), DGII, protección de datos. |
| 5.6 Contacto con grupos de interés | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Planificado | Suscribirse a avisos (OWASP, avisos de PHP/Node, Cloudflare/Railway/Supabase status). |
| 5.7 Inteligencia de amenazas | Sí | Riesgos R-09 | Implementado | `threat-intel.php`, IPQS, puerta anti-abuso (`docs/ABUSE_GATE.md`, `COBIT_GATE.md`). |
| 5.8 Seguridad en la gestión de proyectos | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Parcial | `CLAUDE.md` y pruebas por cambio. Falta checklist de seguridad por proyecto. |
| 5.9 Inventario de activos | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Planificado | Inventario: dominios, servicios, bases de datos, claves (sin valores), laptop, repositorios, cuentas de proveedor. |
| 5.10 Uso aceptable | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Parcial | Aceptación de políticas por usuarios (`policy-consent-lib.php`). Falta norma interna de uso aceptable. |
| 5.11 Devolución de activos | No | Sin empleados hoy. | — | Excluido; se revisa cada año. |
| 5.12 Clasificación de la información | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Planificado | Esquema simple: Pública / Interna / Confidencial / Restringida (claves, datos de ubicación, contactos de uploaders). |
| 5.13 Etiquetado | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Planificado | Cómo se marca cada nivel (en documentos y en el código/BD). |
| 5.14 Transferencia de información | Sí | Riesgos R-01, R-11 | Implementado | TLS + HSTS preload, códigos de paquete en Hashcod Send, enlaces privados firmados con HMAC en servidores. |
| 5.15 Control de acceso | Sí | Riesgos R-02, R-03 | Parcial | Técnico sólido (`adminRequire`, RLS en Supabase, comprobación de dueño). Falta política de control de acceso escrita. |
| 5.16 Gestión de identidades | Sí | Riesgos R-03 | Parcial | Cuentas Supabase; suspensión/eliminación desde admin. Falta procedimiento de altas/bajas. |
| 5.17 Información de autenticación | Sí | Riesgos R-01, R-03 | Parcial | Pepper, credencial de hardware del admin. Falta política de contraseñas y **2FA para cuentas de usuario**. |
| 5.18 Derechos de acceso | Sí | Riesgos R-02 | Parcial | Falta **revisión periódica** registrada (quién tiene acceso a Railway, Cloudflare, Supabase, GitHub). |
| 5.19 Seguridad con proveedores | Sí | Riesgos R-07 | Parcial | DPA Anexo 5 lista proveedores. Falta evaluación de cada uno (sus certificaciones). |
| 5.20 Acuerdos con proveedores | Sí | Riesgos R-07 | Parcial | Guardar los términos/DPA aceptados de Railway, Cloudflare, Supabase, GitHub, IPQS. |
| 5.21 Cadena de suministro TIC | Sí | Riesgos R-04, R-17 | Parcial | `package-lock.json`. Falta escaneo automático de dependencias (Dependabot / `npm audit`). |
| 5.22 Seguimiento de proveedores | Sí | Riesgos R-07 | Planificado | Revisión anual de proveedores + vigilancia de sus incidentes. |
| 5.23 Seguridad en servicios cloud | Sí | Riesgos R-07 | Parcial | Configuración documentada (`SECURITY.md`). Falta política de uso de cloud y plan de salida. |
| 5.24 Plan de gestión de incidentes | Sí | Riesgos R-15 | Parcial | DPA cl. 7, `SECURITY_OPERATIONS.md` §4. Falta plan de respuesta a incidentes. |
| 5.25 Evaluación de eventos | Sí | Riesgos R-08, R-09 | Parcial | Puerta anti-abuso clasifica eventos; denuncias en `/denunciar`. Falta criterio escrito evento → incidente. |
| 5.26 Respuesta a incidentes | Sí | Riesgos R-01 | Parcial | Procedimientos sueltos (revocar credenciales, suspender servidores). Falta procedimiento único. |
| 5.27 Aprendizaje de incidentes | Sí | Riesgos R-01 | Planificado | **Registro de incidentes.** Primer caso a registrar: token de Cloudflare visible en una captura (rotado). |
| 5.28 Recopilación de evidencias | Sí | Riesgos R-02, R-11 | Parcial | `legal-evidence/`, recibos de `atomic-time.php`, constancias. Falta procedimiento de cadena de custodia. |
| 5.29 Seguridad durante interrupciones | Sí | Riesgos R-13 | Planificado | Qué controles se mantienen si cae Railway/Supabase/Cloudflare. |
| 5.30 Continuidad TIC | Sí | Riesgos R-05, R-13 | Parcial | Restauración documentada (`SECURITY_OPERATIONS.md` §2). **Nunca probada con registro.** Definir RTO/RPO. |
| 5.31 Requisitos legales y contractuales | Sí | Riesgos R-15, R-16 | Parcial | Privacidad y DPA. Falta registro de leyes aplicables (RD: Ley 172-13 de datos, Ley 53-07 de delitos de alta tecnología; RGPD si hay usuarios en la UE). |
| 5.32 Propiedad intelectual | Sí | Riesgos R-16 | Implementado | `LICENSE.md`, `THIRD_PARTY_NOTICES.md`, registro de marca ONAPI. |
| 5.33 Protección de registros | Sí | Riesgos R-15 | Parcial | Git e historial. Falta definir retención de logs y registros del SGSI. |
| 5.34 Privacidad y datos personales | Sí | Riesgos R-10 | Parcial | `privacy.php`, `data-processing-addendum.php`. Falta **evaluación de impacto** de la herramienta de ubicación en vivo y de los datos de contacto de uploaders. |
| 5.35 Revisión independiente | Sí | Riesgos R-17 | Planificado | La auditoría interna (por alguien que no implementó) o una revisión externa. |
| 5.36 Cumplimiento de políticas | Sí | Requisito del SGSI y de las partes interesadas (SGSI-01 §2) | Parcial | CI de seguridad bloquea regresiones. Falta revisión periódica registrada. |
| 5.37 Procedimientos operativos documentados | Sí | Riesgos R-06 | Implementado | `SECURITY_OPERATIONS.md`, `GATE_RUNBOOK.md`, `SERVERS.md`, `VPN_GATE.md`, etc. |

### A.6 Controles de personas

| Control | Aplica | Justificación | Estado | Implementación / pendiente |
|---|---|---|---|---|
| 6.1 Verificación de antecedentes | Sí | Personas con acceso a la plataforma (SGSI-03) | Planificado | Procedimiento para futuros colaboradores con acceso. |
| 6.2 Términos y condiciones de empleo | Sí | Personas con acceso a la plataforma (SGSI-03) | Planificado | Cláusula de seguridad en contratos. |
| 6.3 Concienciación y formación | Sí | Personas con acceso a la plataforma (SGSI-03) | Parcial | Diploma Platzi ISO 27001. Falta plan anual y registro. |
| 6.4 Proceso disciplinario | Sí | Personas con acceso a la plataforma (SGSI-03) | Planificado | Texto breve en el reglamento/contrato. |
| 6.5 Responsabilidades tras la salida | Sí | Personas con acceso a la plataforma (SGSI-03) | Planificado | Baja de accesos y confidencialidad tras terminar. |
| 6.6 Acuerdos de confidencialidad | Sí | Personas con acceso a la plataforma (SGSI-03) | Planificado | Plantilla de NDA. |
| 6.7 Trabajo remoto | Sí | Personas con acceso a la plataforma (SGSI-03) | Parcial | El admin solo funciona desde la laptop registrada y la red autorizada. Falta política de trabajo remoto. |
| 6.8 Reporte de eventos de seguridad | Sí | Personas con acceso a la plataforma (SGSI-03) | Parcial | `/denunciar` para abuso. Falta canal de reporte de vulnerabilidades (`/.well-known/security.txt`). |

### A.7 Controles físicos

| Control | Aplica | Justificación | Estado | Implementación / pendiente |
|---|---|---|---|---|
| 7.1 Perímetros de seguridad física | Sí | Protección de la laptop de administración y de los servicios cloud | Heredado del proveedor | Centros de datos de los proveedores. |
| 7.2 Entrada física | Sí | Protección de la laptop de administración y de los servicios cloud | Heredado del proveedor | Ídem. |
| 7.3 Seguridad de oficinas | Sí | Protección de la laptop de administración y de los servicios cloud | Parcial | Describir el lugar de trabajo (acceso a la laptop). |
| 7.4 Monitoreo de seguridad física | Sí | Protección de la laptop de administración y de los servicios cloud | Heredado del proveedor | Ídem proveedores. |
| 7.5 Amenazas físicas y ambientales | Sí | Protección de la laptop de administración y de los servicios cloud | Heredado del proveedor | Ídem proveedores. |
| 7.6 Trabajo en áreas seguras | Sí | Protección de la laptop de administración y de los servicios cloud | Heredado del proveedor | Ídem proveedores. |
| 7.7 Escritorio y pantalla limpios | Sí | Protección de la laptop de administración y de los servicios cloud | Planificado | Norma breve: bloqueo de pantalla automático, nada de claves en papel ni en capturas. |
| 7.8 Ubicación y protección de equipos | Sí | Protección de la laptop de administración y de los servicios cloud | Parcial | Laptop con Windows Hello. Documentar. |
| 7.9 Activos fuera de las instalaciones | Sí | Riesgos R-12 | Parcial | La laptop sale; exigir cifrado de disco (BitLocker) documentado. |
| 7.10 Medios de almacenamiento | Sí | Protección de la laptop de administración y de los servicios cloud | Planificado | Norma para USB/discos externos (hubo uso de un disco externo con el agente). |
| 7.11 Servicios de suministro | Sí | Protección de la laptop de administración y de los servicios cloud | Heredado del proveedor | Proveedores. |
| 7.12 Seguridad del cableado | Sí | Protección de la laptop de administración y de los servicios cloud | Heredado del proveedor | Proveedores. |
| 7.13 Mantenimiento de equipos | Sí | Protección de la laptop de administración y de los servicios cloud | Parcial | Actualizaciones de Windows de la laptop: documentar. |
| 7.14 Eliminación o reutilización de equipos | Sí | Protección de la laptop de administración y de los servicios cloud | Planificado | Borrado seguro antes de vender/reciclar equipos. |

### A.8 Controles tecnológicos

| Control | Aplica | Justificación | Estado | Implementación / pendiente |
|---|---|---|---|---|
| 8.1 Dispositivos de usuario final | Sí | Riesgos R-12 | Parcial | Laptop del admin con Windows Hello. Falta política (cifrado, antivirus, actualizaciones). |
| 8.2 Derechos de acceso privilegiado | Sí | Riesgos R-02 | Implementado | `admin-device.php`: credencial ES256 de hardware + red 38.196.115.0/24 + sesión de 10 min, Secure/HttpOnly/Strict. |
| 8.3 Restricción de acceso a la información | Sí | Riesgos R-02, R-11 | Implementado | `adminRequire()`, RLS (`supabase/schema.sql`), comprobación de dueño en cada API (p. ej. servidores, archivos). |
| 8.4 Acceso al código fuente | Sí | Riesgos R-06 | Parcial | GitHub. Confirmar 2FA en GitHub y protección de la rama `main`. |
| 8.5 Autenticación segura | Sí | Riesgos R-03 | Parcial | Admin: fuerte. Cuentas de usuario: **sin 2FA**. |
| 8.6 Gestión de capacidad | Sí | Riesgos R-09 | Parcial | Cuotas de almacenamiento y tráfico, límites de tasa, `docs/SCALING.md`. Falta revisión periódica. |
| 8.7 Protección contra malware | Sí | Riesgos R-08 | Parcial | Validación de nombre/ruta/MIME y ejecución aislada. Falta análisis antivirus de archivos subidos. |
| 8.8 Vulnerabilidades técnicas | Sí | Riesgos R-04, R-17 | Parcial | `vulnerability-auditor.php`, pruebas de seguridad. Falta escaneo de dependencias automático y plazo de parcheo. |
| 8.9 Gestión de la configuración | Sí | Protección de la plataforma y sus datos (SW-01…SW-05) | Parcial | Variables documentadas; el entrypoint rechaza claves débiles. **Documentación desactualizada:** `docs/ADMIN-DEVICE.md` y `render.yaml` aún hablan de Render. |
| 8.10 Eliminación de información | Sí | Riesgos R-10 | Parcial | DPA cl. 13. Falta verificar y documentar el borrado real (cuentas, archivos, servidores). |
| 8.11 Enmascaramiento de datos | Sí | Riesgos R-11 | Implementado | Tokenización (`tokenization-lib.php`, `docs/TOKENIZATION.md`). |
| 8.12 Prevención de fuga de datos | Sí | Riesgos R-01 | Parcial | `scripts/check_secrets.js` en CI. Activar *secret scanning* y *push protection* de GitHub. |
| 8.13 Respaldo de información | Sí | Riesgos R-05 | Parcial | Procedimiento escrito. Falta respaldo automático verificable y **prueba de restauración registrada**. |
| 8.14 Redundancia | Sí | Riesgos R-07 | Parcial | Respaldo en archivo si cae la BD compartida. Falta evaluar región única en Railway. |
| 8.15 Registro de eventos (logs) | Sí | Riesgos R-02, R-11 | Parcial | `error_log` en acciones sensibles. Falta **registro de auditoría del admin** inalterable y su retención. |
| 8.16 Actividades de monitoreo | Sí | Riesgos R-08, R-09 | Parcial | Uptime cada 3 h (`.github/workflows/uptime.yml`, dentro de los minutos gratis de Actions; monitor externo gratuito recomendado para intervalos cortos), métricas de la puerta. Falta alertar ante eventos de seguridad. |
| 8.17 Sincronización de relojes | Sí | Riesgos R-02 | Implementado | Relojes de los proveedores (NTP) + `atomic-time.php`. |
| 8.18 Programas utilitarios privilegiados | Sí | Riesgos R-18 | Implementado | `execution-security.php`: gramática cerrada, Bubblewrap, sin red, límites de CPU/memoria. |
| 8.19 Instalación de software en producción | Sí | Riesgos R-06, R-18 | Implementado | Solo vía imagen Docker desde `main`; «no se instala código remoto desde una petición web». |
| 8.20 Seguridad de redes | Sí | Riesgos R-09, R-17 | Implementado | Cloudflare delante, Caddy con frontera de confianza de IP, puerta de VPN, guardia contra orígenes hermanos. |
| 8.21 Seguridad de servicios de red | Sí | Riesgos R-17 | Implementado | TLS, HSTS preload, CSP con nonce, CORS exacto. |
| 8.22 Segregación de redes | Sí | Riesgos R-08 | Parcial | Base de datos por red privada de Railway; servidores de usuarios aislados por subdominio. Documentar. |
| 8.23 Filtrado web | No | No hay red corporativa ni empleados navegando. | — | Excluido; se revisa cada año. |
| 8.24 Uso de criptografía | Sí | Riesgos R-01 | Implementado | AES-256-GCM, ML-DSA, rotación documentada (`SECURITY_OPERATIONS.md` §3). Falta política de criptografía corta. |
| 8.25 Ciclo de vida de desarrollo seguro | Sí | Riesgos R-06, R-14 | Implementado | CI, plantilla de PR, pruebas por cambio, `CLAUDE.md`. |
| 8.26 Requisitos de seguridad de aplicaciones | Sí | Riesgos R-17 | Parcial | Se aplican caso a caso. Falta lista estándar de requisitos para nuevas herramientas. |
| 8.27 Arquitectura y principios seguros | Sí | Riesgos R-17, R-18 | Implementado | `SECURITY.md`: el backend aplica los controles, aislamiento, sin ejecución en equipos de usuarios. |
| 8.28 Codificación segura | Sí | Riesgos R-17 | Implementado | Guardas SSRF, validación de rutas, escape de salida; `tests/security/` (48 pruebas). |
| 8.29 Pruebas de seguridad | Sí | Riesgos R-17 | Implementado | `security-hardening.yml` + pruebas e2e en navegador. |
| 8.30 Desarrollo externalizado | Sí | Riesgos R-14 | Parcial | Parte del código lo escriben agentes de IA. Falta política: revisión humana, sin secretos en el chat, pruebas obligatorias. |
| 8.31 Separación de entornos | Sí | Riesgos R-06 | Parcial | Pruebas locales con `APP_ENV=test` y datos falsos. No hay entorno de *staging*: `main` va directo a producción. |
| 8.32 Gestión de cambios | Sí | Riesgos R-06 | Parcial | Git con merges `--no-ff`. Falta exigir CI verde antes de desplegar y registro de cambios importantes. |
| 8.33 Información de pruebas | Sí | Riesgos R-11 | Implementado | Pruebas con datos sintéticos (`@example.com`, claves de prueba). |
| 8.34 Protección durante auditorías | Sí | Protección de la plataforma y sus datos (SW-01…SW-05) | Parcial | Definir antes de la auditoría qué acceso tendrá el auditor (solo lectura, sin datos de usuarios). |

## Aprobación

| Versión | Fecha | Cambios | Aprobado por |
|---|---|---|---|
| 1.0 | | Primera versión, generada del análisis de brechas 1.0 | |
