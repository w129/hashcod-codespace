import { useEffect, useRef, useState } from 'react';
import { MODERN_LANGUAGES } from './hatch-modern-languages.js';

const defaults = () => Object.fromEntries(MODERN_LANGUAGES.map(item => [item.id, item.code]));
const key = (owner, language) => `hashcod.command.modern.v1.${owner}.${language}`;
const maxBytes = 64 * 1024;
export default function useModernLanguageDrafts(open) {
  const [values, setValues] = useState(defaults), [ready, setReady] = useState(false), [notice, setNotice] = useState('');
  const owner = useRef(null), memory = useRef(new Map()), unsaved = useRef(new Set());
  useEffect(() => {
    if (!open) return;
    let live = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    owner.current = null; setReady(false); setValues(defaults());
    (async () => {
      try {
        const response = await fetch('/api/platform-auth?action=session', { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok || data?.ok !== true) throw new Error('identity');
        const scope = data.signedIn === true && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(data.userId || '') ? data.userId.toLowerCase()
          : data.required === false && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) ? 'local-device' : null;
        if (!live) return;
        const cacheKey = scope || 'unverified';
        const next = memory.current.get(cacheKey) || defaults();
        if (scope && !memory.current.has(cacheKey)) try {
          for (const item of MODERN_LANGUAGES) {
            const saved = localStorage.getItem(key(scope, item.id));
            if (saved !== null && new TextEncoder().encode(saved).length <= maxBytes) next[item.id] = saved;
          }
        } catch { unsaved.current.add(cacheKey); }
        owner.current = scope; memory.current.set(cacheKey, next); setValues(next);
        setNotice(unsaved.current.has(cacheKey) ? 'Hay cambios solo en memoria. Descarga el código para conservarlo al cerrar la página.' : scope ? 'Borradores guardados en este navegador para tu cuenta. Ejecutar prepara un comando Bash/WSL; requiere el compilador instalado.' : 'Edición temporal: descarga tu código para conservarlo. La ejecución requiere tu compilador local.');
      } catch {
        if (live) {
          owner.current = null; setValues(memory.current.get('unverified') || defaults());
          setNotice('No se pudo comprobar la cuenta. Tus borradores anteriores siguen en memoria; vuelve a abrir con conexión. Puedes editar y descargar un borrador temporal.');
        }
      } finally { clearTimeout(timer); if (live) setReady(true); }
    })();
    return () => { live = false; clearTimeout(timer); controller.abort(); owner.current = null; };
  }, [open]);
  function set(language, code) {
    if (!ready) throw new Error('Espera a que se carguen los borradores de los nuevos lenguajes.');
    const scope = owner.current, cacheKey = scope || 'unverified';
    memory.current.set(cacheKey, { ...(memory.current.get(cacheKey) || defaults()), [language]: code });
    setValues(current => ({ ...current, [language]: code }));
    if (scope) try {
      if (new TextEncoder().encode(code).length > maxBytes) throw new Error('size');
      localStorage.setItem(key(scope, language), code);
    } catch {
      unsaved.current.add(cacheKey);
      setNotice('El navegador no pudo guardar este cambio. Se conserva en memoria; descarga el código para conservarlo al cerrar la página.');
    }
  }
  return { values, set, ready, notice };
}
