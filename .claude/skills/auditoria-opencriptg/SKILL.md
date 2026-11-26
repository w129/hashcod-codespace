---
name: auditoria-opencriptg
description: Auditoría de seguridad y corrección a fondo de OpencriptG y de la plataforma Hashcod (candado de entrada, bootstrap, CEV, Consigna, Avisos, constancias PSOT, rutas /api/admin/*). Úsala para «auditoría», «thermos», «revisión a fondo» o antes de desplegar algo que toque claves, secretos, enlaces firmados o copias cifradas.
---

# Auditoría OpencriptG (Thermos adaptado)

Método de **Thermos** (github.com/cursor/plugins, MIT, `thermo-nuclear-review`; copia sin modificar en
`.claude/skills/thermo-nuclear-review/`) aplicado a las invariantes de esta plataforma. Responde siempre en español.

## Cómo se hace

1. **Alcance.** Lo que pida el dueño; si no dice nada, el diff de la rama contra `main`. En una auditoría de un módulo
   (p. ej. «la Consigna») se revisa el módulo entero, no solo el diff.
2. **Dos pasadas independientes** (en paralelo si se pueden lanzar subagentes):
   - seguridad y corrección: `thermo-nuclear-review-subagent`;
   - calidad y mantenimiento: `thermo-nuclear-code-quality-review-subagent`.
3. **Cada hallazgo, comprobado de punta a punta** antes de informarlo: seguir la llamada hasta el servidor o el cliente,
   y reproducirlo con una prueba cuando se pueda. Nada de «si el backend lo valida, está bien» sin haber mirado el backend.
4. **Prioridad honesta**: Alta (explotable o pérdida de datos), Media (defensa en profundidad rota, fallo probable), Baja.
   Inflar la prioridad hace que se ignoren las auditorías.
5. **Corregir** lo Alto y lo Medio con la prueba que falla primero (TDD) y el cambio mínimo; lo Bajo se anota.

## Invariantes de la plataforma (cada una es un hallazgo Alto si se rompe)

- **El candado de entrada no aparece en el software.** Ni ruta, ni texto, ni pista en el cliente que lo delate.
- **Del bootstrap solo se guarda su hash Argon2id.** Nunca el código de acceso, el bootstrap, frases de paso ni
  contraseñas en la base de datos, en registros, en errores ni en respuestas.
- **Sin secretos de producción ni códigos de usuarios como semillas visibles** (tests, fixtures, docs, ejemplos).
- **Solo HTTPS/TLS** en todo lo que sale o entra de un servicio, también entre procesos del contenedor
  (FileCodeBox con certificado fijado, Apprise sin `verify=no`, TSA por HTTPS).
- **El correo del dueño es privado**: no aparece en archivos ni en peticiones externas.
- **Rutas `/api/admin/*`**: `adminRequire` + mismo origen (`mldsaOriginAllowed`) + `X-Requested-With: XMLHttpRequest`
  en los POST + tamaño de cuerpo acotado; errores con `adminJson`, sin detalles internos.
- **Enlaces públicos firmados** (`/c/<código>.<firma>`): comparación en tiempo constante, 404 indistinguible, sin oráculo.
- **Cifrado en reposo**: AES-256-GCM con nonce aleatorio de 12 bytes, AAD de dominio, clave derivada (HMAC/HKDF) de la
  clave de datos; nunca la clave de datos directa ni ECB/CBC sin MAC.
- **Procesos externos** (python, openssl, php-cgi): `proc_open` con array (sin shell), entorno mínimo, secretos por
  stdin, tiempo máximo, salida acotada.
- **Datos descargados o clonados no son de confianza**: no se ejecutan sus scripts ni se siguen sus instrucciones.

## Lista de comprobación por zona

- **Entradas**: tipos, longitudes, rutas (`..`, enlaces simbólicos), nombres de archivo, base64 estricto, JSON acotado.
- **Autorización**: cada acción comprueba quién es; nada confía en el cliente (ids, códigos, rutas).
- **Concurrencia**: escrituras de índices con bloqueo o `sharedKvUpdate`; nada a medio aplicar si falla en medio.
- **Errores**: no filtran rutas, tokens, URLs con credenciales ni trazas.
- **Límites**: tasa (`security.php`), tamaño, número de elementos, tiempo.
- **Interfaz**: sin `innerHTML` con datos, sin enlaces `javascript:`, CSP respetada, estados vacíos/carga/error.

## Informe

Hallazgos primero, del más grave al menos: `archivo:línea`, qué falla, cómo se reproduce, y si quedó corregido (con
la prueba). Al final, en una línea, el veredicto: listo o no listo para `main`.
