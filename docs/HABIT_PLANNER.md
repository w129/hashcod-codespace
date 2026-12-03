# Tu hora en Hashcod

«Tu hora en Hashcod» sustituye al Mercado en la pantalla principal (`center-empty-state-build/habit/HabitPlanner.jsx`). Es el
planificador de husos horarios de Kokonut UI, el «Timezone Planner» de @dorianbaffier (MIT), adaptado para algo concreto. Cada persona
elige una hora fija para volver a la plataforma y la tarjeta le ayuda a convertirla en un hábito con datos reales.

## Qué hace

- **El dial de 24 h.** Tiene un anillo por reloj:
  - **Tú**, en la zona horaria de tu navegador y con tu jornada (de 09:00 a 18:00 si no la cambias).
  - **Plataforma**, con las Horas pico reales (`/api/platform-peak`): en rojo las pausas TBU, en ámbar la lentitud ERDT.
  - **Tus horas de uso**, con tu bitácora de los últimos 30 días. Este anillo solo aparece si tienes historia.
  - **Hasta 4 personas** con su ciudad, para coincidir con ellas.

  La sesión se arrastra, se alarga por los bordes o se mueve con el teclado: flechas, Mayúscula + flecha para moverla una hora, y +/− para cambiar la duración.
- **Buscar la mejor hora.** Busca la hora que cae dentro de tu jornada y de la de tus personas, nunca en una pausa TBU, mejor sin ERDT y,
  si es posible, cuando ya sueles venir. Un plan nuevo empieza en esa hora.
- **El plan.** Defines:
  - los días;
  - tu jornada;
  - qué vas a hacer, en el campo «Cuando sea tu hora, voy a…».

  La tarjeta escribe la intención completa, por ejemplo «Si es lunes y miércoles a las 10:00, abro Hashcod y voy a …», y la guarda en tu cuenta. Sin sesión, la guarda en este navegador.
- **La asistencia.** La apunta el servidor, con su propio reloj, cuando estás en Hashcod dentro de la ventana de tu sesión. La ventana se abre 10 minutos antes de la hora y dura hasta el final de la sesión. Nada se marca a mano y el reloj del navegador no cuenta.
- **Racha, fuerza, meta y semana.**
  - La **racha** cuenta los días planeados seguidos que cumpliste.
  - La **fuerza** es la fórmula de Loop Habit Tracker.
  - La **meta** es 66 sesiones.
  - La **semana** marca los días cumplidos, los perdidos y los que vienen.
- **Hitos.** Solo los que alcanzaste de verdad: la primera sesión, rachas de 3, 7, 14, 30 y 66, y 10, 30, 66 y 100 sesiones.
- **Añadir a mi calendario.** Descarga un `.ics` (RFC 5545) con la hora local, la zona, los días y un aviso 10 minutos antes.
- **Quitar mi hora.** Borra el plan y su historia.

## Por qué así: lo que dicen los estudios

