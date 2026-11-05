# ISO/IEC 27001:2022 — Análisis de brechas de Hashcod Codespace

| | |
|---|---|
| Organización | DIKTATCART (marca Hashcod) |
| Alcance propuesto | Desarrollo, operación y soporte de la plataforma Hashcod Codespace (hashcodcodespace.dev): código en GitHub, producción en Railway, Cloudflare (DNS, túneles), Supabase/PostgreSQL y la laptop de administración |
| Responsable del SGSI | Emil Enmanuel Pieter Mora (formación: curso «Certificación ISO 27001 para Empresas», Platzi, 12-05-2025) |
| Fecha del análisis | 2026-11-02 |
| Versión | 1.0 — primer borrador |
| Método | Revisión del repositorio (código, CI, documentación) contra las cláusulas 4–10 y los 93 controles del Anexo A |

> Este documento es una **evaluación interna previa**. No es una auditoría de certificación ni equivale a un
> certificado. Solo un organismo certificador acreditado puede certificar el SGSI.

## 1. Resumen

**La parte técnica está muy avanzada; lo que falta es el sistema de gestión (documentos, registros y rutinas).**
Es lo normal en una empresa que construyó primero y documenta después, y es la parte más barata de cerrar.

| Bloque | Cumple | Parcial | Falta | No aplica / heredado |
|---|---|---|---|---|
| Cláusulas 4–10 (el SGSI en sí, 23 requisitos) | 0 | 7 | 16 | — |
| Anexo A · 5 Organizacionales (37) | 4 | 22 | 10 | 1 |
| Anexo A · 6 Personas (8) | 0 | 3 | 5 | 0 |
| Anexo A · 7 Físicos (14) | 0 | 4 | 3 | 7 |
| Anexo A · 8 Tecnológicos (34) | 14 | 19 | 0 | 1 |
| **Anexo A total (93)** | **18** | **48** | **18** | **9** |

Leyenda: ✅ cumple con evidencia · 🟡 parcial (existe, pero falta documento, registro o completar) ·
❌ falta · ➖ no aplica (con justificación) · ☁️ heredado de un proveedor (hay que guardar su evidencia).

**Puntos fuertes que un auditor va a valorar:** acceso de administración con credencial de hardware (Windows Hello,
ES256) + red autorizada + sesiones de 10 minutos; ejecución de comandos aislada (Bubblewrap, gramática cerrada);
CSP con nonce, HSTS, CORS estricto; cifrado AES-256-GCM de la bóveda; tokenización de datos; puerta anti-abuso con
inteligencia de amenazas y bloqueo de VPN; escaneo de secretos y 48 pruebas de seguridad en CI; política de privacidad
y DPA publicados; procedimientos de operación escritos.

**Lo que hoy impediría certificar:** no hay alcance, política, análisis de riesgos ni Declaración de Aplicabilidad
aprobados; no hay auditoría interna ni revisión por la dirección; faltan registros (incidentes, accesos, proveedores,
respaldos probados).

## 2. Cláusulas 4–10 (obligatorias, no se pueden excluir)

