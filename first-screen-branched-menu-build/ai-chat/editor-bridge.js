// Puente entre el chat de IA y el editor de código de la página de comienzo (los dos viven en este mismo paquete): el editor se
// registra al montarse y el agente usa sus archivos de verdad (los mismos que ves en sus pestañas), con su estado y su guardado.
let api = null;
export function registerEditor(next) { api = next; return () => { if (api === next) api = null; }; }
export const editorReady = () => Boolean(api);
export function editor() {
  if (!api) throw new Error('El editor de skills no está abierto en esta página.');
  return api;
}
