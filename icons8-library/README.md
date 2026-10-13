# Biblioteca Icons8 (solo repositorio privado)

Extracción completa de Icons8 hecha con el plan GitHub Students (activo hasta el 30 oct 2026).

- **Iconos:** estilo iOS relleno, por categoría de Icons8 (`ios-filled/{48,96,svg}/<categoria>/<nombre>`). PNG de 48 y 96 px, y SVG vectorizado desde 1600 px. Lista completa en `icons.json`.
- **Iconos a color:** estilo Color de Icons8 (`color/{48,96,512}/<categoria>/<nombre>.png`), solo PNG: el SVG original no es público y trazarlo pierde los colores. Lista en `icons-color.json`.
- **Ilustraciones:** SVG originales de Icons8, estilo Notion Line Art (`illustrations/notion-line-art/`).

## No se publica

Esta carpeta **no se sirve en hashcodcodespace.dev** (`.dockerignore`) y **no entra en el instalador de escritorio** (`desktop-release.yml`). Es material de diseño, no parte de la plataforma. Para usar un icono en la app, cópialo a `assets/icons/icons8/` (mismo formato), que es lo único que llega a los usuarios.

Este repositorio debe seguir **privado** mientras contenga esta carpeta.

## Licencia

Ver `LICENSE-ICONS8.md`. Los recursos son de Icons8 y se rigen por su licencia; no son propiedad de DIKTATCART. Quien los use fuera de la plataforma lo hace bajo su responsabilidad.

## Regenerar o ampliar

```bash
cd tools/icons8 && npm ci
node harvest.mjs lista.txt                    # nombres por categoría (búsqueda pública de Icons8)
node fetch.mjs lista.txt --out icons8-library # PNG 48/96 + SVG; si se corta, repetir: reanuda
node harvest.mjs color.txt --style color
node fetch.mjs color.txt --style color --raster --out icons8-library  # PNG 48/96/512
```

Las ilustraciones se bajan con el MCP de Icons8 (`search_illustrations` + `get_illustration_svg`, máximo 100 por hora y 1,000 por día).
