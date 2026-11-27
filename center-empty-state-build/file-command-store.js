// Archivos de Files visibles para Hashcod Command: FileVault publica su lista y las fichas de comando y «hashcod ver» la leen.
// Solo metadatos (id, nombre, tipo, tamaño, fecha); el contenido se pide al ejecutar el comando, con el código del archivo.
const listeners = new Set();
let files = Object.freeze([]);

export function publishFiles(list) {
  files = Object.freeze((Array.isArray(list) ? list : []).filter(file => file && typeof file.name === 'string' && file.name));
  for (const listener of listeners) listener(files);
}
export const getFiles = () => files;
export function subscribeFiles(listener) { listeners.add(listener); return () => listeners.delete(listener); }

/** El comando que abre un archivo: `hashcod ver "nombre"` (el nombre va como texto JSON, así admite comillas y barras). */
export const fileCommand = name => `hashcod ver ${JSON.stringify(String(name))}`;

/** El archivo más reciente con ese nombre exacto (en Files puede haber dos con el mismo nombre). */
export function findFile(name) {
  const matches = files.filter(file => file.name === name);
  return matches.sort((a, b) => new Date(b.uploadedAt ?? 0).getTime() - new Date(a.uploadedAt ?? 0).getTime())[0] || null;
}
