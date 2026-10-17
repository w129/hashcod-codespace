# Hoja de ruta de desarrollo (planes acordados)

Esto es lo que se planeó y **todavía no está construido**, más lo pendiente del propietario. Lo ya construido se documenta en su propio archivo (`ADMIN_KEY.md`, `NEURAL_NET.md`, …). Última actualización: 2026-10-17.

Reglas que valen para todo lo de aquí: las secciones 1-11 de `AGENTS.md` (seguridad, arquitectura, paridad virtual↔escritorio, verificación) prevalecen; cada cambio lleva su prueba; nada se da por desplegado sin observarlo.

---

## 1. Mini red neuronal «Hashcod Integral Net»

### 1.1 Estado actual (verificado el 2026-10-17)
- 9 nodos (N0–N8), 16 aristas, 8 regiones; `p = σ(b + Σ v_k·tanh(z_k))`, con `z_k` la integral de línea (trapecio) de `w·x` sobre el borde de la cara. Equivale a `z = C·(w ⊙ x)` con `C` (8×9) fija y dispersa que sale de la geometría.
- 18 parámetros, **17 útiles**: `N8` entra siempre con 0, su peso nunca recibe gradiente.
- Aprende en línea de las sesiones de la plataforma (global, una sola red). `test-neural-net.php`: 69 comprobaciones OK (71 con PostgreSQL).
- Sin datos reales comprobados, sin pantalla (el visor `<hashcod-neural-viewer>` existe pero no está montado) y el webhook de GitHub solo funciona si `HASHCOD_NEURAL_WEBHOOK_SECRET` está en Railway.

### 1.2 Fase 0 · Ver la red (primero)
- Montar el visor en el admin: **Seguridad › Red neuronal** (diseño Animate UI, blanco y negro): grafo con las 8 regiones, probabilidad actual, pesos, contadores y evolución.
- Alerta de salud si la probabilidad de sesión limpia cae bajo un umbral tras un despliegue.
- Ruta de estado para el admin que no dependa del periodo de plataforma.

### 1.3 Fase 1 · Una red por usuario (mismo grafo, otro propósito)
- Un estado por cuenta (17 pesos útiles) guardado con el id de cuenta. El modelo global es el **punto de partida** de cada persona; después aprende solo de ella. Con pocas sesiones la interfaz debe decir «aún aprendiendo».
- **Enfoque** elegido por el usuario (Programación, Escritura y documentos, Diseño, Datos y diagramas, Estudio, Negocios, Investigación, Otro). `N0` = qué parte de su actividad real cae en las herramientas de su enfoque (un nodo guarda un número en [0,1], no una categoría). El enfoque también decide qué miden los demás nodos: un **perfil** = esquema de entradas (qué mide cada nodo y cómo se normaliza) en un archivo pequeño.
- Qué predice: «¿esta sesión será productiva en tu enfoque?» (sesión limpia + actividad real en sus herramientas). Panel personal «Tu red».
- Privacidad obligatoria: solo contadores (nunca teclas, textos ni contenido de archivos), actualizar la política de privacidad, consentimiento y «borrar mi red». La red solo informa a la persona: nunca decide acceso ni seguridad.
- Pruebas: dos cuentas no se mezclan; borrar elimina el estado; cuenta nueva arranca del modelo global.
- **Decisión pendiente:** ¿9 o 10 nodos? El dibujo actual tiene 9 (N0–N8); un décimo obliga a redibujar el grafo y recalcular caras. Recomendación: mantener 9 (N8 sigue siendo la salida). **Decisión pendiente:** lista final de enfoques y qué mide cada nodo (si no se indica, se usan los 8 anteriores con esquemas razonables).

