# Cuentas con xu.dni

Desde 2026-11-11 una cuenta de Hashcod Codespace se crea y se abre **solo con su xu.dni**. No hay GitHub, correo ni contraseña.

## Crear cuenta
En «Crear cuenta» hay un único botón-icono (el palacio, `XuDniCreateIcon.jsx`). Al tocarlo, `POST /api/platform-auth {action: "pq-signup"}`:
1. genera un par de llaves híbrido **nuevo y aleatorio** para esa cuenta: ML-DSA-87 (Dilithium-5, FIPS 204) + Ed448
   (`pq-accounts-lib.php`, motores `scripts/mldsa87_access.py` y `scripts/ed448_access.py`); el DNI se deriva de las dos llaves
   públicas y se comprueba que no exista, así que dos cuentas nunca comparten llave ni DNI;
2. crea la cuenta y guarda en el servidor **solo las llaves públicas**;
3. entrega una sola vez la mitad secreta como archivo **`xu.dni`** (se descarga solo; hay que marcar «Ya guardé mi xu.dni» para entrar).

Ya no hace falta la invitación de DIKTATCART. La creación está protegida por Cloudflare Turnstile (si está configurado), por el mismo
origen y por dos límites por visitante: 4 cuentas cada 10 minutos y 12 al día.

## Iniciar sesión
«Iniciar sesión» solo tiene la caja **«Tu xu.dni»** (icono del castillo, `XuDniIcon.jsx`). El servidor busca la cuenta por el DNI del
archivo y exige que las dos llaves secretas firmen un reto nuevo que verifica contra las llaves públicas guardadas. Un archivo de otra
cuenta, alterado o inválido no entra. Quien pierde su xu.dni no puede recuperarlo: el servidor nunca lo tuvo.

## Plan
La cuenta nace **gratis, en prueba** (el periodo gratuito cuenta desde su creación, `hashcodAuthTrialEnds`) y sin Pro. El Pro lo asigna
el administrador desde el panel (`admin-pro-lib.php`).

## Lo que se retiró
- **GitHub**: las rutas `?action=oauth` y `?action=callback` ya no contactan a ningún proveedor ni abren sesión.
- **Alta por correo y contraseña**: `{action: "signup"}` responde 410.
- **En pantalla**: el correo, la contraseña, la recuperación de contraseña y la invitación `.json`.

El inicio de sesión por correo (`{action: "login"}`) y la recuperación siguen existiendo en el servidor para las cuentas antiguas, pero
la pantalla ya no los ofrece. La invitación rotativa del panel de administración ya no es necesaria.

## Corrección incluida
A las cuentas de DNI se les cerraba la sesión en la primera revalidación porque se las trataba como cuentas de contraseña sin firma de
recuperación (`hashcodAuthNeedsRecovery`). Una cuenta de xu.dni no tiene contraseña que recuperar: ya no se le exige.

## Prueba
`node tests/e2e/test_xu_dni_auth.js` (Chromium, 1280 y 390 px, con los motores reales de ML-DSA-87 y Ed448; necesita `python3` con
`pqcrypto` y `cryptography`). Sustituye a `test_platform_auth_browser.js`, que probaba GitHub y el alta por correo.