| Cláusula | Estado | Qué hay / qué falta |
|---|---|---|
| 4.1 Contexto de la organización | ❌ | Documento con cuestiones internas/externas (mercado, leyes de RD, dependencia de proveedores cloud). |
| 4.2 Partes interesadas | ❌ | Lista: usuarios, clientes Pro, proveedores, DGII/autoridades, socios. Y qué espera cada uno. |
| 4.3 Alcance del SGSI | ❌ | Redactar y aprobar (propuesta arriba). Incluir límites e interfaces con Railway/Cloudflare/Supabase. |
| 4.4 Sistema de gestión | ❌ | Se cumple al tener el resto de cláusulas funcionando. |
| 5.1 Liderazgo y compromiso | ❌ | Acta/firma de la dirección asumiendo el SGSI y sus recursos. |
| 5.2 Política de seguridad | ❌ | `SECURITY.md` es técnico; falta la política corta aprobada por la dirección y comunicada. |
| 5.3 Roles y responsabilidades | 🟡 | `docs/GATE_RUNBOOK.md` define propietario/operador/desarrollo. Falta documento general de roles del SGSI. |
| 6.1 Riesgos y oportunidades | ❌ | **Metodología + análisis de riesgos + plan de tratamiento + Declaración de Aplicabilidad (SoA).** Lo más importante. |
| 6.2 Objetivos de seguridad | ❌ | 3–5 objetivos medibles (p. ej. 100 % de admin con credencial de hardware; restauración probada cada trimestre). |
| 6.3 Planificación de cambios | ❌ | Cómo se cambia el SGSI de forma controlada. |
| 7.1 Recursos | 🟡 | Herramientas existen; falta declarar presupuesto/tiempo dedicado. |
| 7.2 Competencia | 🟡 | Diploma de Platzi = evidencia de formación. Falta registro de competencias. |
| 7.3 Concienciación | 🟡 | Falta registro de que quien trabaja en la plataforma conoce la política. |
| 7.4 Comunicación | ❌ | Qué se comunica, a quién, cuándo (usuarios, proveedores, autoridades). |
| 7.5 Información documentada | 🟡 | Git da control de versiones e historial (bueno). Falta índice de documentos del SGSI y quién los aprueba. |
| 8.1 Planificación y control operacional | 🟡 | Runbooks existen; falta enlazarlos al plan de tratamiento de riesgos. |
| 8.2 Evaluación de riesgos (periódica) | ❌ | Repetir el análisis al menos una vez al año y ante cambios grandes. |
| 8.3 Tratamiento de riesgos | ❌ | Ejecutar y registrar el plan. |
| 9.1 Seguimiento y medición | 🟡 | Métricas de la puerta anti-abuso y uptime cada 10 min existen; faltan indicadores ligados a los objetivos. |
| 9.2 Auditoría interna | ❌ | Programa anual + 1 auditoría antes de la certificación. **No debe auditar su propio trabajo quien lo implementó.** |
| 9.3 Revisión por la dirección | ❌ | Una reunión documentada al año como mínimo (entradas y salidas definidas por la norma). |
| 10.1 Mejora continua | ❌ | Se evidencia con el ciclo funcionando. |
| 10.2 No conformidades y acciones correctivas | ❌ | Registro de no conformidades con causa raíz y acción. |

## 3. Anexo A — los 93 controles

### A.5 Controles organizacionales

