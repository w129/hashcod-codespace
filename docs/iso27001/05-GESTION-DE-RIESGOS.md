# SGSI-05 · Gestión de riesgos: metodología, análisis y plan de tratamiento

## 1. Metodología (6.1.2)

**Cuándo:** al menos una vez al año, y además ante un incidente grave, un proveedor nuevo, una herramienta nueva
que trate datos Confidenciales o Restringidos, o un cambio de alcance.

**Cómo:** para cada activo o grupo de activos de SGSI-04 se identifican amenazas y vulnerabilidades, se nombra un
dueño del riesgo y se valora con dos escalas de 1 a 5.

| Valor | Probabilidad | Impacto |
|---|---|---|
| 1 | Rara: menos de una vez en 5 años | Insignificante: sin datos afectados, sin interrupción |
| 2 | Improbable: una vez en 2–5 años | Menor: molestia interna, interrupción de minutos |
| 3 | Posible: una vez al año | Moderado: interrupción de horas o exposición de información Interna |
| 4 | Probable: varias veces al año | Grave: exposición de datos Confidenciales o caída de un día |
| 5 | Casi segura: mensual o más | Crítico: datos Restringidos o personales a gran escala, caída de días, sanción legal |

**Nivel de riesgo = Probabilidad × Impacto** (1 a 25).

| Nivel | Valor | Decisión |
|---|---|---|
| Bajo | 1–6 | **Aceptable.** Se acepta y se vigila. |
| Medio | 8–12 | **Tratar** en el plan, con fecha. Aceptarlo exige firma de la Dirección. |
| Alto | 15–25 | **Tratar de inmediato.** No se acepta sin medidas. |

**Opciones de tratamiento:** mitigar (añadir controles), evitar (dejar de hacer la actividad), transferir
(proveedor, seguro) o aceptar. El **riesgo residual** es la valoración esperada tras aplicar el plan; la Dirección
lo acepta firmando este documento (6.1.3 f).

## 2. Análisis de riesgos (8.2) — noviembre de 2026

P = probabilidad, I = impacto, N = nivel inherente (con los controles actuales). Res. = residual esperado tras el plan.

