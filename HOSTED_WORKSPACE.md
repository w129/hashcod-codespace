# Espacio de trabajo alojado por usuario (aislado)

Una terminal real en el servidor para cada cuenta autenticada, aislada de la plataforma y de las demás cuentas. **Desactivada por defecto.**

## Qué es (y qué no es)

El aislamiento se construye con espacios de nombres de Linux (bubblewrap), **no** con una máquina virtual por usuario. Cada comando corre en espacios de nombres nuevos (pid, red, ipc, uts, usuario, cgroup, montajes), sin capacidades, con el sistema en solo lectura, un `/tmp` privado y vacío, el entorno vacío y **sin red**. Ve un único directorio escribible: el espacio de trabajo de esa cuenta. No ve el código de la plataforma, `data_storage`, los secretos, los espacios de otras cuentas ni los procesos del servidor.

Todas las cuentas comparten el kernel del servidor: un fallo del kernel o de bubblewrap rompería el aislamiento, algo que una VM por usuario (Firecracker) no permite. Por eso solo se ofrece a cuentas autenticadas y viene apagado.

## Activarlo

1. Variable `L8_HOSTED_WORKSPACE=1` en el servicio y Redeploy.
2. Comprobar que el servidor puede crear sandboxes (en la consola de Railway; el servicio PHP corre como `l8user`):
   ```
   gosu l8user php -r 'require "hosted-workspace.php"; echo json_encode(hwAvailable()), PHP_EOL;'
   ```
   Debe responder `{"ok":true,"reason":"ok"}`. Si responde `sandbox_probe_failed`, el entorno de ejecución no permite espacios de nombres de usuario sin privilegios (o bubblewrap no funciona ahí): la función queda inactiva y no ejecuta nada. `running_as_root` o `missing_*` indican otra causa.
3. Montar un **volumen persistente** si quieres que los archivos sobrevivan a los despliegues (`HASHCOD_WORKSPACE_DIR` apunta al directorio; por defecto `data_storage/user_workspaces`).

## API (cuenta autenticada: cabecera `Authorization: Bearer` o cookie de sesión; nunca por query ni cabecera de "cuenta")

- `GET /api/hashcod-workspace/status` → disponibilidad, límites, uso.
- `POST /api/hashcod-workspace/run` `{"command":"…"}` → `{ok, exit_code, stdout, stderr, ms, usage}`.
- `POST /api/hashcod-workspace/reset` → borra el espacio de la cuenta.

POST exige mismo origen, `Content-Type: application/json` y limita la tasa (30 ejecuciones/min por cliente).

## Límites (por comando)

| | |
|---|---|
| Tiempo | 15 s (máx. 30), más una guarda de 3 s |
| Memoria | 1 GiB de espacio de direcciones |
| Procesos | 64 (por UID del servidor: si ya hay muchos procesos del mismo usuario, los comandos pueden no iniciar) |
| Archivo | 16 MiB cada uno |
| Salida | 128 KiB |
| Disco por cuenta | 64 MiB y 2000 archivos |
| Concurrencia | 1 por cuenta; 4 por instancia |
| Red | ninguna |

El disco se vigila cada 50 ms mientras el comando corre; al superar la cuota se detiene y se borran los archivos más grandes hasta volver a ella (un pico de escritura puede superarla unas decenas de milisegundos; nunca queda almacenado). Mientras la cuenta esté por encima de la cuota no se ejecutan comandos hasta borrar archivos o restablecer.

## Límites conocidos

- **Estado local de la instancia:** los espacios viven en el disco de cada instancia. Con 2+ réplicas, una cuenta vería archivos distintos según a cuál llegue; para esta función usa una sola instancia o un montaje compartido. Tampoco hay copia de seguridad.
- **Sin red:** no hay `git clone`, `npm install` ni `pip install` (las herramientas ya presentes en el sistema sí funcionan). Dar red filtrada exigiría un cortafuegos de salida y no está hecho.
- **Linux solamente:** en Windows (edición de escritorio) y donde falte bubblewrap o los espacios de nombres de usuario, reporta «no disponible».
- **Sin interfaz todavía:** solo API. El Bash del navegador y el agente local siguen siendo las opciones con interfaz.
- Verificado con bubblewrap 0.9.0 en Linux (`php tests/security/test-hosted-workspace.php`, 38 comprobaciones con sandboxes reales, incluidas pruebas de mutación: sin `--unshare-all`, sin `--clearenv`, sin directorio por cuenta, sin tope de salida o de memoria las pruebas fallan). **No probado en Railway.**

## Resultado en Railway (2026-10-13)

**No disponible en el servicio actual.** En la consola de `hashcod-codespace-1`, como `l8user`: `bwrap: Creating new namespace failed: Permission denied` (la carpeta de trabajo sí era escribible). El entorno de ejecución de Railway no permite crear espacios de nombres de usuario a un proceso sin privilegios, y bubblewrap los necesita. `hwAvailable()` devuelve `sandbox_probe_failed` y la función **no ejecuta nada** (comportamiento seguro). Lo mismo le ocurre a `execution-security.php`, que usa el mismo mecanismo. Para usarla hace falta un host Linux donde los espacios de nombres de usuario estén permitidos (un VPS o servidor propio); en ese caso las mismas pruebas aplican y el flujo es: `L8_HOSTED_WORKSPACE=1`, `gosu <usuario> php scripts/workspace-diagnose.php` debe terminar con `{"ok":true}`.