| Control | Estado | Evidencia en la plataforma / qué falta |
|---|---|---|
| 5.1 Políticas de seguridad | 🟡 | `SECURITY.md`, `docs/SECURITY_OPERATIONS.md`. Falta política aprobada + políticas temáticas. |
| 5.2 Roles y responsabilidades | 🟡 | `docs/GATE_RUNBOOK.md`. Falta documento general. |
| 5.3 Segregación de funciones | 🟡 | Una sola persona (lo reconoce el runbook). Documentar **controles compensatorios**: CI obligatorio, registro de acciones del admin, revisión periódica. |
| 5.4 Responsabilidades de la dirección | ❌ | Compromiso firmado de la dirección. |
| 5.5 Contacto con autoridades | ❌ | Lista: CSIRT-RD, Policía (delitos de alta tecnología), DGII, protección de datos. |
| 5.6 Contacto con grupos de interés | ❌ | Suscribirse a avisos (OWASP, avisos de PHP/Node, Cloudflare/Railway/Supabase status). |
| 5.7 Inteligencia de amenazas | ✅ | `threat-intel.php`, IPQS, puerta anti-abuso (`docs/ABUSE_GATE.md`, `COBIT_GATE.md`). |
| 5.8 Seguridad en la gestión de proyectos | 🟡 | `CLAUDE.md` y pruebas por cambio. Falta checklist de seguridad por proyecto. |
| 5.9 Inventario de activos | ❌ | Inventario: dominios, servicios, bases de datos, claves (sin valores), laptop, repositorios, cuentas de proveedor. |
| 5.10 Uso aceptable | 🟡 | Aceptación de políticas por usuarios (`policy-consent-lib.php`). Falta norma interna de uso aceptable. |
| 5.11 Devolución de activos | ➖ | Sin empleados hoy. Revisar al contratar. |
| 5.12 Clasificación de la información | ❌ | Esquema simple: Pública / Interna / Confidencial / Restringida (claves, datos de ubicación, contactos de uploaders). |
| 5.13 Etiquetado | ❌ | Cómo se marca cada nivel (en documentos y en el código/BD). |
| 5.14 Transferencia de información | ✅ | TLS + HSTS preload, códigos de paquete en Hashcod Send, enlaces privados firmados con HMAC en servidores. |
| 5.15 Control de acceso | 🟡 | Técnico sólido (`adminRequire`, RLS en Supabase, comprobación de dueño). Falta política de control de acceso escrita. |
| 5.16 Gestión de identidades | 🟡 | Cuentas Supabase; suspensión/eliminación desde admin. Falta procedimiento de altas/bajas. |
| 5.17 Información de autenticación | 🟡 | Pepper, credencial de hardware del admin. Falta política de contraseñas y **2FA para cuentas de usuario**. |
| 5.18 Derechos de acceso | 🟡 | Falta **revisión periódica** registrada (quién tiene acceso a Railway, Cloudflare, Supabase, GitHub). |
| 5.19 Seguridad con proveedores | 🟡 | DPA Anexo 5 lista proveedores. Falta evaluación de cada uno (sus certificaciones). |
| 5.20 Acuerdos con proveedores | 🟡 | Guardar los términos/DPA aceptados de Railway, Cloudflare, Supabase, GitHub, IPQS. |
| 5.21 Cadena de suministro TIC | 🟡 | `package-lock.json`. Falta escaneo automático de dependencias (Dependabot / `npm audit`). |
| 5.22 Seguimiento de proveedores | ❌ | Revisión anual de proveedores + vigilancia de sus incidentes. |
| 5.23 Seguridad en servicios cloud | 🟡 | Configuración documentada (`SECURITY.md`). Falta política de uso de cloud y plan de salida. |
| 5.24 Plan de gestión de incidentes | 🟡 | DPA cl. 7, `SECURITY_OPERATIONS.md` §4. Falta plan de respuesta a incidentes. |
| 5.25 Evaluación de eventos | 🟡 | Puerta anti-abuso clasifica eventos; denuncias en `/denunciar`. Falta criterio escrito evento → incidente. |
| 5.26 Respuesta a incidentes | 🟡 | Procedimientos sueltos (revocar credenciales, suspender servidores). Falta procedimiento único. |
| 5.27 Aprendizaje de incidentes | ❌ | **Registro de incidentes.** Primer caso a registrar: token de Cloudflare visible en una captura (rotado). |
| 5.28 Recopilación de evidencias | 🟡 | `legal-evidence/`, recibos de `atomic-time.php`, constancias. Falta procedimiento de cadena de custodia. |
| 5.29 Seguridad durante interrupciones | ❌ | Qué controles se mantienen si cae Railway/Supabase/Cloudflare. |
| 5.30 Continuidad TIC | 🟡 | Restauración documentada (`SECURITY_OPERATIONS.md` §2). **Nunca probada con registro.** Definir RTO/RPO. |
| 5.31 Requisitos legales y contractuales | 🟡 | Privacidad y DPA. Falta registro de leyes aplicables (RD: Ley 172-13 de datos, Ley 53-07 de delitos de alta tecnología; RGPD si hay usuarios en la UE). |
| 5.32 Propiedad intelectual | ✅ | `LICENSE.md`, `THIRD_PARTY_NOTICES.md`, registro de marca ONAPI. |
| 5.33 Protección de registros | 🟡 | Git e historial. Falta definir retención de logs y registros del SGSI. |
| 5.34 Privacidad y datos personales | 🟡 | `privacy.php`, `data-processing-addendum.php`. Falta **evaluación de impacto** de la herramienta de ubicación en vivo y de los datos de contacto de uploaders. |
| 5.35 Revisión independiente | ❌ | La auditoría interna (por alguien que no implementó) o una revisión externa. |
| 5.36 Cumplimiento de políticas | 🟡 | CI de seguridad bloquea regresiones. Falta revisión periódica registrada. |
| 5.37 Procedimientos operativos documentados | ✅ | `SECURITY_OPERATIONS.md`, `GATE_RUNBOOK.md`, `SERVERS.md`, `VPN_GATE.md`, etc. |

