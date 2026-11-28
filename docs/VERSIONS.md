# Control de versiones

La versión de Hashcod Codespace está en `version.json` (hoy **200.10.9**) y se ve arriba a la derecha de la página de comienzo.
Al pulsarla sale la tarjeta con la versión, su fecha, los cambios y las versiones anteriores. La insignia es una adaptación del
ReleaseBadge de jalco-ui (variante «outline» y disposición «card»).

## Subir la versión con cada cambio

Cada cambio que llega a `main` sube la versión antes del merge:

```
python3 scripts/release-version.py fix "Título" "Qué cambió" ["Otro cambio" ...]
```

| Tipo | Cuándo | Ejemplo |
| --- | --- | --- |
| `fix` | arreglos y ajustes | 200.10.9 → 200.10.10 |
| `feature` | una función nueva | 200.10.9 → 200.11.0 |
| `major` | solo cuando lo pide el dueño | 200.10.9 → 201.0.0 |

`--pre` la marca como prueba previa (insignia «pre»). `show` imprime la versión actual. El historial guarda las últimas 50.

## Cómo llega a la página

`platform-version-lib.php` lee `version.json` (solo campos acotados) y `mldsa-access.php` lo deja en la página como datos JSON
(`<script type="application/json" id="hashcodRelease">`, no se ejecuta). `components/platform-intro.js` dibuja la insignia.
Un `version.json` roto no rompe la página: solo oculta la insignia.

Prueba: `node tests/e2e/test_release_badge_browser.js`.

A la izquierda de la versión va el ticker de HSC (icono de la plataforma, «HSC», 234.06 y el alza «$34.02» en verde), adaptado del
Ticker de Kibo UI. Son valores fijos que muestra la página; no vienen de ningún mercado.
