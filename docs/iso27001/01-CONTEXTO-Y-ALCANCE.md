# SGSI-01 · Contexto, partes interesadas y alcance

## 1. La organización (4.1)

**DIKTATCART** opera la marca **Hashcod** (marca registrada ante ONAPI) y su plataforma **Hashcod Codespace**
(https://hashcodcodespace.dev): un espacio de trabajo en la nube con editor, terminal aislada, diagramas,
almacenamiento de archivos, tokenización de datos, constancias PSOT y publicación de servidores propios de los
usuarios mediante túneles de Cloudflare. Se ofrece en plan Gratis y Pro.

- Domicilio y registro: República Dominicana · RNC **[completar]** · Registro Mercantil **[completar]**.
- Tamaño: equipo muy pequeño. Hoy una sola persona (el fundador) dirige, desarrolla y opera, con apoyo de
  agentes de IA para escribir código y documentación.

### Cuestiones internas

| Cuestión | Efecto en la seguridad |
|---|---|
| Una sola persona con todos los accesos | No hay segregación de funciones real; riesgo de error o de pérdida de acceso. Se compensa con controles automáticos (SGSI-03). |
| Desarrollo con agentes de IA | Mucha velocidad de cambio; necesita revisión, pruebas automáticas y reglas sobre secretos. |
| Producción 100 % en la nube | No hay servidores propios; la seguridad física y parte de la disponibilidad dependen de proveedores. |
| Despliegue continuo (`main` → Railway) | Cada cambio llega a producción en minutos; un error también. |
| Base técnica de seguridad madura | Credencial de hardware para el admin, aislamiento de ejecución, CSP, cifrado, tokenización, puerta anti-abuso. |
| Presupuesto limitado | Se priorizan controles de bajo costo y automatizables. |

### Cuestiones externas

| Cuestión | Efecto en la seguridad |
|---|---|
| Ley 172-13 (datos personales, RD) y Ley 53-07 (delitos de alta tecnología, RD) | Obligaciones de protección de datos, cooperación con autoridades y conservación de evidencias. |
| Usuarios de otros países (RGPD si hay usuarios en la UE; leyes estatales de EE. UU.) | Cláusulas del DPA, transferencias internacionales. |
| Proveedores cloud en EE. UU. (Railway, Supabase, Cloudflare, GitHub) | Dependencia y transferencia internacional de datos. |
| Amenazas: abuso de cuentas gratuitas, bots, phishing alojado en servidores de usuarios, robo de credenciales | Puerta anti-abuso, bloqueo de VPN, denuncias `/denunciar`, límites de tráfico. |
| Clientes que piden garantías de seguridad | La ISO/IEC 27001 es la referencia esperada. |
| Política de marcas de ISO | No usar el logo ni la palabra «ISO» como sello; solo describir la alineación con la norma. |

## 2. Partes interesadas y sus requisitos (4.2)

| Parte interesada | Qué espera en seguridad | Cómo se atiende |
|---|---|---|
| Usuarios (Gratis y Pro) | Que sus archivos, cuentas y servidores estén protegidos y disponibles; privacidad | Controles técnicos, política de privacidad, DPA, 2FA (plan) |
| Clientes empresariales | Confidencialidad, acuerdos de tratamiento, evidencia de seguridad | DPA, este SGSI, futura certificación |
| Visitantes de servidores publicados | No ser víctimas de contenido malicioso | Denuncias, suspensión, límites |
| Proveedores (Railway, Supabase, Cloudflare, GitHub, IPQS, Anthropic, WhatsApp/Meta) | Uso conforme a sus términos | Revisión de proveedores (Fase 2) |
| Autoridades dominicanas (DGII, ONAPI, Policía Nacional, Ministerio Público) | Cumplimiento legal y cooperación | Registro de requisitos legales (Fase 2) |
| La Dirección (fundador) | Continuidad del negocio, reputación, cumplimiento | Este SGSI |
| Futura certificadora | Evidencia de que el SGSI funciona | Registros y documentos de esta carpeta |

Requisitos que el SGSI adopta (4.2 c): proteger los datos personales según la Ley 172-13 y el DPA publicado;
cumplir los términos de los proveedores; no ejecutar nunca código en equipos de los usuarios; no usar el logotipo
ISO.

## 3. Alcance del SGSI (4.3)

> **El SGSI cubre el desarrollo, la operación y el soporte de la plataforma Hashcod Codespace
> (hashcodcodespace.dev y sus subdominios), incluida la información de sus usuarios, realizados por DIKTATCART
> desde República Dominicana.**

**Incluye:**
- El código fuente en GitHub (`w129/hashcod-codespace`) y su integración continua.
- La producción en Railway (aplicación, PostgreSQL), el DNS y los túneles de Cloudflare, Supabase
  (cuentas, almacenamiento) y los demás proveedores listados en el Anexo 5 del DPA.
- El agente local que los usuarios instalan para publicar servidores (su distribución y su seguridad), **no** los
  equipos de los usuarios.
- La laptop de administración y el lugar donde se trabaja.
- Las personas (hoy el fundador) y los agentes de IA usados para desarrollar.

**Excluye**, con justificación:
- Los equipos y redes de los usuarios: no los gestiona DIKTATCART; la plataforma nunca ejecuta nada en ellos.
- El contenido que los usuarios publican en sus servidores: lo controla cada usuario; se gestiona como riesgo
  (denuncias, suspensión), no como activo propio.
- Otros negocios o marcas de DIKTATCART fuera de Hashcod Codespace.
- Los centros de datos de los proveedores: son controles heredados; se gestionan con la revisión de proveedores.

**Interfaces y dependencias:** Railway (alojamiento), Cloudflare (DNS, protección, Turnstile, túneles), Supabase
(cuentas y almacenamiento), GitHub (código y CI), IPQS (reputación de IP), Anthropic (revisión de código por
petición del usuario), WhatsApp/Meta (soporte).

## 4. El sistema de gestión (4.4)

El SGSI sigue el ciclo planificar–hacer–verificar–actuar:

1. **Planificar:** este documento, la política (SGSI-02), los riesgos (SGSI-05), la SoA (SGSI-06) y los objetivos (SGSI-07).
2. **Hacer:** aplicar los controles y procedimientos; registrar lo que pasa (REG-01 y demás registros).
3. **Verificar:** medir los objetivos, auditoría interna anual, revisión por la Dirección anual.
4. **Actuar:** acciones correctivas y mejoras; actualizar riesgos y documentos.

## Aprobación

| Versión | Fecha | Cambios | Aprobado por (nombre y firma) |
|---|---|---|---|
| 1.0 | | Primera versión | |
