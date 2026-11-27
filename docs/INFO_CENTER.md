# Centro de información (menú «Inicio»)

El menú ramificado de la pantalla de inicio (`first-screen-branched-menu-build`) ya no lleva FAQ, Card, Workspace, Text Card,
Documents, Inicio rápido y Configuración. «Inicio» lista nueve secciones; cada una abre su página en un solo diálogo
(`InfoCenter.jsx`), con navegación lateral (en el móvil, pestañas desplazables) y enlace directo por `#info-…`.

| Sección | Qué muestra | De dónde salen los datos |
| --- | --- | --- |
| Inicio rápido (`#info-start`) | 5 pasos (Stepper) marcados como hechos según tu cuenta, con su botón | plan, resumen de Files, tour hecho (`localStorage`) |
| Mi cuenta (`#info-account`) | sesión, correo enmascarado, plan, vencimiento de Pro o de la invitación, complementos, consumo RaaS | `/api/platform-period`, `/api/platform-auth?action=session`, `/api/platform-raas` |
| Estado (`#info-status`) | Plataforma, Cuentas, Files, Minired y Buzón comprobados desde el navegador, con su latencia (StatusIndicator) | peticiones GET a esos servicios; nada se cambia |
| Herramientas (`#info-tools`) | las de la pantalla principal y las 21 de Hashcod Command, con búsqueda y botón «Abrir» | `hashcod-command-catalog.js` y los botones reales de la página |
| Archivos (`#info-files`) | número de archivos, espacio usado y el último subido | `window.HashcodFilesSummary` (lo publica Files, `file-command-store.js`) |
| Comandos (`#info-commands`) | los comandos de Hashcod Command, para copiar o probar | `hashcod-command-catalog.js` |
| Atajos (`#info-keys`) | atajos de teclado (Kbd) | los de la plataforma y del manual |
| Seguridad (`#info-security`) | cómo se protegen tus archivos y tu código | — |
| Ayuda (`#info-help`) | preguntas frecuentes, contacto y manual en PDF | — |

Los diálogos antiguos siguen en `mldsa-access.php` y responden a su evento (`hashcod:first-screen-branched-menu-select`), pero
ya no se abren desde el menú. Componentes de jalco-ui (MIT): StatusIndicator, Kbd y Stepper (`jalco-ui.jsx`).

Pruebas: `node tests/e2e/test_info_center_browser.js` (página de inicio real con APIs simuladas: las 9 secciones, datos,
acciones, teclado, enlace directo, móvil y movimiento reducido), `node tests/e2e/test_mldsa_access_gate.js` y
`node tests/e2e/test_first_screen_only_browser_playwright.js` (con `php -S 127.0.0.1:8097 router.php`).
