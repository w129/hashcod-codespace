# SGSI-03 · Roles, responsabilidades y controles compensatorios

## 1. Roles

| Rol | Quién | Responsabilidades |
|---|---|---|
| **Dirección** | Emil Enmanuel Pieter Mora | Aprueba la política, el alcance, los riesgos aceptados y la SoA; asigna recursos; hace la revisión por la Dirección. |
| **Responsable del SGSI** | Emil Enmanuel Pieter Mora | Mantiene los documentos y registros, coordina el análisis de riesgos, mide los objetivos, prepara las auditorías. |
| **Administrador de la plataforma** | Emil Enmanuel Pieter Mora (laptop registrada) | Usa el panel de administración, gestiona cuentas, servidores, denuncias y variables de producción. |
| **Desarrollo** | Emil + agentes de IA bajo su supervisión | Escribe y prueba el código; no publica secretos; sigue `CLAUDE.md` y SECURITY.md. |
| **Respuesta a incidentes** | Emil Enmanuel Pieter Mora | Contiene, investiga, comunica y registra incidentes (REG-01). |
| **Auditor interno** | **Persona externa por designar** | Audita el SGSI una vez al año. No puede auditar su propio trabajo, por eso no puede ser el fundador. |
| **Usuarios** | Titulares de cuentas | Proteger sus credenciales; reportar abusos en `/denunciar`. |
| **Proveedores** | Railway, Supabase, Cloudflare, GitHub, etc. | Cumplir sus compromisos de seguridad (controles heredados). |

## 2. Segregación de funciones (A.5.3)

Con una sola persona no es posible separar funciones. La norma permite compensarlo con controles que **detectan o
impiden** el abuso o el error aunque lo cometa quien tiene todos los permisos:

| Riesgo de no separar | Control compensatorio | Estado |
|---|---|---|
| Un cambio malicioso o erróneo llega a producción sin que nadie lo vea | Pruebas de seguridad automáticas en CI; historial de Git inalterable con autoría | Existe |
| | Exigir CI verde antes de desplegar en Railway; proteger `main` | Pendiente (plan SGSI-05) |
| El administrador hace cambios sin dejar rastro | Registro de auditoría de acciones del admin, sin borrado desde la web | Pendiente (plan SGSI-05) |
| Accesos que se acumulan | Revisión trimestral de accesos registrada | Pendiente |
| El SGSI se evalúa a sí mismo | Auditoría interna por una persona externa; auditoría de la certificadora | Pendiente |
| Pérdida de la única persona con acceso (enfermedad, accidente) | Sobre de continuidad: lista de cuentas y cómo recuperar acceso, guardada en un lugar seguro conocido por una persona de confianza | Pendiente |

Cuando se incorporen colaboradores, se separarán al menos: **quien aprueba** un cambio a producción y **quien lo
escribe**, y **quien audita** y **quien opera**.

## 3. Contactos (A.5.5, A.5.6)

| Contacto | Para qué | Dato |
|---|---|---|
| CSIRT-RD (Centro Nacional de Ciberseguridad) | Reportar y recibir alertas de incidentes | [completar] |
| Policía Nacional — Departamento de Investigación de Crímenes y Delitos de Alta Tecnología (DICAT) | Delitos informáticos | [completar] |
| Ministerio Público — Procuraduría Especializada contra Crímenes y Delitos de Alta Tecnología (PEDATEC) | Denuncias penales | [completar] |
| Soporte de seguridad de Railway, Cloudflare, Supabase, GitHub | Incidentes en sus servicios | [completar enlaces] |
| Avisos de seguridad a seguir | OWASP, avisos de PHP y Node.js, páginas de estado de los proveedores | Suscribirse |

## Aprobación

| Versión | Fecha | Cambios | Aprobado por |
|---|---|---|---|
| 1.0 | | Primera versión | |
