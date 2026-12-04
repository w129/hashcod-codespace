# Tooldock de la Toolbook

El **Gitbook** (antes «Toolbook») de la pantalla principal es una **tooldock**: un lienzo de puntos donde viven, como tarjetas, los repositorios
públicos de GitHub y los bloques de código de cada cuenta, con una barra que se mueve a cualquier parte del lienzo y abre las
herramientas de la plataforma desde su botón «Herramientas».

La interfaz se basa en el **Tool Dock de Kokonut UI** (MIT, @dorianbaffier): agarradera, lanzar la barra a cualquier borde
(vertical en los lados), placa que se desliza, tooltips y atajos. La ventana de cada repositorio se basa en **RepoCard** del
registro shadcn (variante `outline`, MIT). Los dos están adaptados al lenguaje de la plataforma, con textos en español y
movimiento reducido; los créditos están en los comentarios del código.

## Qué hace

| Parte | Qué hace |
|---|---|
| Agarradera | Arrastra la barra a cualquier punto del lienzo y se queda ahí, flotando. Si la sueltas a menos de 56 px de un borde (o la lanzas hacia él; la velocidad se proyecta como en Kokonut) se acopla a ese borde (vertical en los lados). Enter la lleva al borde siguiente; Alt + flechas la suelta y la mueve 20 px. El sitio se recuerda en el navegador (`hashcod.tooldock.place`, en fracciones del lienzo, así se adapta a cualquier tamaño). |
| Ampliar (E) | El lienzo ocupa casi toda la pantalla (Esc o el mismo botón lo devuelve). Queda por encima de «Cerrar sesión», la barra de políticas, Control IA y el aviso de saldo; las ventanas de las herramientas y la pantalla de cuenta bloqueada siguen encima de él. |
| Herramientas (H) | Abre las herramientas de la plataforma. El cobro RaaS no cambia (`recordToolUse`). El menú sigue abierto mientras usas una herramienta. |
| Agregar repositorio (R) | Pide el enlace (`https://github.com/dueño/repo` o `dueño/repo`). El servidor lee GitHub y guarda los datos. |
| Bloque de código (C) | Título, lenguaje (26) y código, hasta 64 KB. Se dibuja con el mismo Markdown del MCSI skill-creation (`core.tools.renderMarkdown`). Con «Markdown» se ve como documento. |
| Fotos | Cada repositorio usa la foto de su dueño, redonda (cuadrada si es una organización). Si no carga, se muestran las iniciales. |
| Tarjetas | Cada repositorio (foto del dueño, nombre, dueño, lenguaje, estrellas) o bloque (lenguaje, líneas) es una tarjeta en el lienzo, en una rejilla que se adapta al ancho. Arrástrala sobre otra para cambiarlas de lugar (con el dedo, mantén presionado 350 ms), o usa Alt + flechas (↑/↓ mueven una fila). El orden se guarda en la cuenta; si mueves varias veces seguidas, solo cuenta la respuesta del último cambio. |
| RepoCard | Muestra descripción, temas, lenguaje, estrellas, forks, seguidores, issues, licencia, último cambio y rama. Botones: «Abrir en GitHub», «Copiar clone» y «Quitar» (pide confirmar). |

Del Tool Dock original se quitaron los botones de puntero, texto (T) y comentario; el de la mano se convirtió en «Herramientas».

## API (`toolbook-dock-api.php`, rutas en `router.php`)

- `GET /api/toolbook` devuelve `{items, v, limits, langs}`.
- `POST /api/toolbook` recibe `{action, …}`:
  - `add-repo {url}`: lee GitHub. Rechaza repos privados o que no existen (`not_found`), duplicados (409) y docks llenas (409).
  - `refresh {id, force?}`: actualiza los datos si tienen más de 6 h. Si el repo se borró o pasó a privado, lo marca `gone` y conserva sus últimos datos.
  - `add-code {title, lang, code}` y `update-code {id, …}`.
  - `remove {id}`.
  - `order {ids}`: tiene que traer exactamente los mismos elementos. Si no, responde 409 `stale` con la dock actual.
- `GET /api/toolbook/avatar?id=N` devuelve la foto del dueño:
  - solo de dueños que están en tu dock;
  - el tipo se comprueba por sus bytes;
  - se responde con `nosniff` y `CSP sandbox`;
  - se guarda en caché 7 días.

Límites por cuenta: 24 repositorios, 24 bloques, 64 KB por bloque y 1,5 MB en total.

Las consultas solo se aceptan del mismo origen y tienen límites de frecuencia por minuto: lectura 60, cambios 120, fotos 240.
Para GitHub el límite es aparte: 30 repositorios cada 10 minutos.

No necesita Premium+: cualquier sesión de la plataforma tiene su dock.
- La dueña o dueño es `pjOwner()`: `u:<uid>` o `v:<visitante>`.
- Se guarda en el almacén compartido (PostgreSQL) o, si no hay, en `data_storage/toolbook-dock/<sha256>.json`, con `flock`.

## GitHub

- El servidor consulta `https://api.github.com` solo por HTTPS y sin seguir redirecciones. El navegador nunca habla con GitHub.
- Con `GITHUB_TOKEN` o `GH_TOKEN` el límite de GitHub sube. Sin token funciona hasta 60 consultas por hora; al pasarlo responde `rate_limited`.
- Los repos privados se rechazan aunque el token pueda leerlos, para que nadie exponga un repo privado a través de su dock.
- Solo para pruebas, se puede cambiar el destino (siempre `https://`) con `HASHCOD_GITHUB_API`, `HASHCOD_GITHUB_AVATARS` y `HASHCOD_GITHUB_CA`.

## Pruebas

- `node tests/test_toolbook_dock_api.js`: 42 comprobaciones.
  - Pasan por el router real sobre HTTPS, contra un GitHub falso por HTTPS (`tests/fixtures/github-fake.php`).
  - Cubren privado, 403, 404, duplicado, límites, orden `stale`, avatar SVG disfrazado y `homepage javascript:`.
- `node tests/e2e/test_tooldock_browser.js`: prueba en navegador real.
  - Agregar, foto y clic en la tarjeta.
  - Bloque dibujado con el MCSI skill-creation y su edición.
  - Reordenar con ratón y con Alt + →.
  - Lanzar la barra arriba y a la izquierda.
  - Recargar, quitar.
  - Ancho de 390 px.
  - Con `TOOLDOCK_SHOTS=dir` guarda capturas.
- Las pruebas de cada herramienta abren el menú con `tests/e2e/lib/toolbook.js` (`openToolbookTools`).