### A.6 Controles de personas

Hoy la plataforma la opera una sola persona con apoyo de agentes de IA. Estos controles aplican igual (y aplicarán a
cualquier colaborador o contratista).

| Control | Estado | Evidencia / qué falta |
|---|---|---|
| 6.1 Verificación de antecedentes | ❌ | Procedimiento para futuros colaboradores con acceso. |
| 6.2 Términos y condiciones de empleo | ❌ | Cláusula de seguridad en contratos. |
| 6.3 Concienciación y formación | 🟡 | Diploma Platzi ISO 27001. Falta plan anual y registro. |
| 6.4 Proceso disciplinario | ❌ | Texto breve en el reglamento/contrato. |
| 6.5 Responsabilidades tras la salida | ❌ | Baja de accesos y confidencialidad tras terminar. |
| 6.6 Acuerdos de confidencialidad | ❌ | Plantilla de NDA. |
| 6.7 Trabajo remoto | 🟡 | El admin solo funciona desde la laptop registrada y la red autorizada. Falta política de trabajo remoto. |
| 6.8 Reporte de eventos de seguridad | 🟡 | `/denunciar` para abuso. Falta canal de reporte de vulnerabilidades (`/.well-known/security.txt`). |

### A.7 Controles físicos

Producción no tiene servidores propios: los centros de datos son de Railway, Cloudflare y Supabase (☁️ heredado:
guardar sus informes SOC 2 / ISO 27001 como evidencia). Lo propio es la laptop de administración y el lugar de trabajo.

| Control | Estado | Evidencia / qué falta |
|---|---|---|
| 7.1 Perímetros de seguridad física | ☁️ | Centros de datos de los proveedores. |
| 7.2 Entrada física | ☁️ | Ídem. |
| 7.3 Seguridad de oficinas | 🟡 | Describir el lugar de trabajo (acceso a la laptop). |
| 7.4 Monitoreo de seguridad física | ☁️ | Ídem proveedores. |
| 7.5 Amenazas físicas y ambientales | ☁️ | Ídem proveedores. |
| 7.6 Trabajo en áreas seguras | ☁️ | Ídem proveedores. |
| 7.7 Escritorio y pantalla limpios | ❌ | Norma breve: bloqueo de pantalla automático, nada de claves en papel ni en capturas. |
| 7.8 Ubicación y protección de equipos | 🟡 | Laptop con Windows Hello. Documentar. |
| 7.9 Activos fuera de las instalaciones | 🟡 | La laptop sale; exigir cifrado de disco (BitLocker) documentado. |
| 7.10 Medios de almacenamiento | ❌ | Norma para USB/discos externos (hubo uso de un disco externo con el agente). |
| 7.11 Servicios de suministro | ☁️ | Proveedores. |
| 7.12 Seguridad del cableado | ☁️ | Proveedores. |
| 7.13 Mantenimiento de equipos | 🟡 | Actualizaciones de Windows de la laptop: documentar. |
| 7.14 Eliminación o reutilización de equipos | ❌ | Borrado seguro antes de vender/reciclar equipos. |

### A.8 Controles tecnológicos

