# Primera página (portada)

Lo primero que ve quien entra a la plataforma sin sesión: antes de la política, de crear cuenta y de iniciar sesión.
Se desplaza hacia abajo; todos sus botones llevan a la pantalla de cuenta en el modo que prometen.

- Vista: `center-empty-state-build/Landing.jsx` + `landing.css` (raíz propia `#hashcodLandingMount`, montada en `entry.jsx`).
- Datos: `GET /api/public/overview` (`public-overview-lib.php`): solo cifras agregadas y, en la cinta, el número público, el tipo y
  la antigüedad de las constancias que su titular hizo públicas. Ningún nombre, correo, DNI ni nombre de obra. Lo que no se puede
  leer llega como `null` y la página no lo muestra (nunca se inventa). Caché compartido de 2 minutos.
- Secciones: barra con el logo original; título con el panda (mira hacia el puntero); ventana del producto sellando una obra con
  los pasos reales (ilustración marcada «Ejemplo»); cinta en vivo; la plataforma; más formas de usarla; cifras en vivo con el
  propósito de la plataforma; integraciones reales; mosaico con el panda; llamada final; pie con columnas y enlaces públicos.
- Estructura estudiada del vídeo de referencia que envió el dueño (la portada de una plataforma de desarrollo) y construida como
  página original con la marca, el texto, el logo, el panda y los datos de Hashcod.
- Comportamiento: se muestra si `/api/platform-auth?action=session` dice que hace falta cuenta y no hay sesión; una vez que el
  visitante pulsa un botón no vuelve a salir en esa pestaña (`sessionStorage.hashcodLandingDone`). `#entrar` o `#crear-cuenta`
  en la dirección la saltan. Mientras está abierta, el resto de la página queda oculto e inactivo.
- Modo oscuro, móvil (sin desplazamiento horizontal, botones de 44 px) y movimiento reducido (todo visible, sin animaciones).

Pruebas:

```bash
php tests/security/test-public-overview.php
```

```bash
node tests/e2e/test_landing_browser.js
```