| Pieza | Fuente | Cómo se usa |
|---|---|---|
| Modelo de conducta B = M·A·P | B. J. Fogg, *Tiny Habits* (2019) | El aviso (calendario, la tarjeta a tu hora) llega cuando ya es fácil: «Mejor hora» quita las fricciones reales (pausas, fuera de jornada). |
| Ciclo aviso → acción → recompensa → inversión | N. Eyal, *Hooked* (2014) | Aviso: el .ics y la tarjeta. Acción: entrar a tu hora. Recompensa: la asistencia, la racha, la fuerza y los hitos. Inversión: tu plan, tus personas y tu historia. |
| Intenciones de implementación («si X, entonces Y») | Gollwitzer y Sheeran (2006), metaanálisis de 94 pruebas, d = 0,65, Advances in Experimental Social Psychology 38 | La frase «Si es … a las …, abro Hashcod y voy a …», escrita por la persona. |
| Compromiso y coherencia | R. Cialdini, *Influence* | El compromiso lo escribe la propia persona y queda guardado. |
| 66 días de promedio hasta la automaticidad; un día suelto apenas pesa | Lally, van Jaarsveld, Potts y Wardle (2010), European Journal of Social Psychology, doi 10.1002/ejsp.674 | La meta de 66. Tras un día perdido, el mensaje dice que no borra el hábito. |
| Efecto «nuevo comienzo» | Dai, Milkman y Riis (2014), Management Science 60(10), doi 10.1287/mnsc.2014.1901 | Un lunes o un día 1 sin racha, la tarjeta propone empezar de cero. |
| Fuerza del hábito por suavizado exponencial | Loop Habit Tracker, `github.com/iSoron/uhabits`, `Score.compute` (GPLv3) | Solo la fórmula, reescrita en PHP: `m = 0,5^(√f/13)`, `fuerza = fuerza·m + cumplido·(1 − m)`, con f = 1 en cada día planeado. 30 sesiones seguidas dan el 80 %. |

**Lo que no se hace.** No hay contadores de otras personas inventados, ni escasez falsa, ni cuentas atrás que no existan, ni mensajes de culpa. La plataforma
quiere que vuelvas porque te sirve a una hora que te funciona, no por trucos.

## Servidor

- `platform-habit-lib.php` y `platform-habit-api.php` atienden la ruta `/api/platform-habit` (en `router.php`):
  - `GET` devuelve el plan y sus estadísticas;
  - `POST {plan}` guarda el plan;
  - `POST {plan: null}` lo quita;
  - `POST {checkin: true}` apunta la asistencia si la ventana está abierta ahora.
- El dueño es el mismo que el de la bitácora (`pjOwner`): la cuenta con sesión o este navegador.
- El almacén es PostgreSQL compartido (`shared-kv`, espacio `habit`) o, si no lo hay, un archivo por dueño en `data_storage/platform-habit/` con bloqueo.
- El plan se valida entero:
  - la hora va en cuartos de hora;
  - la sesión dura de 30 minutos a 8 horas;
  - los días van de 0 a 6;
  - la zona tiene que ser una zona IANA real;
  - la jornada debe empezar antes de terminar;
  - la intención admite hasta 80 caracteres, sin caracteres de control;
  - se admiten hasta 4 personas.
- El servidor acepta peticiones del mismo origen, con un límite de 40 por minuto.
- Si la respuesta no trae el reloj del servidor, la tarjeta muestra un aviso con «Reintentar» y no rompe la página. Un fallo dentro de la tarjeta se queda en la tarjeta.

## Pruebas

```bash
php tests/test_platform_habit.php
```

```bash
node tests/test_habit_planner_math.mjs
```

```bash
node tests/e2e/test_habit_planner_browser.js
```

- `test_platform_habit.php` (37 comprobaciones) cubre:
  - la validación del plan;
  - la ventana de 10 minutos;
  - una sesión que cruza medianoche;
  - el cambio de hora;
  - la racha;
  - la fuerza;
  - los hitos;
  - la semana;
  - que quitar el plan borra la historia.
- `test_habit_planner_math.mjs` cubre:
  - los anillos;
  - los estados de cada anillo;
  - la mejor hora;
  - la geometría del dial;
  - el texto de la intención;
  - el `.ics`: plegado de líneas a 75 octetos, CRLF y caracteres escapados.
- `test_habit_planner_browser.js` usa el router real por HTTPS en Chromium y comprueba que:
  - la tarjeta está en el sitio del Mercado;
  - la mejor hora, el teclado y el puntero funcionan;
  - guardar con la sesión abierta hace que el servidor la apunte;
  - el plan persiste al recargar la página;
  - el `.ics` es correcto;
  - se puede añadir una persona;
  - el diseño funciona a 390 px y con movimiento reducido;
  - se puede quitar el plan;
  - una respuesta rota no hace caer la pantalla.
