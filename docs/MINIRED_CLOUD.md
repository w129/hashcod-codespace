# Fábrica de miniredes y Oblivious

La pestaña **Minired en la nube** de la fábrica recibe `minired.onnx` y `metadata.json`, permite probar skills, corregir el rol y descargar las observaciones. El código de fábrica vigente autoriza la publicación y la emisión de una conexión temporal para el editor local. Ambos archivos deben proceder de la misma exportación.

## Conexión del editor local

En Oblivious, usar `https://hashcodcodespace.dev` y pegar la conexión temporal en el campo de clave. Caduca en un máximo de 15 minutos y nunca concede acceso general a la cuenta. Publicar usa el protocolo existente: `POST /api/desplegar`, multipart `modelo_onnx`, `metadata` y opcional `vector_index`. Este último se admite por compatibilidad, pero no activa búsqueda vectorial en la nube.

`POST /api/predecir-rol` admite `skills_usuario` o `skills`. `/api/v1/predict` es un alias con campos de respuesta adicionales compatibles con Oblivious. Las afinidades son probabilidades del modelo, no una medida de exactitud demostrada.

`POST /api/minired/feedback` registra una corrección mediante `prediction_id` y `rol_correcto`, o un perfil nuevo con `skills_usuario` y `rol_correcto`. `GET /api/exportar-yaml-aprendido?after=0&limit=500` devuelve JSON con YAML, observaciones y cursor; descargar todas las páginas antes de modificar el editor. Las observaciones alimentan los ejemplos del próximo entrenamiento local: no cambian los pesos del modelo ya publicado.

## Operación del servidor

Configurar `HASHCOD_MINIRED_DATABASE_URL` con PostgreSQL. En Railway se puede usar la referencia `${{Postgres.DATABASE_URL}}`. El runtime crea su esquema privado `hashcod_minired` y arranca exclusivamente en `127.0.0.1:8098`, **solo por HTTPS**: crea su propio certificado (EC P-256 para la IP 127.0.0.1) en `data_storage/minired-tls` (o `HASHCOD_MINIRED_TLS_DIR`) y PHP lo verifica como única CA, con peer y host comprobados y su clave pública fijada (`miniredTlsOptions`). Por HTTP plano no responde; sin ese certificado, PHP no se conecta (nunca cae a HTTP). PHP añade una credencial privada y un propietario obtenido de la sesión/capacidad verificada; ninguno procede del cuerpo de la consulta. Caddy y el router bloquean fuentes y rutas internas.

Cada publicación valida dimensiones, vocabularios, recursos y operadores ONNX antes de reemplazar una fila que contiene el par completo. Cada réplica consulta la versión autoritativa en PostgreSQL antes de inferir y conserva una instantánea inmutable durante esa petición. Una petición ya iniciada puede terminar con la versión anterior completa. Reiniciar recupera el par desde PostgreSQL. La caché de sesiones está acotada por propietario.

La credencial interna se genera en `data_storage/security/minired-internal.key` con permisos 0600. Se puede configurar `HASHCOD_MINIRED_INTERNAL_KEY_FILE` o un secreto `HASHCOD_MINIRED_INTERNAL_KEY`. No publicarlos ni incluirlos en el navegador. El despliegue espera una respuesta válida del runtime antes de exponer el servidor; si se configuró PostgreSQL y falla, el arranque falla.

La distribución Windows incorpora la misma interfaz y rutas PHP desde la fuente canónica. La inferencia alojada necesita PostgreSQL y el runtime Python privado; sin esa configuración las rutas responden con indisponibilidad controlada. Para un escritorio sin infraestructura de servidor, conectar Oblivious al dominio alojado. El entrenamiento local sigue perteneciendo a Oblivious. La prueba nativa de Electron/Windows requiere una máquina Windows y se informa por separado de las pruebas de fuente y navegador.

## Verificación y reversión

Las suites de `tests/test_minired_runtime.py`, `tests/test_minired_api.php`, `tests/test_minired_serve.py` y `tests/e2e/test_minired_cloud_browser.cjs` cubren el par, autorización, ciclo de vida e interfaz. La integración SQL puede usar una base desechable cuyo nombre termine en `_test`; nunca ejecutar pruebas contra producción. Una fixture PGlite verifica SQL por protocolo PostgreSQL, pero no sustituye una prueba de concurrencia multiproceso en PostgreSQL nativo.

Para revertir el software, volver al commit anterior sin borrar el esquema: los archivos del modelo y las observaciones permanecen juntos en la base de datos. No realizar migraciones destructivas como parte de un rollback.
