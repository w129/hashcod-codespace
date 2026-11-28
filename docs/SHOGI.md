# Shogi (将棋) al entrar a la plataforma

Al entrar a la plataforma (después de la bienvenida, la página de visitantes y la aceptación de las políticas) sale una ventana
blanca con una partida de shogi; la plataforma se ve borrosa detrás. **Continuar**, abajo, entra a la plataforma.
**Ctrl + H** vuelve al juego (y lo cierra) desde cualquier parte; en móvil, *Centro de información → Atajos → Jugar Shogi*.
Sale sola una vez por pestaña. Los navegadores automatizados no la abren solos (como la bienvenida), salvo con `?shogi=1`.

## Cómo funciona

| Parte | Archivo | Qué hace |
| --- | --- | --- |
| Motor | `opencriptg-web/internal/shogi` | Reglas completas, SFEN, USI, KIF y notación occidental, IA alfa-beta y buscador de mates. |
| Programa | `opencriptg-web/cmd/shogi` → `/usr/local/bin/hashcod-shogi` | Una petición JSON por stdin, la respuesta por stdout. Sin red ni disco. |
| Servidor | `shogi-lib.php`, `shogi-api.php` (`/api/shogi`) | Guarda la partida de cada cuenta (o navegador) y llama al motor. |
| Ventana | `first-screen-branched-menu-build/shogi/` | `ShogiGate.jsx` (cuándo sale, Ctrl + H), `ShogiGame.jsx` (el juego), `Koma.jsx` (piezas). |

El **servidor decide**: se guarda la posición inicial y las jugadas USI, y en cada petición el motor rehace la partida desde el
principio. Una jugada ilegal, o una partida cambiada a mano en la base de datos, se rechaza. Cada acción lleva cuántas jugadas
ve la página: si otra pestaña jugó antes, la respuesta es 409 con la partida buena.

Almacén: PostgreSQL compartido (`hc_kv`, `ns = 'shogi'`, clave `u:<cuenta>` o `v:<navegador>`); sin él, un JSON por dueño en
`data_storage/shogi/`.

## Reglas incluidas

Movimiento de las 14 piezas; piezas en mano y soltarlas; promoción opcional y obligatoria (peón y lancero en la última fila,
caballo en las dos últimas); nifu; uchifuzume (peón soltado que da mate: ilegal; empujarlo sí vale); jaque y jaque mate; sin
jugadas legales = derrota; sennichite (cuarta repetición: tablas) y jaque perpetuo (pierde quien dio jaque siempre);
declaración por entrada de rey (regla de 27 puntos: 28 sente, 27 gote, 10 piezas en el campo rival); abandono; límite de 512
jugadas. Salidas con ventaja (komaochi): sin lancero, alfil, torre, torre y lancero, dos, cuatro y seis piezas.

## IA

| Nivel | Búsqueda |
| --- | --- |
| Principiante | 1 jugada, con mucho «ruido» (se equivoca a menudo) |
| Fácil | 2 jugadas, con algo de ruido |
| Normal | hasta 5 de profundidad, 1,5 s |
| Difícil | hasta 10, 3,5 s; busca antes un mate forzado |
| Maestro | hasta 24, 7 s; busca antes un mate forzado |

Alfa-beta con profundización iterativa, tabla de transposición, movimiento nulo, reducción de jugadas tardías, búsqueda de reposo
y extensión de jaque. La **pista** usa el nivel Difícil y avisa si hay mate.

## En la ventana

Clic o arrastrar para mover; las casillas posibles se marcan. Promoción con las dos caras de la pieza. Piezas en mano a los lados.
Historial en notación japonesa (KIF) y occidental, con navegación para revisar. Reloj de cada jugador. Barra de ventaja según la
IA. Deshacer, pista, girar el tablero, rendirse, declarar (cuando se cumple). Nueva partida (IA o dos personas, nivel, lado,
ventaja), importar SFEN, copiar SFEN y descargar KIF. Reglas con el movimiento de cada pieza. Guía de movimiento sobre las
piezas, sonido (WebAudio). Teclado: flechas sobre el tablero, Enter para elegir, Escape para cancelar. Móvil a pantalla completa.

## Pruebas

```
go test ./internal/shogi        # en opencriptg-web: perft (30/900/25 470/719 731, 593, «matsuri»), reglas, mates, IA
node tests/e2e/test_shogi_api.js
node tests/e2e/test_shogi_browser.js
```

Créditos y licencias de las referencias: `THIRD_PARTY_NOTICES.md` (shogi-board, rshogi, Noto Serif JP).
