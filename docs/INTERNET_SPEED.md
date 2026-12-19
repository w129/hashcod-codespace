# Velocidad de internet (al lado de «Inicio»)

A la derecha de «Inicio · Suscripción» se ve la velocidad de internet de la persona: una gráfica pequeña con la velocidad
instantánea de la última medición, el valor y la tendencia frente a sus mediciones anteriores. Al pulsarla sale el detalle:
bajada, subida, latencia, cómo se siente esa velocidad, las últimas 14 mediciones en barras y «Medir de nuevo».

## Cómo se mide (de verdad)

Contra el servidor de la plataforma, como fast.com con los servidores de Netflix (`lib/internet-speed.js` → `/api/speedtest`):

1. **Latencia:** 5 peticiones mínimas; la primera abre la conexión y no cuenta; se toma la mediana.
2. **Bajada:** tandas de bytes aleatorios que crecen (1 MB, ×3…) hasta que una dure 1,5 s o se lleven ~4 s en total (máximo
   24 MB por tanda). Cuenta desde el primer byte. La gráfica son las velocidades instantáneas cada 150 ms.
3. **Subida:** bytes aleatorios proporcionales a la bajada (1–8 MB).

`speedtest-api.php` entrega bytes de `random_bytes` sin caché ni compresión (`Content-Encoding: identity`, así Caddy no los
comprime) y descarta la subida; no guarda nada. En Railway, las bajadas y subidas las sirve el servidor en Rust (`rust-gateway/src/routes/speedtest.rs`) después de que `speedtest-api.php` acepte la petición, para no ocupar PHP mientras viajan los bytes (docs/RUST_GATEWAY.md). Límite: 40 peticiones por minuto (una medición usa ~10).

Mide sola al entrar si no hay una medición de la última media hora; si no, muestra la última sin gastar datos. El historial
(últimas 30) queda solo en el navegador (`localStorage`). Sin red, dice «Sin conexión».

Diseño: adaptación del DownloadSparkline de jalco-ui (créditos en `THIRD_PARTY_NOTICES.md`).
Prueba: `node tests/e2e/test_internet_speed_browser.js`.
