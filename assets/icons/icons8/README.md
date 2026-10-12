# Iconos Icons8 (iOS relleno)

78 iconos PNG del estilo **iOS Filled** de [Icons8](https://icons8.com), en 48 px (interfaz) y 96 px (pantallas de alta densidad).

**Atribución obligatoria:** `Icons by Icons8` con enlace a https://icons8.com, visible en la plataforma (footer o créditos).

## Estructura

```
ios-filled/
  48/<area>/<nombre>.png
  96/<area>/<nombre>.png
icons.json   ← lista de todos los iconos con sus rutas
```

Áreas: `criptografia`, `identidad`, `desarrollo`, `ia-comercio`.

## Uso

```html
<img src="/assets/icons/icons8/ios-filled/48/criptografia/key.png"
     srcset="/assets/icons/icons8/ios-filled/96/criptografia/key.png 2x"
     width="24" height="24" alt="Llave">
```

Los iconos son negros sobre fondo transparente. En tema oscuro, invierte el color con CSS:

```css
@media (prefers-color-scheme: dark) { .icon8 { filter: invert(1); } }
```

## Reglas de licencia

- Solo iconos que la plataforma usa. Este repo es público: no agregar packs ni la biblioteca completa.
- No redistribuir estos archivos como set de iconos ni incluirlos en Reicon o en productos de forAuth™.
- Mantener la atribución aunque el plan de Icons8 haya vencido.
