# REG-01 · Registro de incidentes y lecciones aprendidas

Clasificación: **Interna**. No escribir aquí valores de claves, contraseñas ni datos personales de usuarios.

## Cómo se usa

1. **Detectar y reportar:** cualquier evento sospechoso (acceso raro, clave expuesta, caída, denuncia grave) se
   anota aquí el mismo día, aunque luego resulte no ser un incidente.
2. **Evaluar** (A.5.25): ¿afecta confidencialidad, integridad o disponibilidad? Gravedad:
   - **Baja:** sin datos afectados ni interrupción apreciable.
   - **Media:** interrupción parcial o exposición contenida de información Interna/Confidencial.
   - **Alta:** datos personales expuestos, secreto Restringido usado por un tercero o caída general.
3. **Responder** (A.5.26): contener (rotar, suspender, bloquear), erradicar, recuperar.
4. **Notificar** si hay datos personales afectados: a los usuarios y a quien corresponda según la Ley 172-13 y el
   DPA (cláusula 7), sin demora indebida.
5. **Aprender** (A.5.27): causa raíz y acción para que no se repita; si la acción cambia un control, actualizar
   SGSI-05/06.
6. **Evidencias** (A.5.28): guardar capturas, registros y horas; no modificar los originales.

## Registro

| ID | Fecha | Descripción | Gravedad | Respuesta | Causa raíz | Acción para que no se repita | Estado |
|---|---|---|---|---|---|---|---|
| INC-2026-001 | 2026-10 (completar día) | Un token de la API de Cloudflare quedó visible en una captura de pantalla compartida durante la configuración de los servidores. | Media | El token se rotó (Roll) en Cloudflare y se actualizó `CLOUDFLARE_API_TOKEN` en Railway. Completar: revisar el registro de auditoría de Cloudflare por usos no reconocidos entre la exposición y la rotación. | Mostrar secretos en pantalla durante la configuración; no había regla escrita. | Regla en SGSI-02 (§3, principio 4, y §4): nunca mostrar secretos en capturas ni chats. Concienciación registrada. | Abierto hasta revisar el registro de Cloudflare |
| INC-2026-002 | 2026-11-02 | Un commit de mantenimiento borró por error 8 archivos del editor Markdown (fuente matemática, workers de fórmulas y de resaltado); estuvieron ausentes en producción desde ese despliegue hasta la restauración el mismo día. | Baja | Archivos restaurados desde Git y desplegados el mismo día. | Limpieza de archivos generados con un borrado de carpeta completa que también alcanzó archivos versionados, y `git add -A` sin revisar la lista. | Limpiar solo archivos no versionados (`git clean`), revisar `git status` antes de cada commit. Pendiente: prueba en CI que falle si faltan archivos versionados de `components/markdown/`. | Cerrado (acción de CI pendiente) |
