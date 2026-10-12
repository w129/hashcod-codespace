# Iconos Icons8 (iOS relleno)

297 iconos del estilo **iOS Filled** de [Icons8](https://icons8.com): PNG en 48 y 96 px, y **SVG** vectorizado de cada uno (color `currentColor`, escala a cualquier tamaño).

**Atribución obligatoria:** `Icons by Icons8` con enlace a https://icons8.com, visible en la plataforma (footer o créditos).

## Estructura

```
ios-filled/
  48/<area>/<nombre>.png
  96/<area>/<nombre>.png
  svg/<area>/<nombre>.svg
icons.json   ← lista de todos los iconos con sus rutas
```

Áreas: `interfaz`, `criptografia`, `identidad`, `desarrollo`, `ia-comercio`, `marca-redes`, `archivos` y `ciencias-*` (matemáticas, física, química, biología, tierra-espacio, computación, ingeniería, sociales).

Ilustraciones originales en SVG (estilo Notion Line Art): `assets/illustrations/icons8/`.

## Uso

SVG (recomendado): escala sin perder calidad. Con `<img>` se ve negro:

```html
<img src="/assets/icons/icons8/ios-filled/svg/criptografia/key.svg" width="24" height="24" alt="Llave">
```

Para que el SVG herede el color, cárgalo inline o como máscara CSS:

```css
.i-key { width:24px; height:24px; background:currentColor;
  -webkit-mask:url(/assets/icons/icons8/ios-filled/svg/criptografia/key.svg) center/contain no-repeat;
          mask:url(/assets/icons/icons8/ios-filled/svg/criptografia/key.svg) center/contain no-repeat; }
```

PNG:

```html
<img src="/assets/icons/icons8/ios-filled/48/criptografia/key.png"
     srcset="/assets/icons/icons8/ios-filled/96/criptografia/key.png 2x"
     width="24" height="24" alt="Llave">
```

Los PNG son negros sobre fondo transparente. En tema oscuro, invierte el color con CSS:

```css
@media (prefers-color-scheme: dark) { .icon8 { filter: invert(1); } }
```

## Reglas de licencia

- Solo iconos que la plataforma usa. Este repo es público: no agregar packs ni la biblioteca completa.
- No redistribuir estos archivos como set de iconos ni incluirlos en Reicon o en productos de forAuth™.
- Mantener la atribución aunque el plan de Icons8 haya vencido.

## Agregar más iconos

El extractor está en `tools/icons8/`. Descarga PNG 48/96 y genera el SVG de cada icono.

1. Busca el nombre exacto (commonName) con el MCP de Icons8 (`search_icons`, platform `ios_filled`) o en icons8.com.
2. Escribe una lista, una línea por icono: `<area> <nombre>` (ej.: `ciencias-fisica atom`).
3. Ejecuta:

```bash
cd tools/icons8 && npm ci
node fetch.mjs lista.txt
```

Los nombres que no existan en el estilo salen al final como fallidos; búscalos de nuevo con el MCP y repite solo esos.
