# Sherlock en Hashcod

El botón **Sherlock** (`#d5SherlockTrigger`, a la derecha de Mailflare, con el logo original del proyecto) abre
`center-empty-state-build/SherlockTool.jsx`: se escribe un nombre de usuario y [Sherlock](https://github.com/sherlock-project/sherlock)
(MIT) revisa más de 400 redes sociales para ver en cuáles existe una cuenta con ese nombre.

## Cómo funciona
- **El CLI original, sin cambios:** paquete `sherlock-project==0.16.2` en `/opt/sherlock-py` (Dockerfile). Se ejecuta con su lista de
  sitios incluida: `sherlock <usuario> --local --print-all --no-color --timeout 10`.
- **En segundo plano:** una búsqueda tarda de 30 a 60 s, y el servidor PHP de la plataforma no debe quedarse ocupado tanto tiempo.
  `POST /api/sherlock {action:start, username}` crea la búsqueda y lanza `sherlock-run.php` desacoplado (`setsid`). El runner lee la
  salida de Sherlock línea a línea y guarda en la tabla `sherlock_jobs` (base de constancias, compartida entre réplicas) las redes
  revisadas, el total y las cuentas encontradas. La página consulta `GET /api/sherlock?job=…` cada 1,5 s, desde cualquier réplica.
- **Resultados:** aparecen mientras corre la búsqueda. Se pueden filtrar, abrir (pestaña nueva, `noopener`), copiar o guardar en
  **Files** como CSV. Al reabrir el panel se ve la última búsqueda.

## Límites y seguridad
- Solo cuentas con sesión iniciada; 6 búsquedas por hora y una a la vez por cuenta; 4 en marcha en toda la plataforma; 4 minutos como
  máximo por búsqueda. Si el runner muere (reinicio), la búsqueda se muestra como interrumpida.
- El nombre se valida (`[A-Za-z0-9_.][A-Za-z0-9_.-]{0,39}`, nada que parezca una opción) y se pasa como argumento separado, sin shell.
- Sherlock hereda la configuración de red del sistema, pero **ninguna variable secreta** de la plataforma (`sherlockChildEnv`).
- El panel recuerda usarlo con responsabilidad: un nombre igual no prueba que sea la misma persona.

## Pruebas
`node tests/e2e/test_sherlock_tool.js` (HTTPS, Chromium, escritorio y móvil) con un sustituto que imprime el formato exacto de
Sherlock (`tests/fixtures/sherlock-fake/`). Con `SHERLOCK_REAL_BIN` (y `SHERLOCK_REAL_CA` si hace falta) usa el Sherlock real; así se
probó: «torvalds» → 462 redes revisadas, unas 125 cuentas, en ~30 s.
