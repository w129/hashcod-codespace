# Barra lateral de la página de comienzo

`first-screen-branched-menu-build/SideNav.jsx` (estilos en `side-nav.css`, iconos en `solar-icons.js`) reúne en una sola barra todo
lo que antes iba suelto en la columna izquierda y la barra de IA que flotaba a su lado. Pedidos del dueño (2026-12-18): un riel de
iconos con un panel al lado, **sin bordes redondeados**, iconos vectoriales elegidos en [Icônes](https://github.com/made-in-common/icones)
y el logotipo en cursiva arriba.

| Parte | Qué hace |
| --- | --- |
| Riel | Vistas **Inicio, Agenda, Cuenta, IA** (flechas arriba/abajo), Buscar, Documents; abajo Ayuda, Inicio rápido y la cuenta (abre «Mi cuenta»). |
| Cabecera | Logotipo en cursiva (`components/side-nav/hashcod-wordmark.svg`) y la ruta de la vista. |
| Título | Nombre de la vista con la insignia del plan, **Buscar** (filtra toda la barra; Enter abre el primer resultado) y **Plegar** (deja solo el riel). |
| Inicio | Botón **Nuevo** (comando, documento, subir a Files, chat con una IA, invitar si es Premium+); Inicio rápido, Mi cuenta, Estado, Herramientas y Archivos con su número; conexión; «Centro» con Comandos, Atajos, Seguridad y Ayuda; «Proyecto» con su árbol (Botones, Capas, Documents); «Probar» con tres IA. |
| Agenda / Cuenta | Calendario, Horas pico, Bitácora y Actividad / Tu límite, Acceso USSD e Invitar, cada uno en su desplegable. |
| IA | Las 10 IA con su logo, ✓ si tienen clave en este navegador y marcadas mientras su chat está abierto. |
| Pie | Tarjeta del plan: gasto RaaS del mes frente a «Tu límite», con barra y enlace para ajustarlo. |

- Iconos: set Solar (linear) de 480 Design, CC BY 4.0, elegidos en Icônes y copiados de `@iconify-json/solar` a `solar-icons.js`.
  Las IA llevan su logo original (`components/ai-orbit/`).
- La vista, los desplegables abiertos y el panel plegado se guardan en `localStorage` (`hashcodSideNav:v2`).
- Los paneles se montan una sola vez y solo se ocultan: la Actividad cuenta la entrada al montarse.
- La fila de Hashcod Command no queda debajo de la barra (`useRowClearance`).
- En escritorio la barra ocupa el alto de la ventana y el panel se desplaza por dentro; en teléfono es un bloque más, con toques de 44 px.

Prueba: `node tests/e2e/test_side_nav_browser.js` (y `test_first_screen_only_browser_playwright.js` en CI).