### 1.4 Fase 2 · Matemática (ideas de libros)
1. **Cálculo exterior discreto / Hodge:** nodos = 0-formas, aristas = 1-formas, caras = 2-formas; operadores de borde ∂₁ (9×16) y ∂₂ (8×16) con ∂₁∂₂ = 0. Poner **flujos en las aristas** (transiciones entre acciones) y usar el teorema de Stokes discreto: la circulación alrededor de cada cara es el rotacional. Descomposición de Hodge: gradiente / rotacional / armónica. Las 8 caras son una base del espacio de ciclos (E−V+1 = 8).
2. **Redes topológicas** (complejos simpliciales y celulares): paso de mensajes entre nodos, aristas y caras.
3. **Funciones aprendibles en las aristas (estilo KAN)** en lugar de la regla del trapecio fija.
4. **Leyes de Kirchhoff** como restricción de conservación en embudos del negocio (registro → entrada → Pro).
5. **Estadística honesta:** calibración, incertidumbre (Laplace o predicción conforme), optimizador con curvatura (gradiente natural), información de Fisher para saber qué nodos importan, regularización.
6. Entrenar **fuera de línea con datos reales** y publicar pesos versionados, en vez de aprender solo en vivo.
7. Limpiar el parámetro muerto de `N8`.

### 1.5 Fase 3 · Paquete digital `.hcnet`
- **Formato:** archivo firmado con ML-DSA-87 (como el acceso de administrador) con topología, esquema de entradas, pesos opcionales, versión, autor y licencia. Se verifica la firma antes de cargar. Es **solo datos**: el motor es fijo, un paquete no ejecuta código.
- **Especificación abierta** con **vectores de prueba** (entradas fijas → salidas esperadas) para que todas las implementaciones coincidan.
- **Implementaciones intercambiables sin dependencias:** PHP (la actual), JavaScript/WASM (navegador y escritorio de Windows), Python (investigación).
- Validación estricta al cargar: tamaño máximo (p. ej. 64 nodos), topología plana, comprobación de Euler.

### 1.6 Fase 4 · Constructor visual de redes con `n` nodos
- En el admin y luego para usuarios: dibujar un grafo plano (o generarlo), detectar caras, comprobar V−E+F = 2, asignar nodos a variables y exportar `.hcnet`.
- Cuentas de tamaño: con `n` nodos un grafo plano triangulado tiene `3n−6` aristas y `2n−5` caras interiores; los parámetros útiles son `n + F + 1` (menos las entradas que no se usen).
- Honestidad: ninguna ficha promete capacidad de predicción; más nodos no es mejor sin datos.

### 1.7 Fase 5 · Biblioteca y marketplace
1. **Biblioteca propia:** plantillas oficiales publicadas por Hashcod (por perfil), gratis o incluidas en Pro.
2. **Marketplace cerrado:** vendedores aprobados por el administrador y cobro verificado automáticamente.
3. **Marketplace abierto:** solo si lo anterior funciona y lo legal está resuelto.
- Requisitos que no son de la red: cobro automático y pagos a vendedores con proveedor de pagos, impuestos y términos para vendedores, propiedad intelectual, moderación de fichas y reseñas, soporte y reembolsos.
- Paquetes de terceros: solo datos, tamaño acotado, firmados y revisados; sin datos privados dentro.

### 1.8 Nombre y nomenclatura: HIN
La mini red neuronal se llama **HIN** (Hashcod Integral Net). El nombre completo de cada red lleva sus cualidades, p. ej. propuesta del propietario: `HIN N10 0.8mrn 2Ymrn`.

- **Pendiente de confirmar** qué significan `0.8` y `2Y` (no se asumen). `mrn` = «mini red neuronal». `N10` se interpreta como **10 nodos** (N0–N9), lo que resolvería la decisión de 9 o 10 nodos de 1.3: confirmar. La red actual sería `N9`.
- **Propuesta de forma canónica** (sin espacios, apta para archivos y rutas; el nombre de pantalla puede llevar espacios y puntos medios): `HIN-N<nodos>-F<caras>-<perfil>-v<versión>`. Ejemplos: `HIN-N9-F8-base-v1` (la actual), `HIN-N10-F9-prog-v1`.
- Solo cualidades **estructurales y verificables** van en el nombre: nodos (`N`), aristas/caras (`E`/`F`, se pueden calcular y comprobar con Euler), perfil, versión. Un número de **calidad** (p. ej. acierto o AUC) **no** va en el nombre: es una afirmación que cambia con los datos y vendería una promesa. Va en los metadatos firmados del `.hcnet` con cómo se midió (conjunto de prueba, tamaño, fecha).
- El nombre se **deriva** del contenido del paquete y se valida al cargarlo (si el nombre dice N10 y el grafo tiene otro número de nodos, se rechaza).

