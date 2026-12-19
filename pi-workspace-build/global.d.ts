// Tipos globales del proyecto (pi-workspace-build). Solo tipos: esbuild los borra y no cambian el bundle.

// Hojas de estilo importadas desde los componentes (esbuild las junta en center-empty-state.bundle.css).
declare module '*.module.css' {
  const classes: { readonly [name: string]: string };
  export default classes;
}
declare module '*.css';

// Imágenes importadas por esbuild (loader file): la URL del archivo.
declare module '*.png' { const url: string; export default url; }
declare module '*.gif' { const url: string; export default url; }
declare module '*.svg' { const url: string; export default url; }
declare module '*.webp' { const url: string; export default url; }

// JSON importado tal cual por esbuild.
declare module '*.json' {
  const value: any;
  export default value;
}

// La plataforma comparte estado entre islas y scripts clásicos por propiedades de window (hashcod*, L8_*, etc.).
interface Window {
  [key: string]: any;
}
