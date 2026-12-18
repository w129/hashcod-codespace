# Servidor en Rust delante de PHP (`rust-gateway/`)

Parte de la migración por rendimiento y costo (docs/PERFORMANCE.md): el backend pasa de PHP a Rust ruta por ruta, sin cambiar
lo que se ve ni lo que responde cada ruta.

## Cómo funciona

```
Caddy :PORT ──► hashcod-gateway 127.0.0.1:8002 (Rust) ──► php -S 127.0.0.1:8001
                     │
                     └─ rutas ya migradas: las responde Rust (src/routes.rs)
```

- Caddy manda al gateway lo que antes mandaba a PHP en su bloque general. Si el gateway no acepta la conexión, Caddy prueba PHP
  directamente (`lb_policy first`): solo cambia de destino cuando la conexión falla, antes de enviar nada, así que ninguna
  petición se ejecuta dos veces y una caída del gateway nunca deja la plataforma sin servicio.
- Lo que no está migrado pasa a PHP sin cambios: método, ruta, consulta, cabeceras (incluido `Host` y las `X-L8-Railway-*` que
  pone Caddy) y cuerpo, en flujo en ambos sentidos. Solo se quitan las cabeceras de un salto (`Connection`, `Transfer-Encoding`…).
- PHP sigue viendo la conexión desde 127.0.0.1, como antes.
- `HASHCOD_GATEWAY=0` en Railway lo apaga (todo va a PHP como antes).

## Medido (local)

- Respuestas idénticas con y sin gateway en `/`, `/index.php`, `/l8/`, rutas 404, `/api/*` con 403, archivos estáticos, `POST`
  con cuerpo y `HEAD` (salvo los valores que PHP genera en cada petición: nonce de la CSP e identificador de petición).
- Costo: unos 0,6 ms por petición en el p50 y unos 4 MB de memoria.

## Migrar una ruta

1. Escribir la respuesta en `src/routes.rs`.
2. Añadir una prueba que compare su respuesta con la de PHP para las mismas peticiones (estado, cabeceras y cuerpo).
3. `cargo test --release` (también corre al construir la imagen).

Primer paso (este): el gateway delante de PHP, sin rutas propias todavía.
