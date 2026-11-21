# OpencriptG Desktop — arquitectura, plan incremental y evidencia

## Vista aprobada

Referencia visual: app oscura tipo IDE, barra superior izquierda sin los círculos de macOS; marca original de OpencriptG; blanco sobre negro, divisores finos e iconos SVG uniformes; panel de archivos generados `.coffee` izquierdo, terminal CMD central, catálogo criptográfico a la derecha, pestañas y barra de estado inferior. Portada con tipografía de terminal y patrón animado de puntos blancos.

## Secuencia ECC aplicada

1. Planificación: distinguir catálogo original y motor de ejecución, fijar límites de seguridad de la terminal.
2. Implementación: React/TypeScript offline, host Windows en Go, Kotlin/JVM de acompañamiento y generadores CoffeeScript.
3. Pruebas: vector SHA-256 conocido, AES-GCM round-trip, Ed25519 sign/verify, tampering de integridad, rutas arbitrarias bloqueadas, persistencia de variables y API local.
4. Revisión: límites de localhost, origen y token de sesión; evaluación de partes todavía no portadas.
5. Verificación: `go test ./...`, `go vet`, `tsc`, `node --check`, `java -jar ... selftest`, HTTP API y verificación PE32+ x64.

## Fases siguientes para producción

1. Portar el catálogo real completo por ID, categoría y motor; comprobar su cardinalidad real frente a 10,100 sin crear entradas ficticias.
2. Registrar una suite de vectores de prueba para cada familia criptográfica y diferenciar generador de material de clave, cifrador, firma y serializador.
3. Ejecutar CoffeeScript original en proceso aislado con permisos explícitos, runtime distribuido y límites de CPU, disco y red. No ejecutar scripts no confiables automáticamente.
4. Integrar almacenamiento seguro de secretos en Windows DPAPI/CNG y almacén de certificados, firma de instalación y actualizaciones seguras.
5. Definir un formato de evidencia de tiempo de confianza si se integra PSOT; evitar llamarlo certificación cuando solo es un hash local.
6. Empaquetar aplicación WinUI/WebView2 con ventana y ciclo de vida nativos, incluyendo control seguro de cierre; o un runtime Java Windows incluido para motor Kotlin 100% activo.
7. Completar pruebas visuales en Windows, instalador MSI/EXE firmado, análisis de dependencias, auditoría externa y métricas de rendimiento.

La versión 0.1.0 es una base de integración que evita afirmar completitud del inventario, acreditación temporal o seguridad de producción sin pruebas.
