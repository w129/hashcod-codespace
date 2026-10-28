// Only the platform's wrapper can be mounted, never a server-supplied arbitrary URL.
export function openDesignSession(data, currentOrigin) {
  const invalid = () => new Error('No se pudo abrir una sesión segura de OpenDesign.');
  if (!data || data.ok !== true || data.configured !== true || typeof data.url !== 'string' || typeof data.src !== 'string') throw new Error('No se pudo abrir una sesión segura de OpenDesign.');
  let instance, frame;
  try { instance = new URL(data.url); frame = new URL(data.src, currentOrigin); }
  catch { throw invalid(); }
  if (instance.protocol !== 'https:' || instance.username || instance.password || instance.pathname !== '/' || instance.search || instance.hash || instance.origin !== data.url
    || !data.src.startsWith('/apps/open-design/?') || frame.origin !== currentOrigin || frame.pathname !== '/apps/open-design/' || frame.hash
    || [...frame.searchParams.keys()].length !== 1 || frame.searchParams.get('origin') !== instance.origin) throw invalid();
  return { url: instance.origin, src: frame.pathname + frame.search };
}