---

## 2. Acceso de agentes de IA

Construido: pestaña «IA» en el login, Negocio › Solicitudes de IA, aprobación del administrador que da Pro (`ADMIN_KEY.md`). Pendiente:
- **Cobro automático** con webhook firmado del proveedor de pago (verifica firma, importe y cuenta; escribe `hashcod_pro`). Elegir proveedor (Stripe, PayPal u otro).
- **Credencial de agente** (solo su hash en servidor, vencimiento, límites de uso, revocable desde el admin) como alternativa a contraseña.
- **Puerta obligatoria:** hoy el mes gratis sigue abierto a cualquier cuenta; la aprobación da Pro pero no es requisito de entrada. Opción: que las cuentas marcadas como IA no usen la plataforma hasta ser aprobadas.
- Guardar solicitudes de IA y auditoría en Supabase en lugar de `data_storage` (si Railway no conserva el disco se pierden al redesplegar).
- Pagos de agentes sin humano (tarjeta virtual con límite o protocolo HTTP 402/x402): más adelante.

## 3. Admin: pendientes

- **Negocio › Suscripciones:** el desbloqueo de almacenamiento (`storage_inspect/storage_issue`) estaba en el botón «Administrar pagos» de usuarios y no se pasó a la pestaña Pagos del admin; hoy no es accesible. «Pedidos» se sustituyó por «Solicitudes de IA».
- **Seguridad:** secciones «Entradas de administrador» y «Registro de actividad» (hoy «pronto»); visor del registro de auditoría.
- **Más funciones de Suscripciones** que el propietario indicará.
- **«Entrar a la cuenta»** (suplantar cuenta de usuario): botón desactivado; necesita autorización expresa del propietario y revisión de seguridad antes de implementarlo.
- Código sin uso: `SubscriptionAdmin.jsx` ya no se muestra a los usuarios; se conserva porque `test_storage_unlock_ui.js` lo carga.

## 4. Otros productos (el marketplace está en 1.7)

- **TV / IPTV:** descartado. El repositorio IPTV-CN/IPTV tiene unos 61 canales abandonados desde 2022 y apunta a servidores internos de un operador, sin permiso de retransmisión. Si se retoma: reproductor «sala de estar» con HLS.js y un catálogo propio de canales con permiso.

## 5. Acciones del propietario (no las puede hacer el agente)

1. Generar claves ML-DSA-87 con la herramienta de firma (`tools/hashcod-admin-signer/`) y poner `HASHCOD_ADMIN_PUBKEY_B64` en Railway.
2. Borrar variables obsoletas de Railway: `HASHCOD_ADMIN_VOICE`, `HASHCOD_ADMIN_VOICEPRINT`, `HASHCOD_ADMIN_KEY_SHA256`, `DILITHIUM5_ADMIN_SIGNATURE`, si existen.
3. Rotar la clave estática que se pegó en el chat (se considera expuesta).
4. Comprobar el despliegue en Railway de lo último y probar la entrada real de administrador.
5. Para Pro por cuenta: `HASHCOD_REQUIRE_LOGIN=1` y la clave de servicio de Supabase en Railway.
6. Opcional: `HASHCOD_NEURAL_WEBHOOK_SECRET` (Railway) y `NEURAL_WEBHOOK_SECRET` (GitHub Actions, el mismo valor).
7. Decidir: autorización de «Entrar a la cuenta»; 9 o 10 nodos; enfoques de la red por usuario; proveedor de pagos.

## 6. Notas de evaluación (para no contradecirse)

Dos notas separadas, siempre las dos: **ingeniería y seguridad ≈ 9/10** (el 9,5 anterior medía solo esto; se baja medio punto por lo no observado en producción) y **operación y negocio ≈ 6/10** (cobro manual, datos en archivos, configuración pendiente). Una sola nota honesta hoy: ≈ 8/10.
