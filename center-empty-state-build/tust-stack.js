export const TUST_MAX_FILES = 58;
export const TUST_MAX_BYTES = 80000;

// Copy only explicitly selected, ready panes. No originals/history or unselected code enter a stack.
export function snapshotTust(panes, selectedIds) {
  if (!Array.isArray(selectedIds) || !selectedIds.length) throw new Error('Selecciona al menos un bloque para compartir Tust.');
  if (selectedIds.length > TUST_MAX_FILES || new Set(selectedIds).size !== selectedIds.length) throw new Error('Tust admite hasta 58 bloques diferentes.');
  let bytes = 0;
  const encoder = new TextEncoder();
  const files = selectedIds.map(id => {
    const pane = panes.find(item => item.id === id);
    if (!pane || pane.ready === false) throw new Error('Hay un bloque seleccionado que no está disponible. Vuelve a mostrarlo o quítalo de Tust.');
    if (typeof pane.code !== 'string' || typeof pane.filename !== 'string' || !pane.filename) throw new Error('No se pudo preparar uno de los bloques de Tust.');
    bytes += encoder.encode(pane.code).byteLength;
    if (bytes > TUST_MAX_BYTES) throw new Error('La pila supera el límite de 80.000 bytes de código. Quita bloques o reduce su contenido.');
    return Object.freeze({ id: pane.id, filename: pane.filename, label: pane.label, lang: pane.lang, code: pane.code });
  });
  return Object.freeze({ files: Object.freeze(files), bytes });
}