| Control | Estado | Evidencia / qué falta |
|---|---|---|
| 8.1 Dispositivos de usuario final | 🟡 | Laptop del admin con Windows Hello. Falta política (cifrado, antivirus, actualizaciones). |
| 8.2 Derechos de acceso privilegiado | ✅ | `admin-device.php`: credencial ES256 de hardware + red 38.196.115.0/24 + sesión de 10 min, Secure/HttpOnly/Strict. |
| 8.3 Restricción de acceso a la información | ✅ | `adminRequire()`, RLS (`supabase/schema.sql`), comprobación de dueño en cada API (p. ej. servidores, archivos). |
| 8.4 Acceso al código fuente | 🟡 | GitHub. Confirmar 2FA en GitHub y protección de la rama `main`. |
| 8.5 Autenticación segura | 🟡 | Admin: fuerte. Cuentas de usuario: **sin 2FA**. |
| 8.6 Gestión de capacidad | 🟡 | Cuotas de almacenamiento y tráfico, límites de tasa, `docs/SCALING.md`. Falta revisión periódica. |
| 8.7 Protección contra malware | 🟡 | Validación de nombre/ruta/MIME y ejecución aislada. Falta análisis antivirus de archivos subidos. |
| 8.8 Vulnerabilidades técnicas | 🟡 | `vulnerability-auditor.php`, pruebas de seguridad. Falta escaneo de dependencias automático y plazo de parcheo. |
| 8.9 Gestión de la configuración | 🟡 | Variables documentadas; el entrypoint rechaza claves débiles. **Documentación desactualizada:** `docs/ADMIN-DEVICE.md` y `render.yaml` aún hablan de Render. |
| 8.10 Eliminación de información | 🟡 | DPA cl. 13. Falta verificar y documentar el borrado real (cuentas, archivos, servidores). |
| 8.11 Enmascaramiento de datos | ✅ | Tokenización (`tokenization-lib.php`, `docs/TOKENIZATION.md`). |
| 8.12 Prevención de fuga de datos | 🟡 | `scripts/check_secrets.js` en CI. Activar *secret scanning* y *push protection* de GitHub. |
| 8.13 Respaldo de información | 🟡 | Procedimiento escrito. Falta respaldo automático verificable y **prueba de restauración registrada**. |
| 8.14 Redundancia | 🟡 | Respaldo en archivo si cae la BD compartida. Falta evaluar región única en Railway. |
| 8.15 Registro de eventos (logs) | 🟡 | `error_log` en acciones sensibles. Falta **registro de auditoría del admin** inalterable y su retención. |
| 8.16 Actividades de monitoreo | 🟡 | Uptime cada 3 h (`.github/workflows/uptime.yml`, dentro de los minutos gratis de Actions; monitor externo gratuito recomendado para intervalos cortos), métricas de la puerta. Falta alertar ante eventos de seguridad. |
| 8.17 Sincronización de relojes | ✅ | Relojes de los proveedores (NTP) + `atomic-time.php`. |
| 8.18 Programas utilitarios privilegiados | ✅ | `execution-security.php`: gramática cerrada, Bubblewrap, sin red, límites de CPU/memoria. |
| 8.19 Instalación de software en producción | ✅ | Solo vía imagen Docker desde `main`; «no se instala código remoto desde una petición web». |
| 8.20 Seguridad de redes | ✅ | Cloudflare delante, Caddy con frontera de confianza de IP, puerta de VPN, guardia contra orígenes hermanos. |
| 8.21 Seguridad de servicios de red | ✅ | TLS, HSTS preload, CSP con nonce, CORS exacto. |
| 8.22 Segregación de redes | 🟡 | Base de datos por red privada de Railway; servidores de usuarios aislados por subdominio. Documentar. |
| 8.23 Filtrado web | ➖ | No hay red corporativa ni empleados navegando. Justificar exclusión. |
| 8.24 Uso de criptografía | ✅ | AES-256-GCM, ML-DSA, rotación documentada (`SECURITY_OPERATIONS.md` §3). Falta política de criptografía corta. |
| 8.25 Ciclo de vida de desarrollo seguro | ✅ | CI, plantilla de PR, pruebas por cambio, `CLAUDE.md`. |
| 8.26 Requisitos de seguridad de aplicaciones | 🟡 | Se aplican caso a caso. Falta lista estándar de requisitos para nuevas herramientas. |
| 8.27 Arquitectura y principios seguros | ✅ | `SECURITY.md`: el backend aplica los controles, aislamiento, sin ejecución en equipos de usuarios. |
| 8.28 Codificación segura | ✅ | Guardas SSRF, validación de rutas, escape de salida; `tests/security/` (48 pruebas). |
| 8.29 Pruebas de seguridad | ✅ | `security-hardening.yml` + pruebas e2e en navegador. |
| 8.30 Desarrollo externalizado | 🟡 | Parte del código lo escriben agentes de IA. Falta política: revisión humana, sin secretos en el chat, pruebas obligatorias. |
| 8.31 Separación de entornos | 🟡 | Pruebas locales con `APP_ENV=test` y datos falsos. No hay entorno de *staging*: `main` va directo a producción. |
| 8.32 Gestión de cambios | 🟡 | Git con merges `--no-ff`. Falta exigir CI verde antes de desplegar y registro de cambios importantes. |
| 8.33 Información de pruebas | ✅ | Pruebas con datos sintéticos (`@example.com`, claves de prueba). |
| 8.34 Protección durante auditorías | 🟡 | Definir antes de la auditoría qué acceso tendrá el auditor (solo lectura, sin datos de usuarios). |

