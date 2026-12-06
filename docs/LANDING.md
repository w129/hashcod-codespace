# Primera página (portada)

Pantalla de bienvenida para visitantes sin sesión, antes del flujo de autenticación de Hashcod Codespace.

## Diseño

- Archivo principal: center-empty-state-build/Landing.jsx; WebGL2 DitherField en DitherField.tsx; CSS en landing.css.
- Fondo blanco, patrón horizon de Magic UI, tramado Bayer negro y gris, respuesta al puntero.
- Ocupa la pantalla completa. Sustituye toda la portada anterior: sin navegación, mascota, métricas, secciones o pie.
- Título en inglés: Ready for a shift toward ensuring quality and tokenization in what you create with AI?
- Subtítulo en inglés: texto aportado por el propietario sobre ChatGPT, 10 billion users, 100 billion platforms y Less than 50%. Incluye un identificador vectorial de ChatGPT.
- ADVERTENCIA EDITORIAL: las cifras de 10 mil millones de usuarios y menos del 50% tokenizado no están verificadas; NO son estadísticas oficiales ni datos medidos por Hashcod.
- Botón principal Sign in (negro), botón secundario Create account (blanco), mínimo 44 px para pantallas táctiles.
- Modo de movimiento reducido detiene la animación. Si WebGL2 no está disponible, se muestra un patrón CSS de respaldo.

## Comportamiento

- LandingRoot está montado por entry.jsx en hashcodLandingMount.
- La portada solo se muestra si el servicio de sesión requiere una cuenta y el visitante no inició sesión, no tiene acceso de invitado ni completó la portada en esta pestaña.
- La selección guarda hashcodLandingDone y hashcodAuthStartMode en sessionStorage y emite hashcod:landing-done con mode login o signup.
- AuthScreen.jsx escucha también el evento si ya estaba montado, para que los botones cambien al formulario correcto sin recargar.
- El contenido detrás queda oculto e inactivo mientras se muestra la portada.
- La misma fuente se utiliza en el runtime de escritorio; mantener la paridad web/escritorio.

## Pruebas

- Contrato estático: node tests/e2e/test_landing_dither_contract.cjs
- E2E con PHP y Playwright después de compilar React: node tests/e2e/test_landing_browser.js
- Automatización del PR y de main: .github/workflows/verify-landing-dither.yml

## Orden con la primera página (`platform-intro.js`) y comportamiento al recargar

La primera página (`#hashcodPlatformIntro`, `components/platform-intro.js`) se muestra siempre al entrar y al recargar la página (salvo restauración del historial atrás/adelante `back_forward` o la recarga interna inmediata tras completar el inicio de sesión `hashcodAuthTransitionReload`).

Mientras `#hashcodPlatformIntro` permanece abierta, `LandingRoot` mantiene `Landing` (`DitherField`) desmontada (`null`) y **nunca** cierra automáticamente la primera página. Únicamente cuando la persona pulsa el botón de entrada (`#hashcodPlatformIntroEnter`), `platform-intro.js` emite `hashcod:platform-intro-enter` (y `hashcod:platform-intro-done` al terminar la transición) y `LandingRoot` presenta `Landing` a visitantes sin sesión.

La primera página **nunca debe** marcar `#hashcodLandingMount` como `inert`, garantizando que `Sign in` y `Create account` respondan al toque en móvil apenas se levanta `#hashcodPlatformIntro`, mientras se conserva el bloqueo obligatorio de política sobre el resto de la plataforma.

Regresiones:
- `tests/e2e/test_landing_browser.js` verifica que `Landing` no aparece ni al entrar ni al recargar hasta tocar `#hashcodPlatformIntroEnter`, y comprueba `Sign in` y `Create account` mediante `.tap()` en móvil.
- `tests/e2e/test_platform_intro_integrations.cjs` verifica que `#hashcodPlatformIntro` reaparece al recargar, no se cierra sola ante eventos externos, omite la portada únicamente en `hashcodAuthTransitionReload` y preserva el bloqueo de política.