| ID | Riesgo | Activos | P | I | N | Controles actuales | Tratamiento (plan) | Res. |
|---|---|---|---|---|---|---|---|---|
| R-01 | Robo o exposición de un secreto de producción (captura, chat, commit) | S-01…S-08 | 4 | 5 | **20** | `check_secrets.js` en CI; variables en Railway; rotación documentada | Mitigar: regla «nunca en capturas/chats» (SGSI-02); activar *secret scanning* y *push protection* en GitHub; gestor de secretos con copia offline de S-01; registro de rotaciones | 2×5=10 |
| R-02 | Acción indebida o errónea del administrador sin rastro | I-01…I-10 | 3 | 4 | **12** | Credencial de hardware + red + sesión de 10 min; `error_log` parcial | Mitigar: registro de auditoría de acciones del admin (no borrable desde la web) con vista en el panel | 2×4=8 |
| R-03 | Toma de una cuenta de usuario (contraseña robada o reutilizada) | I-01, I-02 | 4 | 4 | **16** | Pepper, Turnstile, límites de tasa, bloqueo de VPN | Mitigar: 2FA (TOTP) opcional para usuarios y obligatorio para cuentas con servidores públicos o Pro; aviso de sesión nueva | 2×4=8 |
| R-04 | Vulnerabilidad en una dependencia (npm/PHP) explotada | SW-01 | 3 | 4 | **12** | `package-lock.json`, CSP, aislamiento | Mitigar: Dependabot + `npm audit` en CI; plazo: críticas en 7 días, altas en 30 | 2×4=8 |
| R-05 | Pérdida de datos sin respaldo restaurable (borrado, corrupción, error de proveedor) | I-01…I-08, SW-02, SW-03 | 2 | 5 | **10** | Respaldos de proveedores; procedimiento escrito no probado | Mitigar: respaldo automático verificable + prueba de restauración trimestral registrada; definir RPO 24 h / RTO 8 h | 1×5=5 |
| R-06 | Un cambio con error llega a producción y rompe la plataforma (ver INC-2026-002) | SW-01 | 4 | 3 | **12** | Pruebas automáticas; historial de Git | Mitigar: exigir CI verde antes del despliegue de Railway; proteger `main`; prueba que detecte archivos versionados ausentes | 2×3=6 |
| R-07 | Caída de un proveedor (Railway, Supabase, Cloudflare) | SW-01…SW-04 | 3 | 3 | 9 | Uptime cada 10 min; respaldo en archivo si cae la BD | Aceptar con vigilancia + plan de continuidad (qué se comunica y cómo se restaura) | 3×3=9 (aceptado) |
| R-08 | Servidor de un usuario usado para phishing o malware | I-07, reputación del dominio | 4 | 4 | **16** | Denuncias `/denunciar`, suspensión al instante en el borde, límites de tráfico, plan Gratis solo privado | Mitigar: alertas al admin ante denuncias nuevas; revisión diaria de denuncias abiertas | 3×3=9 |
| R-09 | Abuso de la plataforma por bots o cuentas falsas | SW-01, costos | 5 | 3 | **15** | Puerta anti-abuso, IPQS, VPN bloqueada, Turnstile, cuotas | Mitigar: alertas de picos de bloqueos; revisión mensual de la puerta (GATE_RUNBOOK) | 3×2=6 |
| R-10 | Exposición de la ubicación en vivo de un usuario | I-04 | 2 | 5 | **10** | Captura con consentimiento del navegador; acceso restringido | Mitigar: evaluación de impacto en privacidad; retención mínima y borrado automático; cifrado | 1×5=5 |
| R-11 | Exposición de datos de contacto de uploaders o de denuncias | I-03, I-08 | 2 | 4 | 8 | Solo visibles en el admin | Mitigar: incluir en el registro de auditoría del admin; retención definida | 1×4=4 |
| R-12 | Robo o pérdida de la laptop de administración | HW-01, S-07 | 2 | 4 | 8 | Windows Hello; el admin también exige la red autorizada | Mitigar: BitLocker documentado; procedimiento de revocación de la credencial | 1×4=4 |
| R-13 | Pérdida de la única persona con acceso (continuidad) | P-01, todo | 2 | 5 | **10** | Ninguno | Mitigar: sobre de continuidad con persona de confianza (SGSI-03 §2) | 1×5=5 |
| R-14 | Código inseguro o secretos filtrados a través de agentes de IA de desarrollo | SW-09, I-11 | 3 | 4 | **12** | Ramas, pruebas, `CLAUDE.md`; los agentes no reciben secretos de producción | Mitigar: política de desarrollo con IA (Fase 2); revisión de seguridad de cambios sensibles | 2×4=8 |
| R-15 | Incumplimiento de la Ley 172-13 o del DPA (p. ej. no notificar una brecha) | I-01…I-10 | 2 | 4 | 8 | Política de privacidad y DPA publicados | Mitigar: procedimiento de incidentes (REG-01) y registro de requisitos legales | 1×4=4 |
| R-16 | Afirmación pública engañosa sobre certificaciones (uso del logo ISO) | Reputación | 2 | 3 | 6 | Texto aprobado en el login; respuesta escrita de ISO | Aceptar y vigilar | 6 (aceptado) |
| R-17 | Ataque web (XSS, CSRF, SSRF, inyección) contra la plataforma | SW-01, I-01…I-10 | 3 | 4 | **12** | CSP con nonce, CSRF, CORS exacto, guardia SSRF, 48 pruebas de seguridad | Mitigar: escaneo de dependencias (R-04); prueba de penetración externa antes de la certificación | 2×4=8 |
| R-18 | Ejecución de código fuera del aislamiento | SW-01 | 1 | 5 | 5 | Gramática cerrada, Bubblewrap sin red, `isolation_required` | Aceptar | 5 (aceptado) |

**Resultado:** 4 riesgos altos (R-01 con 20; R-03, R-08 y R-09 con 15–16), 12 medios y 2 bajos. Con el plan,
ninguno queda alto.

## 3. Plan de tratamiento (6.1.3 e, 8.3)

