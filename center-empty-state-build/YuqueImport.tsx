import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, FolderOpen, Upload, X } from 'lucide-react';
import { prepareYuqueImport } from './yuque-import.js';
import './yuque-import.css';

export default function YuqueImport({ disabled, ready, onImport }) {
  const [expanded, setExpanded] = useState(false), [loading, setLoading] = useState(false);
  const [batch, setBatch] = useState(null), [selected, setSelected] = useState(new Set()), [error, setError] = useState('');
  const folder = useRef(null), files = useRef(null), contentRef = useRef(null), previewRef = useRef(null), generation = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => { if (!ready) clear(); }, [ready]);
  useEffect(() => { if (batch && contentRef.current && previewRef.current) contentRef.current.scrollTop = previewRef.current.offsetTop - contentRef.current.offsetTop; }, [batch]);
  function clear() { generation.current++; setBatch(null); setSelected(new Set()); setError(''); setLoading(false); }
  async function prepare(list) {
    if (!list?.length || disabled || loading) return;
    const version = ++generation.current;
    setLoading(true); setError(''); setBatch(null); setSelected(new Set());
    try {
      const result = await prepareYuqueImport(Array.from(list));
      if (!mounted.current || generation.current !== version) return;
      setBatch(result); setSelected(new Set(result.documents.map(item => item.path)));
    } catch (cause) { if (mounted.current && generation.current === version) setError(cause.message || 'No se pudo leer la exportación.'); }
    finally { if (mounted.current && generation.current === version) setLoading(false); }
  }
  async function commit() {
    if (disabled || loading || !batch || !selected.size) return;
    if (await onImport(batch.documents.filter(item => selected.has(item.path)))) { if (mounted.current) clear(); }
  }
  return <section className="hmdy-root" aria-label="Importación de Yuque">
    <button type="button" className="hmdy-toggle" aria-expanded={expanded} aria-controls="hmdy-content" disabled={disabled} onClick={() => setExpanded(value => !value)}><BookOpen size={16} /><span>Importar biblioteca de Yuque</span><ChevronDown size={15} /></button>
    {expanded && <div id="hmdy-content" className="hmdy-content" ref={contentRef}>
      <div className="hmdy-heading"><div><strong>De Yuque a tu biblioteca</strong><p>Revisa los documentos exportados y guarda los que elijas en este navegador.</p></div><button type="button" aria-label="Cerrar importación de Yuque" className="hmd-icon-button" onClick={() => { clear(); setExpanded(false); }} disabled={disabled}><X size={16} /></button></div>
      <details className="hmdy-guide"><summary>Cómo obtener la carpeta con yuque-exporter</summary><ol><li>En tu equipo, configura tu token de Yuque en la variable de entorno <code>YUQUE_TOKEN</code>.</li><li>Con Node.js instalado, ejecuta el exportador original: <code>npx --yes yuque-exporter@1.0.1</code></li><li>Selecciona aquí la carpeta <code>storage</code> generada por el exportador.</li></ol><a href="https://github.com/atian25/yuque-exporter" target="_blank" rel="noopener noreferrer">Ver repositorio y documentación</a><p>La plataforma no solicita tu token ni se conecta a tu cuenta de Yuque.</p></details>
      <div className="hmdy-actions"><button type="button" disabled={disabled || loading} onClick={() => folder.current?.click()}><FolderOpen size={15} />Elegir carpeta exportada</button><button type="button" disabled={disabled || loading} onClick={() => files.current?.click()}><Upload size={15} />Elegir archivos Markdown</button></div>
      <input type="file" ref={folder} hidden webkitdirectory="" multiple onChange={event => { prepare(event.target.files); event.target.value = ''; }} />
      <input type="file" ref={files} hidden multiple accept=".md,.markdown" onChange={event => { prepare(event.target.files); event.target.value = ''; }} />
      <p className="hmdy-note">Hasta 200 documentos, 1 MB por documento y 16 MB por lote. Se conservan el texto y los metadatos originales. Las imágenes, adjuntos y enlaces relativos no se importan como recursos navegables.</p>
      {loading && <p role="status">Leyendo documentos… <button type="button" onClick={clear}>Cancelar</button></p>}
      {error && <p className="hmdy-error" role="alert">{error}</p>}
      {batch && <div className="hmdy-preview" ref={previewRef}><div className="hmdy-selection"><strong>{selected.size} de {batch.documents.length} seleccionados</strong><button type="button" disabled={disabled} onClick={() => setSelected(selected.size === batch.documents.length ? new Set() : new Set(batch.documents.map(item => item.path)))}>{selected.size === batch.documents.length ? 'Desmarcar todos' : 'Seleccionar todos'}</button></div>
        {batch.skipped > 0 && <p className="hmdy-note">{batch.skipped} archivos omitidos: metadatos internos, recursos u otros formatos.</p>}
        {batch.warnings.map((warning, index) => <p className="hmdy-note" key={index}>{warning}</p>)}
        <ul className="hmdy-documents" aria-label="Documentos para importar">{batch.documents.map(item => <li key={item.path}><label><input type="checkbox" checked={selected.has(item.path)} disabled={disabled} onChange={event => setSelected(current => { const next = new Set(current); if (event.target.checked) next.add(item.path); else next.delete(item.path); return next; })} /><span><strong>{item.title}</strong><small>{item.path}</small>{item.sourceUrl && <small>Origen: {item.sourceUrl}</small>}</span></label></li>)}</ul>
        <div className="hmdy-actions"><button type="button" className="hmd-primary" disabled={disabled || loading || !selected.size} onClick={commit}>Importar {selected.size} documentos</button><button type="button" disabled={disabled} onClick={clear}>Descartar selección</button></div><p className="hmdy-note">Al importar se crean documentos nuevos. Los existentes y tu borrador se conservan. Repetir la importación crea nuevas copias.</p>
      </div>}
    </div>}
  </section>;
}
