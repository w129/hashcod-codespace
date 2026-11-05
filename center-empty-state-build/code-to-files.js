// Hand a snapshot to the existing protected Files upload flow. Acceptance is not a saved-file receipt:
// the person still completes the normal platform-code/uploader setup, and may cancel it.
export function sendCodeToFiles({ code, filename }, target = window) {
  if (typeof code !== 'string' || typeof filename !== 'string' || !filename || filename.length > 255 || /[\\/\u0000-\u001f]/.test(filename)) {
    throw new Error('No se pudo preparar este bloque como archivo.');
  }
  const file = new File([code], filename, { type: 'text/plain;charset=utf-8' });
  const detail = { file, source: 'hatch-code', accepted: false, reason: '' };
  target.dispatchEvent(new CustomEvent('hashcod:files-upload', { detail }));
  if (!detail.accepted) throw new Error(detail.reason || 'Files no está disponible ahora. Vuelve a intentarlo desde la plataforma.');
  return file;
}
