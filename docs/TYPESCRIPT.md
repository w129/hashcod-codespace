# Front en TypeScript

Las vistas React de los proyectos del front están en TypeScript (`.tsx`): la pantalla de inicio
(`center-empty-state-build/`), la primera pantalla y el editor (`first-screen-branched-menu-build/`), el espacio Pi
(`pi-workspace-build/`), el constructor (`builder-build/`), OCR (`ocr-build/`), el menú de la Toolbook
(`toolbook-branched-menu-build/`), la puerta de acceso (`code-access-build/`), la carpeta Rare UI (`rare-folder-build/`) y
la bóveda de archivos (`file-vault-totp-build/`). Se pasaron de
`.jsx` sin cambiar lo que se ve: esbuild compila los `.tsx` igual que antes los `.jsx`, la hoja de estilos
`center-empty-state.bundle.css` sale idéntica byte a byte y el JavaScript solo difiere en importaciones de React sin uso
que `verbatimModuleSyntax` conserva (no cambian nada en el navegador).

Cada proyecto tiene sus propios `tsconfig.json`, `global.d.ts` y `typecheck-budget.json`. `rare-folder-build` y
`file-vault-totp-build` compilan JSX clásico (`React.createElement`), por eso su tsconfig dice `"jsx": "react"`.

- `tsconfig.json`: solo para comprobar tipos (`noEmit`); esbuild sigue compilando. `verbatimModuleSyntax` hace que
  esbuild no quite importaciones como en TypeScript clásico, así ningún módulo deja de ejecutarse.
- `global.d.ts`: tipos de las hojas de estilo, del JSON importado y de las propiedades compartidas en `window`.
- `npm run typecheck` (`scripts/typecheck-budget.cjs`): corre `tsc` con un presupuesto de errores por archivo (`typecheck-budget.json`). Falla si un
  archivo tiene más errores que su presupuesto; cuando bajan, `npm run typecheck -- --update` guarda el nuevo número.
  Desde la versión 200.82.1 los presupuestos están vacíos (solo queda 1 error en un archivo de terceros de
  `pi-workspace-build/vendor/`), así que cualquier error de tipos nuevo hace fallar la comprobación. El siguiente
  paso posible es `strict`.
- El workflow `Front TypeScript` corre la comprobación de tipos y el build de cada proyecto en cada PR que lo toca
  (la primera pantalla solo comprueba tipos: su build descarga el modelo del traductor y ya lo construye la imagen).

Para añadir tipos a una vista basta con anotar props, estados y referencias: los tipos se borran al compilar y el
bundle no cambia.

Algunas pruebas recortan funciones de un `.tsx` y las ejecutan como JavaScript (`new Function`, `vm`). Antes de
ejecutarlas les quitan los tipos con `module.stripTypeScriptTypes` de Node 22.13+ (o con esbuild si no está). Los tipos
cambian los nombres cortos que elige el minificador de esbuild, así que el bundle minificado no sale idéntico byte a byte
aunque el código sea el mismo: para comprobar que nada cambió se compara la salida sin minificar.
