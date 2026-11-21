# OpencriptG Desktop — Portada Hero Dithering (0.2.0)

## Criterios implementados
- Logo original del usuario: SVG incorporado sin cambios de bytes (comprobado SHA-256).
- Color: negro/blanco, sin azules ni morados.
- Titular: «The cryptography / laboratory», jerarquía tipográfica monoespaciada.
- Texto de descripción: reproducido literalmente de la especificación.
- CTA: «Log in to the software» abre el entorno local.
- Créditos: Hashcod Codespace, marca OpencriptG y referencia gráfica ChatGPT en un único bloque sin superposición.
- Shader: textura blanca de puntos del diseño aprobado animada en WebGL; fallback 2D/CSS; respeto a reducción de movimiento.
- Tamaños comprobados: 1671×941; 1292×937; 414×896.

## Alcance
No es una copia del paquete `@paper-design/shaders-react`, ya que no se pudo resolver la dependencia desde el registro npm en este entorno. Se implementó una alternativa autocontenida que conserva el diseño y la interacción y funciona offline. No se amplió la cobertura criptográfica del catálogo; se mantiene el alcance 0.1.0.

## QA ejecutada
- `tsc --project tsconfig.json`: OK
- `go test ./...`: OK
- `go vet ./...`: OK
- `GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build`: OK (archivo PE32+ x64)
- UI con React aislado: 0 errores JS, imágenes cargadas, clic CTA abre consola, ancho horizontal sin overflow en escritorio 1292 y móvil 414: OK
- Verificación de movimiento mediante diferencias de dos fotogramas: no concluyente en el Chromium restringido; validación Windows WebGL pendiente.
- Ejecución del `.exe` en Windows real: NO REALIZADA.

Referencias: https://www.cult-ui.com/docs/components/hero-dithering y https://github.com/affaan-m/ECC. No se copiaron los paquetes externos a este ejecutable.