## 4. Plan para cerrar las brechas

### Fase 1 — Base del SGSI (documentos) · 3–4 semanas
Yo preparo los borradores; tú los revisas, ajustas y apruebas (firma y fecha).

1. Alcance del SGSI (4.3) y contexto/partes interesadas (4.1, 4.2).
2. Política de seguridad de la información (5.2) + compromiso de la dirección (5.1).
3. Roles y responsabilidades (5.3) con controles compensatorios por ser una sola persona.
4. Inventario de activos (A.5.9) y esquema de clasificación (A.5.12–5.13).
5. **Metodología de riesgos + análisis de riesgos + plan de tratamiento (6.1)**.
6. **Declaración de Aplicabilidad (SoA)**, partiendo de la tabla del punto 3.
7. Objetivos de seguridad medibles (6.2).

### Fase 2 — Políticas y procedimientos · 2–3 semanas
Control de acceso y contraseñas; uso aceptable; proveedores y cloud; gestión de incidentes (con registro);
continuidad y respaldos (RTO/RPO); desarrollo seguro y uso de agentes de IA; criptografía; trabajo remoto y
dispositivos; privacidad (evaluación de impacto de la ubicación en vivo); retención de registros.

### Fase 3 — Arreglos técnicos en la plataforma · en paralelo
Ordenados por impacto en la auditoría:

| # | Arreglo | Controles |
|---|---|---|
| 1 | Registro de auditoría de las acciones del admin (quién, qué, cuándo, desde dónde), sin poder borrarse desde la web, con vista en el panel | 8.15, 5.28, 5.3 |
| 2 | Escaneo automático de dependencias (Dependabot + `npm audit` en CI) | 8.8, 5.21 |
| 3 | Respaldo automático verificable de la base de datos + prueba de restauración con registro | 8.13, 5.30 |
| 4 | 2FA (TOTP) para cuentas de usuario | 8.5, 5.17 |
| 5 | `/.well-known/security.txt` con canal de reporte de vulnerabilidades | 6.8, 5.5 |
| 6 | Actualizar `docs/ADMIN-DEVICE.md` y retirar `render.yaml` (producción ya está en Railway) | 8.9 |
| 7 | Exigir CI verde antes del despliegue en Railway y proteger `main` en GitHub | 8.32, 8.4 |
| 8 | Alertas de seguridad (picos de bloqueos, intentos fallidos de admin) | 8.16 |

### Fase 4 — Operar y guardar evidencia · 2–3 meses
Revisión de accesos, registro de incidentes, prueba de restauración, revisión de proveedores, formación registrada.

### Fase 5 — Auditoría interna y revisión por la dirección · 2 semanas
La auditoría interna debe hacerla alguien que **no** implementó el SGSI (un colega con formación ISO 27001 o un
auditor externo contratado por pocas horas). Yo puedo preparar el programa, las listas de verificación y una
**auditoría de práctica** previa.

### Fase 6 — Certificación
Pedir 3 cotizaciones a certificadoras **acreditadas** por un organismo firmante del acuerdo multilateral del IAF.
En República Dominicana el organismo nacional es el **ODAC** (Organismo Dominicano de Acreditación); también son
válidas certificadoras acreditadas por organismos firmantes del IAF de otros países (ANAB, UKAS, ENAC…). Verificar
la acreditación para ISO/IEC 27001 y que el certificado aparezca en **IAF CertSearch**. Pedir auditoría remota o
mixta. Etapa 1 (documentos) → Etapa 2 (implementación) → certificado por 3 años con seguimientos anuales.

## 5. Próximo paso

Empezar la Fase 1 (documentos base) y, en paralelo, los arreglos técnicos 1 y 2 de la Fase 3.
