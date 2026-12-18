# Barra lateral de la página de comienzo

`first-screen-branched-menu-build/SideNav.jsx` (estilos en `side-nav.css`) reúne en una sola tarjeta todo lo que antes iba suelto en
la columna izquierda y la barra de IA que flotaba a su lado. Pedido del dueño (2026-12-18), con una barra de app de referencia.

| Parte | Qué hace |
| --- | --- |
| Cabecera | Marca, insignia del plan, **Buscar** (filtra toda la barra; Enter abre el primer resultado, flechas, Esc) y **+** (menú: nuevo comando, nuevo documento, subir a Files, chat con una IA, invitar si es Premium+). |
| Pestaña **Inicio** | Inicio rápido, Mi cuenta, Estado (punto en línea / sin conexión), Herramientas y Archivos (con su número real); «Más» despliega Comandos, Atajos, Seguridad y Ayuda. Tarjeta de gasto RaaS del mes frente a «Tu límite», velocidad de conexión, Componentes, Documents y las 10 IA (con ✓ si tienen clave guardada en este navegador). |
| Pestaña **Agenda** | Calendario, Horas pico, Bitácora y Actividad, cada uno en su desplegable. |
| Pestaña **Cuenta** | Tu límite, Acceso USSD e Invitar (solo Premium+). |
| Pie | Perfil (cuenta y plan); abre «Mi cuenta». |

- Cada fila abre lo mismo que antes: su sección del Centro de información, la ventana de Documents, el chat de la IA
  (`hashcod:ai-orbit`) o el destino con `hashcod:first-screen-branched-menu-select` y el hash.
- La pestaña y los desplegables abiertos se guardan en `localStorage` (`hashcodSideNav:v1`).
- Los paneles se montan una sola vez y solo se ocultan: la Actividad cuenta la entrada al montarse.
- La fila de Hashcod Command no queda debajo de la tarjeta (`useRowClearance`, la misma regla que tenía `ai-orbit.js`).
- En escritorio la tarjeta ocupa el alto de la ventana y se desplaza por dentro; en teléfono es un bloque más, con toques de 44 px.

Prueba: `node tests/e2e/test_side_nav_browser.js` (y `test_first_screen_only_browser_playwright.js` en CI).
