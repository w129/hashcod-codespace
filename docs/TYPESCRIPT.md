# Front en TypeScript

Las vistas React de la pantalla de inicio (`center-empty-state-build/`) están en TypeScript (`.tsx`). Se pasaron de
`.jsx` sin cambiar lo que se ve: esbuild compila los `.tsx` igual que antes los `.jsx`, la hoja de estilos
`center-empty-state.bundle.css` sale idéntica byte a byte y el JavaScript solo difiere en importaciones de React sin uso
que `verbatimModuleSyntax` conserva (no cambian nada en el navegador).

- `tsconfig.json`: solo para comprobar tipos (`noEmit`); esbuild sigue compilando. `verbatimModuleSyntax` hace que
  esbuild no quite importaciones como en TypeScript clásico, así ningún módulo deja de ejecutarse.
- `global.d.ts`: tipos de las hojas de estilo, del JSON importado y de las propiedades compartidas en `window`.
- `npm run typecheck`: corre `tsc` con un presupuesto de errores por archivo (`typecheck-budget.json`). Falla si un
  archivo tiene más errores que su presupuesto; cuando bajan, `npm run typecheck -- --update` guarda el nuevo número.
  El objetivo es dejar el presupuesto vacío y pasar a `strict`.
- El workflow `Front TypeScript` corre la comprobación de tipos y el build en cada PR que toca el front.

Para añadir tipos a una vista basta con anotar props, estados y referencias: los tipos se borran al compilar y el
bundle no cambia.