| Prioridad | Acción | Riesgos | Controles Anexo A | Responsable | Fecha objetivo | Estado |
|---|---|---|---|---|---|---|
| 1 | Activar *secret scanning* y *push protection* en GitHub; mover los secretos a un gestor con copia offline de la clave maestra | R-01 | 5.17, 8.12, 8.24 | Dirección | 2026-11-15 | Pendiente |
| 2 | Cerrar INC-2026-001: revisar el registro de auditoría de Cloudflare | R-01 | 5.26, 5.27 | Dirección | 2026-11-09 | Pendiente |
| 3 | Registro de auditoría de acciones del admin, con vista en el panel | R-02, R-11 | 8.15, 5.3, 5.28 | Desarrollo | 2026-11-30 | Pendiente |
| 4 | Dependabot + `npm audit` en CI; plazos de parcheo | R-04, R-17 | 8.8, 5.21 | Desarrollo | 2026-11-30 | **Hecho 2026-11-02**: `.github/dependabot.yml`, `scripts/check_dependencies.cjs` en `security-hardening.yml`; ver §4 |
| 5 | CI obligatorio antes del despliegue y `main` protegida; prueba de archivos versionados | R-06 | 8.32, 8.4, 8.25 | Desarrollo | 2026-11-30 | Pendiente |
| 6 | 2FA (TOTP) para cuentas de usuario | R-03 | 8.5, 5.17 | Desarrollo | 2026-12-31 | Pendiente |
| 7 | Alertas al admin: denuncias nuevas, picos de bloqueos, intentos fallidos de admin | R-08, R-09 | 8.16, 5.25 | Desarrollo | 2026-12-31 | Pendiente |
| 8 | Respaldo automático + primera prueba de restauración registrada | R-05 | 8.13, 5.30 | Dirección | 2026-12-31 | Pendiente |
| 9 | Evaluación de impacto de la ubicación en vivo; retención y borrado automático | R-10 | 5.34, 8.10 | Dirección + Desarrollo | 2026-12-31 | Pendiente |
| 10 | BitLocker y bloqueo automático en la laptop; procedimiento de pérdida | R-12 | 8.1, 7.9 | Dirección | 2026-11-15 | Pendiente |
| 11 | Sobre de continuidad con persona de confianza | R-13 | 5.29, 5.30 | Dirección | 2026-12-15 | Pendiente |
| 12 | Política de desarrollo con agentes de IA | R-14 | 8.30, 8.25 | Dirección | 2026-12-15 | Pendiente |
| 13 | Prueba de penetración externa (puede ser de bajo costo o programa de recompensas) | R-17 | 8.29, 5.35 | Dirección | 2027-02-28 | Pendiente |

El estado de cada acción se actualiza en esta tabla; cada acción cerrada debe dejar evidencia (commit, captura o
registro).

## 4. Revisión de dependencias del 2026-11-02 (R-04)

Corregido: MapLibre GL 5.24 → 6.16 (XSS crítico, mapa de ubicación), KaTeX anidado → 0.19.1, `postcss-selector-parser`
→ 6.1.5, TipTap 2 → 3.32 (editor de documentos, atributos `__proto__`), Vite 5 → 8 en los tres editores, zod → 4.6.7
(agente MCP), `js-yaml` → 4.3.2, `phin` → 3.7.1, pypdf 6.17 → 6.21.4 (constancias), cryptography → 50.0.2,
requests → 2.34.2, certifi → 2026.10.23, soupsieve → 2.9.0, bandit → 1.9.4, semgrep → 1.183.0, setuptools → 84.2.1.
Resultado: **0 vulnerabilidades conocidas en las dependencias npm que llegan a producción**; la CI falla si aparece
una de severidad moderada o mayor.

Residual aceptado (no llega a producción o no tiene corrección publicada):

| Dónde | Qué | Por qué se acepta | Revisar |
|---|---|---|---|
| `third_party/drawdb` (dev) | 12 moderadas en ESLint 8 (`minimatch` < 11) | Solo el linter; no forma parte de la compilación publicada. No hay versión 3.x corregida. | Al actualizar drawDB |
| `sandbox-runner` | `mcp` 1.29.0 y `opentelemetry-api` 1.37 fijados por semgrep 1.183.0 (última versión) | El worker corre sin red, sin privilegios y sin servidor MCP; semgrep se usa solo como analizador. | Cuando semgrep publique una versión con dependencias corregidas (Dependabot lo avisará) |

## 5. Aceptación del riesgo residual

La Dirección acepta los riesgos R-07, R-16 y R-18 en su nivel actual y el riesgo residual del resto una vez
aplicado el plan, y se compromete a revisarlo en la próxima revisión por la Dirección.

| Nombre | Cargo | Fecha | Firma |
|---|---|---|---|
| Emil Enmanuel Pieter Mora | Dueño de los riesgos / Dirección | | |

## Aprobación

| Versión | Fecha | Cambios | Aprobado por |
|---|---|---|---|
| 1.0 | | Primera versión | |
