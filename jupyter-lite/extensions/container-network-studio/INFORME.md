# Container Network Studio 1.0.0 — informe de capacidades

Fecha: 13 de noviembre de 2026. Cada «comprobado» tiene una prueba automática que pasa (ver README, sección Pruebas).

## Comprobado

- **Launcher y barra superior:** la sección «Container Network Studio» tiene las ocho tarjetas con su SVG. El botón con el icono
  del dueño va a continuación de Vim Motion Studio y abre un menú con las 8 herramientas y «Nuevo plugin CNI en Go». La sección de
  Go Dev Studio sigue intacta (9 tarjetas).
- **Network Designer:**
  - crear redes, contenedores y hosts;
  - conectar arrastrando (interfaz) y crear rutas lógicas;
  - inspector;
  - validación en vivo;
  - guardar, abrir (con migración v0 → v1) e importar CNI;
  - exportar CNI, que acepta la libcni oficial.
- **IP Address Manager:**
  - calculadora IPv4/IPv6 con errores de entrada;
  - subred libre sugerida;
  - asignación con host-local real (en orden, salta el gateway, IP pedida, agotamiento);
  - detección de solapes y duplicados;
  - exportar IPAM.
- **CNI Configuration Editor:**
  - plantillas de 8 familias (todas válidas para el estudio y para libcni);
  - errores por ruta;
  - JSON con línea y columna;
  - versiones (0.1.0 a 1.1.0) y campos posteriores a la versión declarada;
  - orden de plugins (encadenados nunca primero);
  - reglas reales de bandwidth, vlan, sbr, portmap, host-device, tuning y static;
  - comparar, exportar y añadir al diseño.
- **Firewall Rules Studio:**
  - errores por campo;
  - evaluación por prioridad y orden;
  - contradicciones, redundantes, ensombrecidas y riesgos;
  - prueba de tráfico;
  - diff con una base;
  - matriz entre contenedores;
  - exportación con la nota sobre el plugin `firewall`.
- **Network Simulator:**
  - asignaciones;
  - trazas salto a salto (misma red, rutas, puertos, firewall, `ingressPolicy isolated`, salida con ipMasq);
  - puertos publicados;
  - informe Markdown;
  - escenarios.
- **Connectivity Inspector:** comprobaciones con evidencia, causa y acción; el botón «Diagnóstico real» queda desactivado sin
  runtime.
- **Network Monitor:**
  - fuente simulada etiquetada en cada muestra;
  - límite del plugin bandwidth;
  - iniciar y detener;
  - eventos y búfer limitado;
  - runtime «no disponible» sin adaptador.
- **Network Diagnostics Center:**
  - ejecución con fecha y duración reales;
  - ids estables del catálogo;
  - filtros e historial;
  - comparación;
  - JSON, Markdown y evidencia.
- **Integraciones:**
  - `:CniDiagnostics` desde Vim Motion Studio (1.1.0, nuevo `vim-studio:define-ex`);
  - el proyecto Go generado compila y pasa `go vet` y `go test` con cni v1.3.1, y abre Go Module Manager;
  - sin Vim ni Go Dev Studio, el estudio funciona igual.
- **Extensión de servidor (JupyterLab 4.5.7 local real):**
  - carga y sirve el motor en `/cns/`;
  - `/cns/api/runtime` exige autenticación (403 sin token);
  - sin runtime informa modo local con el motivo;
  - las operaciones reales están apagadas (403);
  - proyectos con validación de nombre;
  - auditoría.
- **Instalador:** integridad SHA-256, idempotente (no reinstala la extensión ni el paquete Python), copia de seguridad y vuelta
  atrás, `--check`.
- **Teléfono (390 px):** Designer, Diagnostics e IP Manager sin desbordamiento horizontal.

## Pendiente o limitado (a propósito)

- **Operaciones de red reales:** crear o borrar redes, aplicar reglas, métricas en vivo, sondas. No incluidas: no hay un adaptador
  verificado, y el servidor responde 501 aunque se activen.
- **Adaptadores probados con salidas simuladas:** Podman se probó con el formato real de `podman network ls --format json`, pero
  sin un Podman instalado en este entorno; con containerd/nerdctl y Dokploy pasa lo mismo. Detectan su ausencia correctamente.
- **DHCP:** no se simula.
- **Lo que el modelo no representa:** macvlan vepa/passthru y modos que dependen de la red física salen como «indeterminado».
- **DNS:** solo se informa la configuración; no se resuelven nombres.
- **Plugins fuera de containernetworking/plugins v1.9.0:** se aceptan con un aviso, pero no se comprueban campo por campo.
- **JupyterLite (hashcodcodespace.dev/jupyter):** siempre modo local; no hay servidor.
