import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, CheckCheck, Download, FileText, Inbox, LogIn, RefreshCw, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react';
import { Dialog, DialogContent } from './arc/dialog/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './arc/tabs/tabs';
import { Badge } from './arc/badge/badge';
import type { BadgeColor } from './arc/badge/badge';
import { Button } from './arc/button/button';
import { EmptyState } from './arc/empty-state/empty-state';
import { Tooltip } from './arc/tooltip/tooltip';
import './arc/foundation.css';
import './inbox-tool.css';

// Buzón (docs/INBOX.md): lo que el administrador envía a ESTA cuenta desde cualquier herramienta de OpencriptG (etiquetas, obras de
// CipherLine, informes, hojas, conversiones, códigos…). /api/inbox solo devuelve el buzón de la sesión. Las imágenes se muestran con
// <img> (un SVG en <img> no ejecuta nada) y el texto como texto plano; el servidor sirve todo aislado (CSP sandbox).
// Componentes de UI Arc (https://uiarc.dev, MIT): Dialog, Tabs, Badge, Button, EmptyState y Tooltip, en arc/ con sus tokens claros.
const API = '/api/inbox';

export async function inboxCall(body?: Record<string, any>) {
  const response = await fetch(API, body
    ? { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(body) }
    : { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const e: Error & { code?: string } = new Error(data.error || 'No se pudo abrir el buzón.'); e.code = data.code || (response.status === 401 ? 'signin_required' : ''); throw e; }
  return data;
}

const fileUrl = (id: string, view?: boolean) => `${API}?file=${encodeURIComponent(id)}${view ? '&view=1' : ''}`;
const TOOL_COLORS: BadgeColor[] = ['sky', 'violet', 'teal', 'orchid', 'amber', 'rose'];
const toolColor = tool => { let h = 0; for (const ch of String(tool)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return TOOL_COLORS[h % TOOL_COLORS.length]; };
const ext = name => (String(name).split('.').pop() || '').slice(0, 4).toUpperCase();
function size(n) { return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`; }
function when(t) {
  if (!t) return '';
  const d = Math.max(0, Date.now() / 1000 - t);
  if (d < 60) return 'ahora';
  if (d < 3600) return `hace ${Math.floor(d / 60)} min`;
  if (d < 86400) return `hace ${Math.floor(d / 3600)} h`;
  if (d < 604800) return `hace ${Math.floor(d / 86400)} d`;
  return new Date(t * 1000).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
}

function Thumb({ it, large }: { it: Record<string, any>; large?: boolean }) {
  if (it.preview === 'image') return <img className={large ? 'ibx-preview-img' : 'ibx-thumb'} src={fileUrl(it.id, true)} alt={large ? it.title : ''} loading="lazy" decoding="async" />;
  return <span className="ibx-thumb ibx-thumb--file" aria-hidden="true">{it.preview === 'text' ? <FileText size={18} strokeWidth={1.6} /> : null}<b>{ext(it.name)}</b></span>;
}

function TextPreview({ it }) {
  const [text, setText] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch(fileUrl(it.id, true), { credentials: 'same-origin', cache: 'no-store' }).then(r => (r.ok ? r.text() : Promise.reject(new Error()))).then(t => alive && setText(t.length > 60000 ? t.slice(0, 60000) + '\n…' : t)).catch(() => alive && setText(''));
    return () => { alive = false; };
  }, [it.id]);
  if (text === null) return <div className="ibx-skel-block" role="status" aria-label="Cargando vista previa" />;
  return <pre className="ibx-preview-text" tabIndex={0} aria-label={`Contenido de ${it.name}`}>{text || '(vacío)'}</pre>;
}

function Detail({ it, busy, onDelete }) {
  const [confirm, setConfirm] = useState(false);
  return <div className="ibx-detail">
    <div className="ibx-preview">
      {it.preview === 'image' ? <Thumb it={it} large /> : it.preview === 'text' ? <TextPreview it={it} />
        : <EmptyState icon={<FileText width={24} height={24} strokeWidth={1.5} />} title={it.name} description="Este tipo de archivo no tiene vista previa. Descárgalo para abrirlo en tu equipo." />}
    </div>
    <dl className="ibx-meta">
      <div><dt>Archivo</dt><dd>{it.name}</dd></div>
      <div><dt>Tamaño</dt><dd>{size(it.size)}</dd></div>
      <div><dt>Recibido</dt><dd>{when(it.sentAt)}</dd></div>
      {it.ref ? <div><dt>Referencia</dt><dd><code>{it.ref}</code></dd></div> : null}
    </dl>
    {it.note ? <p className="ibx-note">{it.note}</p> : null}
    <div className="ibx-actions">
      <a className="ibx-download" href={fileUrl(it.id)} download={it.name}><Download size={16} strokeWidth={1.8} aria-hidden="true" />Descargar</a>
      {confirm
        ? <><Button variant="danger" size="md" loading={busy} onClick={() => onDelete(it.id)}>Sí, eliminar</Button><Button variant="ghost" size="md" onClick={() => setConfirm(false)}>Cancelar</Button></>
        : <Button variant="secondary" size="md" disabled={busy} onClick={() => setConfirm(true)}><Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />Eliminar</Button>}
    </div>
  </div>;
}

function List({ items, onOpen, emptyTitle, emptyText }) {
  const reduce = useReducedMotion();
  if (!items.length) return <EmptyState icon={<Inbox width={24} height={24} strokeWidth={1.5} />} title={emptyTitle} description={emptyText} />;
  return <ul className="ibx-list" role="list">
    <AnimatePresence initial={false}>
      {items.map(it => <motion.li key={it.id} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0, x: -10 }} transition={{ duration: .18 }}>
        <button type="button" className={'ibx-item' + (it.read ? '' : ' is-unread')} onClick={() => onOpen(it)}>
          <Thumb it={it} />
          <span className="ibx-txt">
            <span className="ibx-row1"><strong>{it.title || it.name}</strong>{!it.read && <Badge tone="info" size="sm" dot pill>Nuevo</Badge>}</span>
            <span className="ibx-row2"><Badge size="sm" color={toolColor(it.tool)} pill>{it.tool || 'OpencriptG'}</Badge><span>{it.name} · {size(it.size)} · {when(it.sentAt)}</span></span>
            {it.note && <span className="ibx-row3">{it.note}</span>}
          </span>
        </button>
      </motion.li>)}
    </AnimatePresence>
  </ul>;
}

export default function InboxTool({ onClose, onUnread }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [signin, setSignin] = useState(false);
  const [view, setView] = useState(null);
  const [tab, setTab] = useState('all');
  const [busy, setBusy] = useState(false);
  const unreadRef = useRef(onUnread); unreadRef.current = onUnread;

  const apply = useCallback(d => { setItems(d.items || []); setError(''); setSignin(false); unreadRef.current?.(d.unread || 0); }, []);
  const fail = useCallback(e => { if (e.code === 'signin_required') { setSignin(true); setItems([]); } else setError(e.message); }, []);
  const load = useCallback(() => inboxCall().then(apply, fail), [apply, fail]);
  const act = async body => { setBusy(true); try { apply(await inboxCall(body)); } catch (e) { fail(e); } finally { setBusy(false); } };
  useEffect(() => { load(); }, [load]);

  const current = view && items ? items.find(x => x.id === view) : null;
  useEffect(() => { if (view && items && !current) setView(null); }, [view, items, current]);
  const unread = items ? items.filter(x => !x.read).length : 0;
  const groups = useMemo(() => {
    const all = items || [];
    return { all, unread: all.filter(x => !x.read), labels: all.filter(x => x.kind === 'label'), files: all.filter(x => x.kind !== 'label') };
  }, [items]);
  const openItem = it => { setView(it.id); if (!it.read) act({ action: 'read', id: it.id }); };
  const remove = async id => { await act({ action: 'delete', id }); setView(null); };

  let body;
  if (signin) body = <EmptyState icon={<LogIn width={24} height={24} strokeWidth={1.5} />} title="Inicia sesión" description="Tu buzón es personal: entra con tu cuenta para ver lo que te envíen." />;
  else if (error && !items) body = <EmptyState icon={<TriangleAlert width={24} height={24} strokeWidth={1.5} />} title="No se pudo abrir el buzón" description={error}
    action={<Button variant="secondary" size="sm" onClick={() => { setError(''); load(); }}><RefreshCw size={14} aria-hidden="true" />Reintentar</Button>} />;
  else if (items === null) body = <div className="ibx-list" role="status" aria-label="Cargando el buzón">{[0, 1, 2].map(i => <div key={i} className="ibx-skel"><i className="ibx-skel-thumb" /><span><i style={{ width: '62%' }} /><i style={{ width: '38%' }} /></span></div>)}</div>;
  else if (current) body = <Detail it={current} busy={busy} onDelete={remove} />;
  else body = <Tabs value={tab} onValueChange={setTab} className="ibx-tabs">
    <div className="ibx-bar">
      <TabsList aria-label="Filtrar el buzón">
        <TabsTrigger value="all">Todo{groups.all.length ? ` · ${groups.all.length}` : ''}</TabsTrigger>
        <TabsTrigger value="unread">Sin leer{unread ? ` · ${unread}` : ''}</TabsTrigger>
        <TabsTrigger value="labels">Etiquetas</TabsTrigger>
        <TabsTrigger value="files">Archivos</TabsTrigger>
      </TabsList>
      {unread > 0 && <Tooltip content="Marcar todo como leído"><Button variant="ghost" size="sm" disabled={busy} aria-label="Marcar todo como leído" onClick={() => act({ action: 'read-all' })}><CheckCheck size={16} strokeWidth={1.8} aria-hidden="true" /></Button></Tooltip>}
    </div>
    <TabsContent value="all"><List items={groups.all} onOpen={openItem} emptyTitle="Tu buzón está vacío" emptyText="Cuando te envíen algo desde OpencriptG (etiquetas, obras, informes, hojas…) aparecerá aquí." /></TabsContent>
    <TabsContent value="unread"><List items={groups.unread} onOpen={openItem} emptyTitle="Todo leído" emptyText="No tienes envíos nuevos." /></TabsContent>
    <TabsContent value="labels"><List items={groups.labels} onOpen={openItem} emptyTitle="Sin etiquetas" emptyText="Las etiquetas de envío que te asignen aparecerán aquí." /></TabsContent>
    <TabsContent value="files"><List items={groups.files} onOpen={openItem} emptyTitle="Sin archivos" emptyText="Los resultados de las demás herramientas aparecerán aquí." /></TabsContent>
  </Tabs>;

  const title = current ? (current.title || current.name) : 'Buzón';
  const description = current ? `${current.tool || 'OpencriptG'} · enviado a tu cuenta` : items && items.length ? `${items.length} ${items.length === 1 ? 'envío' : 'envíos'}${unread ? ` · ${unread} sin leer` : ''}` : 'Lo que te envían desde OpencriptG';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent id="d5InboxTool" className="ibx" title={title} description={description} aria-describedby={undefined}
      onEscapeKeyDown={e => { if (current) { e.preventDefault(); setView(null); } }}>
      {current && <div className="ibx-back"><Tooltip content="Volver a la lista"><Button variant="ghost" size="sm" onClick={() => setView(null)}><ArrowLeft size={15} strokeWidth={1.8} aria-hidden="true" />Buzón</Button></Tooltip></div>}
      <div className="ibx-body">{body}</div>
      {error && items && <p className="ibx-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{error}</p>}
      <p className="ibx-foot"><ShieldCheck size={13} aria-hidden="true" />Solo tú ves este buzón. Te lo envía el administrador desde OpencriptG.</p>
    </DialogContent>
  </Dialog>;
}
