import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COLOR_KEYS, DEFAULT_TOKENS, FONTS, LIMITS, emptyPage, renderDocument, sanitizeSite } from '../../supabase/functions/hashcod-shared-cloud/builder-model.ts';
import { api, storageStatus } from './api.js';
import Canvas, { drag } from './Canvas.tsx';
import Inspector from './Inspector.tsx';
import { ELEMENTS, SECTIONS, starterChildren } from './library.js';
import { CommentsDialog, HelpDialog, PagesDialog, PreviewDialog, SitesDialog, UnlockDialog, VersionsDialog, mib } from './Dialogs.tsx';
import { duplicate, find, insert, insertionPoint, label, sectionPoint, move, parentOf, reid, remove, shift, update } from './tree.js';
import { zip } from './zip.js';
import Icon from './Icons.tsx';

const HISTORY = 100, SAVE_DELAY = 1200, LAST = 'hashcod-builder:last';
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode / quota: the cloud copy is the real one */ } },
};
const clone = v => JSON.parse(JSON.stringify(v));
const slugify = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pagina';
function download(name, blob) { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); }
const SAVE_TEXT = { saved: 'Guardado en la nube', saving: 'Guardando…', dirty: 'Cambios sin guardar', error: 'Sin conexión: reintentando', locked: 'Almacenamiento agotado: no se guarda', conflict: 'Conflicto: abierto en otra pestaña' };

export default function App() {
  const [boot, setBoot] = useState('loading');                          // loading | ready | auth | failed
  const [sites, setSites] = useState([]);
  const [meta, setMeta] = useState(null);                              // { id, revision, name, publishedAt, ... }
  const [site, setSiteState] = useState(null);
  const [pageId, setPageId] = useState(null), [selId, setSelId] = useState(null), [device, setDevice] = useState('desktop'), [state, setState] = useState('base');
  const [tab, setTab] = useState('add'), [rtab, setRtab] = useState('content'), [zoom, setZoom] = useState('fit'), [dims, setDims] = useState({ width: 1280, scale: 1 }), [query, setQuery] = useState(''), [live, setLive] = useState(false), [comments, setComments] = useState([]), [shares, setShares] = useState([]), [save, setSave] = useState('saved'), [dialog, setDialog] = useState(null), [busy, setBusy] = useState(false);
  const [storage, setStorage] = useState(null), [toast, setToast] = useState(''), [focusText, setFocusText] = useState(0), [versions, setVersions] = useState(null);
  const [exportOpen, setExportOpen] = useState(false), [, tick] = useState(0);
  const ref = useRef<{ site: any; meta: any; undo: any[]; redo: any[]; dirty: boolean; saving: boolean; timer: any; lastKey: string; lastAt: number; flush?: () => any }>({ site: null, meta: null, undo: [], redo: [], dirty: false, saving: false, timer: 0, lastKey: '', lastAt: 0 });
  const r = ref.current;
  const saveRef = useRef('saved');
  const schedule = useCallback((delay = SAVE_DELAY) => { clearTimeout(r.timer); r.timer = setTimeout(() => r.flush?.(), delay); }, []);   // eslint-disable-line
  saveRef.current = save;
  const notify = useCallback(text => { setToast(text); clearTimeout((notify as any).t); (notify as any).t = setTimeout(() => setToast(''), 5000); }, []);

  /* ---------- state & history ---------- */
  const set = useCallback((next, { key = '' } = {}) => {
    const prev = r.site; if (!prev || next === prev) return;
    const now = Date.now();
    if (!(key && key === r.lastKey && now - r.lastAt < 900)) { r.undo.push(prev); if (r.undo.length > HISTORY) r.undo.shift(); }
    r.lastKey = key; r.lastAt = now; r.redo = [];
    r.site = next; r.dirty = true; setSiteState(next); tick(n => n + 1);
    if (saveRef.current === 'locked' || saveRef.current === 'conflict') return;               // keep the local copy; saving resumes after unlocking / freeing space
    setSave('dirty'); schedule();
  }, [schedule]);   // eslint-disable-line
  const page = useMemo(() => site?.pages.find(p => p.id === pageId) ?? site?.pages[0] ?? null, [site, pageId]);
  const pageRef = useRef(null); pageRef.current = page;
  const edit = useCallback((fn, opts?: { key?: string }) => {                            // applies fn(root) to the current page
    const p = pageRef.current; if (!p) return;
    const root = fn(p.root); if (root === p.root) return;
    set({ ...r.site, pages: r.site.pages.map(q => (q.id === p.id ? { ...q, root } : q)) }, opts);
  }, [set]);   // eslint-disable-line

  /* ---------- cloud ---------- */
  const refreshStorage = useCallback(async () => { const s = await storageStatus(); if (s) setStorage(s); return s; }, []);
  const lock = useCallback(async error => { setSave('locked'); const s = error.storage ?? await refreshStorage(); if (s) setStorage(s); setDialog('unlock'); }, [refreshStorage]);
  const flush = useCallback(async () => {
    if (r.saving || !r.dirty || !r.meta) return;
    r.saving = true; setSave('saving');
    const sent = r.site;
    try {
      const out = await api('save', { id: r.meta.id, revision: r.meta.revision, data: sent });
      r.meta = { ...r.meta, ...out.site }; setMeta(r.meta);
      if (r.site === sent) { r.dirty = false; setSave('saved'); } else setSave('dirty');
      refreshStorage();
    } catch (error) {
      if (error.status === 402) await lock(error);
      else if (error.status === 409) { setSave('conflict'); r.dirty = false; }
      else if (error.status === 401 || error.status === 403) { setSave('error'); notify('Tu sesión de la plataforma terminó. Vuelve a entrar y recarga.'); }
      else if (error.status === 400) { setSave('error'); notify(error.message); r.dirty = false; }
      else setSave('error');
    } finally { r.saving = false; if (r.dirty && r.site !== sent && !['locked', 'conflict'].includes(saveRef.current)) schedule(1500); else if (saveRef.current === 'error') schedule(5000); }
  }, [lock, notify, refreshStorage]);   // eslint-disable-line
  useEffect(() => { r.flush = flush; }, [flush]);   // eslint-disable-line
  const flushNow = useCallback(async () => { clearTimeout(r.timer); for (let i = 0; i < 3 && r.dirty && !['locked', 'conflict'].includes(saveRef.current); i++) { if (r.saving) await new Promise(res => setTimeout(res, 150)); else await flush(); } }, [flush]);   // eslint-disable-line

  // A copy of the open site lives in this browser too, so a network failure or a locked quota never loses work.
  useEffect(() => { if (site && meta) store.set('hashcod-builder:backup:' + meta.id, JSON.stringify({ at: Date.now(), revision: meta.revision, data: site })); }, [site, meta?.id]);   // eslint-disable-line

  const openSite = useCallback((out) => {
    r.site = out.data; r.meta = out.site; r.undo = []; r.redo = []; r.dirty = false; r.lastKey = '';
    setSiteState(out.data); setMeta(out.site); setPageId(out.data.pages[0].id); setSelId(out.data.pages[0].root.id); setSave('saved'); setVersions(null);
    store.set(LAST, out.site.id);
  }, []);   // eslint-disable-line
  const newSiteData = name => { const s = { v: 1, name, tokens: clone(DEFAULT_TOKENS), pages: [emptyPage()] }; s.pages[0].root = { ...s.pages[0].root, c: starterChildren() }; return s; };

  const load = useCallback(async () => {
    try {
      const list = await api('list'); let rows = list.sites;
      let out;
      if (!rows.length) out = await api('create', { data: newSiteData('Mi primer sitio') });
      else { const id = rows.find(s => s.id === store.get(LAST))?.id ?? rows[0].id; out = await api('get', { id }); }
      openSite(out); setSites((await api('list')).sites); setBoot('ready'); refreshStorage();
    } catch (error) {
      if (error.status === 401 || error.status === 403) setBoot('auth');
      else if (error.status === 402) { setBoot('ready'); lock(error); }
      else { setBoot('failed'); notify(error.message); }
    }
  }, [openSite, refreshStorage, lock, notify]);   // eslint-disable-line
  useEffect(() => { load(); }, []);   // eslint-disable-line
  useEffect(() => { const h = e => { if (r.dirty) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', h); const v = () => { if (document.visibilityState === 'hidden') flush(); }; document.addEventListener('visibilitychange', v); return () => { window.removeEventListener('beforeunload', h); document.removeEventListener('visibilitychange', v); }; }, [flush]);   // eslint-disable-line

  /* ---------- element actions ---------- */
  const actions = useMemo(() => ({
    notify,
    text: (id, text) => edit(root => update(root, id, n => ({ ...n, text })), { key: 'text' + id }),
    attr: (id, name, value) => edit(root => update(root, id, n => { const a = { ...(n.a ?? {}) }; if (value === '' || value == null) delete a[name]; else a[name] = value; const next = { ...n, a }; if (!Object.keys(a).length) delete next.a; return next; }), { key: 'attr' + id + name }),
    style: (id, st, prop, value) => edit(root => update(root, id, n => {
      const s = { ...(n.s ?? {}) }, bag = { ...(s[st] ?? {}) }; if (value === '') delete bag[prop]; else bag[prop] = value;
      if (Object.keys(bag).length) s[st] = bag; else delete s[st]; const next = { ...n, s }; if (!Object.keys(s).length) delete next.s; return next;
    }), { key: 'style' + id + st + prop }),
    remove: id => { edit(root => remove(root, id)); setSelId(pageRef.current.root.id); },
    duplicate: id => { let nid = null; edit(root => { const out = duplicate(root, id); nid = out.id; return out.root; }); if (nid) setSelId(nid); },
    shift: (id, d) => edit(root => shift(root, id, d)),
    selectParent: id => { const p = parentOf(pageRef.current.root, id); if (p) setSelId(p.id); },
  }), [edit, notify]);

  const insertNode = useCallback((node, section = false) => { const p = pageRef.current; if (!p) return; const at = (section ? sectionPoint : insertionPoint)(p.root, selRef.current); edit(root => insert(root, at.parentId, at.index, node)); setSelId(node.id); }, [edit]);
  const selRef = useRef(null); selRef.current = selId;
  const onDropItem = useCallback((item, targetId, mode) => {
    const p = pageRef.current; if (!p) return;
    if (item.make) {
      const node = item.make(); let where;
      if (mode === 'in') where = { parentId: targetId, index: (find(p.root, targetId)?.c ?? []).length };
      else { const parent = parentOf(p.root, targetId); if (!parent) return; where = { parentId: parent.id, index: parent.c.findIndex(k => k.id === targetId) + (mode === 'after' ? 1 : 0) }; }
      edit(root => insert(root, where.parentId, where.index, node)); setSelId(node.id);
    } else if (item.id && item.id !== targetId) {
      let where;
      if (mode === 'in') where = { parentId: targetId, index: (find(p.root, targetId)?.c ?? []).length };
      else { const parent = parentOf(p.root, targetId); if (!parent) return; where = { parentId: parent.id, index: parent.c.findIndex(k => k.id === targetId) + (mode === 'after' ? 1 : 0) }; }
      edit(root => move(root, item.id, where.parentId, where.index));
    }
  }, [edit]);

  const undo = useCallback(() => { const prev = r.undo.pop(); if (!prev) return; r.redo.push(r.site); r.site = prev; r.dirty = true; r.lastKey = ''; setSiteState(prev); tick(n => n + 1); if (!['locked', 'conflict'].includes(saveRef.current)) { setSave('dirty'); schedule(); } }, []);   // eslint-disable-line
  const redo = useCallback(() => { const next = r.redo.pop(); if (!next) return; r.undo.push(r.site); r.site = next; r.dirty = true; r.lastKey = ''; setSiteState(next); tick(n => n + 1); if (!['locked', 'conflict'].includes(saveRef.current)) { setSave('dirty'); schedule(); } }, []);   // eslint-disable-line
  useEffect(() => {
    const onKey = e => {
      if (dialog) return; const tag = e.target?.tagName, typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (mod && k === 's') { e.preventDefault(); clearTimeout(r.timer); flush(); return; }
      if (typing) return;
      if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (mod && k === 'y') { e.preventDefault(); redo(); }
      else if (mod && k === 'd' && selRef.current && selRef.current !== pageRef.current?.root.id) { e.preventDefault(); actions.duplicate(selRef.current); }
      else if ((k === 'delete' || k === 'backspace') && selRef.current && selRef.current !== pageRef.current?.root.id) { e.preventDefault(); actions.remove(selRef.current); }
    };
    window.addEventListener('keydown', onKey);
    const frameKey = () => {};
    return () => { window.removeEventListener('keydown', onKey); frameKey(); };
  }, [dialog, undo, redo, actions, flush]);

  /* ---------- sites, publish, export ---------- */
  const guarded = async fn => { setBusy(true); try { await fn(); } catch (error) { if (error.status === 402) await lock(error); else notify(error.message); } finally { setBusy(false); } };
  const switchSite = id => guarded(async () => { await flushNow(); if (r.dirty && saveRef.current !== 'locked') throw new Error('No se pudo guardar el sitio actual; revisa la conexión.'); openSite(await api('get', { id })); setDialog(null); });
  const createSite = () => guarded(async () => { await flushNow(); const out = await api('create', { data: newSiteData('Sitio nuevo') }); openSite(out); setSites((await api('list')).sites); setDialog(null); refreshStorage(); });
  const deleteSite = id => guarded(async () => {
    await api('delete', { id }); let rows = (await api('list')).sites;
    if (id === r.meta.id) { openSite(rows.length ? await api('get', { id: rows[0].id }) : await api('create', { data: newSiteData('Mi primer sitio') })); rows = (await api('list')).sites; }
    setSites(rows); refreshStorage(); setSave(s => (s === 'locked' ? 'dirty' : s)); if (r.dirty) schedule(300);
  });
  const importBackup = file => guarded(async () => {
    if (file.size > LIMITS.bytes) throw new Error('El archivo es demasiado grande.');
    let data; try { data = sanitizeSite(JSON.parse(await file.text())); } catch (error) { throw new Error(error.message?.includes('JSON') ? 'El archivo no es una copia válida.' : error.message); }
    await flushNow(); const out = await api('create', { data }); openSite(out); setSites((await api('list')).sites); setDialog(null); refreshStorage();
  });
  const showVersions = () => guarded(async () => { await flushNow(); const out = await api('get', { id: r.meta.id }); r.meta = { ...r.meta, ...out.site }; setMeta(r.meta); setVersions({ published: out.published, versions: out.versions ?? [] }); setDialog('versions'); });
  const publish = () => guarded(async () => { await flushNow(); const out = await api('publish', { id: r.meta.id, revision: r.meta.revision }); r.meta = { ...r.meta, ...out.site }; setMeta(r.meta); notify('Versión publicada.'); setDialog(null); refreshStorage(); });
  const restore = key => guarded(async () => {
    await flushNow(); const out = await api('restore', { id: r.meta.id, revision: r.meta.revision, version: key });
    const meta2 = { ...r.meta, ...out.site }; openSite({ data: out.data, site: meta2 }); setDialog(null); notify('Borrador restaurado.'); refreshStorage();
  });
  const rename = name => { const v = name.slice(0, LIMITS.name); if (r.site && v !== r.site.name) set({ ...r.site, name: v }, { key: 'name' }); };

  /* ---------- review: threaded comments and links for people without an account ---------- */
  const loadComments = useCallback(async id => { try { const out = await api('comments', { id }); setComments(out.comments); setShares(out.shares); } catch { /* the badge simply keeps its last value */ } }, []);
  useEffect(() => {
    if (!meta?.id) return undefined;
    loadComments(meta.id);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') loadComments(meta.id); }, 45000);
    return () => clearInterval(timer);
  }, [meta?.id, loadComments]);
  const addComment = (text, parent) => guarded(async () => {
    const out = await api('comment', { id: r.meta.id, body: text, ...(parent ? { parent } : { node: selRef.current ?? '', page: pageRef.current?.id ?? '' }) });
    setComments(list => [...list, out.comment]);
  });
  const markDone = (cid, done) => guarded(async () => { const out = await api('comment.done', { id: r.meta.id, cid, done }); setComments(list => list.map(c => (c.id === cid ? out.comment : c))); });
  const removeComment = cid => guarded(async () => { await api('comment.delete', { id: r.meta.id, cid }); setComments(list => list.filter(c => c.id !== cid && c.parent !== cid)); });
  const createShare = opts => { let out = null; return guarded(async () => { out = await api('share.create', { id: r.meta.id, ...opts }); setShares((await api('comments', { id: r.meta.id })).shares); }).then(() => out); };
  const revokeShare = sid => guarded(async () => { await api('share.revoke', { id: r.meta.id, sid }); setShares((await api('comments', { id: r.meta.id })).shares); });
  const whereOf = c => { const p = r.site.pages.find(q => q.id === c.page) ?? r.site.pages.find(q => c.node && find(q.root, c.node)); const n = p && c.node ? find(p.root, c.node) : null; return p ? `${n ? label(n) : 'Página'} · ${p.name}` : c.node ? 'Elemento eliminado' : 'Sitio'; };
  const goComment = c => { const p = r.site.pages.find(q => q.id === c.page) ?? r.site.pages.find(q => c.node && find(q.root, c.node)); if (!p) return notify('Ese elemento ya no existe.'); setPageId(p.id); setSelId(find(p.root, c.node) ? c.node : p.root.id); setDialog(null); };
  const openThreads = comments.filter(c => !c.parent && !c.done).length;
  const exportPage = () => { const p = page; download(`${p.slug}.html`, new Blob([renderDocument(site, p)], { type: 'text/html;charset=utf-8' })); setExportOpen(false); };
  const exportZip = () => {
    const files = site.pages.map(p => ({ name: `${p.slug}.html`, text: renderDocument(site, p) }));
    if (!files.some(f => f.name === 'index.html')) files.unshift({ name: 'index.html', text: files[0].text });
    download(`${slugify(site.name)}.zip`, zip(files)); setExportOpen(false);
  };
  const exportJson = () => { download(`${slugify(site.name)}.hashcod-site.json`, new Blob([JSON.stringify(site, null, 2)], { type: 'application/json' })); setExportOpen(false); };

  /* ---------- pages & design ---------- */
  const addPage = () => {
    if (site.pages.length >= LIMITS.pages) return notify(`Máximo ${LIMITS.pages} páginas por sitio.`);
    let n = site.pages.length + 1, slug = 'pagina-' + n; while (site.pages.some(p => p.slug === slug)) slug = 'pagina-' + (++n);
    const p = emptyPage('Página ' + n, slug); p.root = { ...p.root, c: [SECTIONS[0].make(), SECTIONS.at(-1).make()] };
    set({ ...r.site, pages: [...r.site.pages, p] }); setPageId(p.id); setSelId(p.root.id);
  };
  const patchPage = (id, patch) => set({ ...r.site, pages: r.site.pages.map(p => (p.id === id ? { ...p, ...patch } : p)) }, { key: 'page' + id + Object.keys(patch).join() });
  const removePage = id => { if (r.site.pages.length < 2) return; const pages = r.site.pages.filter(p => p.id !== id); set({ ...r.site, pages }); if (pageId === id) { setPageId(pages[0].id); setSelId(pages[0].root.id); } };
  const dupPage = id => {
    if (r.site.pages.length >= LIMITS.pages) return notify(`Máximo ${LIMITS.pages} páginas por sitio.`);
    const src = r.site.pages.find(p => p.id === id); let n = 2, slug = src.slug + '-copia'; while (r.site.pages.some(p => p.slug === slug)) slug = src.slug + '-copia-' + n++;
    const copy = { ...clone(src), id: 'p' + Math.random().toString(36).slice(2, 8), name: src.name + ' (copia)', slug, root: reid(src.root) };
    set({ ...r.site, pages: [...r.site.pages, copy] }); setPageId(copy.id); setSelId(copy.root.id);
  };
  const setToken = patch => set({ ...r.site, tokens: { ...r.site.tokens, ...patch, colors: { ...r.site.tokens.colors, ...(patch.colors ?? {}) } } }, { key: 'token' + Object.keys(patch).join() + Object.keys(patch.colors ?? {}).join() });

  /* ---------- render ---------- */
  if (boot === 'loading') return <div className="hbd-center" role="status">Cargando el constructor…</div>;
  if (boot === 'auth') return <div className="hbd-center" role="alert"><p>Inicia la sesión en la plataforma (Entrar Gratis) para usar el constructor visual.</p></div>;
  if (boot === 'failed') return <div className="hbd-center" role="alert"><p>{toast || 'No se pudo conectar con la base de datos de la plataforma.'}</p><button type="button" onClick={() => { setBoot('loading'); load(); }}>Reintentar</button></div>;
  if (!site || !page) return null;
  const sel = find(page.root, selId) ?? page.root;
  const ratio = storage?.allowed ? Math.min(1, storage.used / storage.allowed) : 0;
  const stateOf = d => (d === 'desktop' ? 'base' : d);
  const setDev = d => { setDevice(d); setState(s => (s === 'hover' ? s : stateOf(d))); };

  const ICON = { columns2: 'grid', grid4: 'grid', h1: 'heading', h2: 'subheading', p: 'text', img: 'image', ul: 'list', hr: 'divider', features4: 'features', gallerySec: 'gallery', carouselSec: 'carousel', timelineSec: 'timeline', logosSec: 'logos', accordionSec: 'accordion', progressSec: 'progress', videoSec: 'video', mapSec: 'map', tabsSec: 'tabs' };
  const q = query.trim().toLowerCase(), shown = list => list.filter(i => !q || i.name.toLowerCase().includes(q));
  const layers = (node, depth = 0) => <li key={node.id}>
    <button type="button" className="hbd-layer" data-on={node.id === sel.id ? 'true' : undefined} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setSelId(node.id)}>{label(node)}</button>
    {node.c?.length > 0 && <ul>{node.c.map(k => layers(k, depth + 1))}</ul>}
  </li>;
  const tiles = (list, section = false, wide = false) => shown(list).map(item => <button key={item.key} type="button" className="hbd-item" data-wide={wide ? 'true' : undefined} draggable
    onDragStart={e => { drag.current = { make: item.make }; e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', item.name); }} onDragEnd={() => { drag.current = null; }}
    onClick={() => insertNode(item.make(), section)}><Icon name={ICON[item.key] ?? item.key} size={22} /><span>{item.name}</span></button>);
  const unpublished = !meta.publishedAt || r.dirty || save === 'dirty' || (meta.updatedAt && (new Date(meta.updatedAt) as unknown as number) - (new Date(meta.publishedAt) as unknown as number) > 2500);
  const subtitle = !meta.publishedAt ? 'aún sin publicar' : unpublished ? 'cambios sin publicar' : 'sin cambios frente a lo publicado';
  const elementTiles = tiles(ELEMENTS.filter(e => ['section', 'container', 'columns2', 'columns3', 'grid4', 'carousel', 'tabs'].includes(e.key)));
  const contentTiles = tiles(ELEMENTS.filter(e => !['section', 'container', 'columns2', 'columns3', 'grid4', 'carousel', 'tabs'].includes(e.key)));
  const sectionTiles = tiles(SECTIONS, true, true);

  return <div className="hbd-app" data-locked={save === 'locked' ? 'true' : undefined}>
    <header className="hbd-top">
      <button type="button" className="hbd-pill" onClick={() => setDialog('pages')}><Icon name="arrowLeft" size={18} /> Páginas</button>
      <div className="hbd-title"><input className="hbd-name" aria-label="Nombre del sitio" value={site.name} maxLength={LIMITS.name} onChange={e => rename(e.target.value)} />
        <small>{page.name} · {subtitle}</small></div>
      <span className="hbd-grow" />
      <div className="hbd-group-box" role="group" aria-label="Tamaño de pantalla">{[['desktop', 'Escritorio'], ['tablet', 'Tablet'], ['mobile', 'Móvil']].map(([k, n]) => <button key={k} type="button" title={n} aria-label={n} data-on={device === k ? 'true' : undefined} aria-pressed={device === k} onClick={() => setDev(k)}><Icon name={k} size={20} /></button>)}</div>
      <select className="hbd-zoom" aria-label="Zoom del lienzo" value={zoom} onChange={e => setZoom(e.target.value)}>
        <option value="fit">Ajustar</option><option value="1">100 %</option><option value="0.75">75 %</option><option value="0.5">50 %</option><option value="0.25">25 %</option></select>
      <button type="button" className="hbd-pill" aria-pressed={live} data-on={live ? 'true' : undefined} title="Prueba la página funcionando: pestañas, vídeo, mapa, animaciones" onClick={() => setLive(v => !v)}><Icon name="play" size={18} /> Probar</button>
      <div className="hbd-group-box"><button type="button" aria-label="Deshacer" title="Deshacer (Ctrl+Z)" disabled={!r.undo.length} onClick={undo}><Icon name="undo" size={20} /></button>
        <button type="button" aria-label="Rehacer" title="Rehacer (Ctrl+Y)" disabled={!r.redo.length} onClick={redo}><Icon name="redo" size={20} /></button></div>
      <span className="hbd-grow" />
      <span className="hbd-save" data-state={save} role="status">{SAVE_TEXT[save]}</span>
      {save === 'conflict' && <button type="button" className="hbd-pill" onClick={() => switchSite(meta.id)}>Recargar</button>}
      {save === 'locked' && <button type="button" className="hbd-pill" onClick={() => setDialog('unlock')}>Desbloquear</button>}
      <span className="hbd-state-text">{meta.publishedAt ? 'Publicado' : 'Borrador'}</span>
      <button type="button" className="hbd-pill" onClick={showVersions}><Icon name="clock" size={18} /> Versiones</button>
      <div className="hbd-menu"><button type="button" className="hbd-pill" aria-haspopup="true" aria-expanded={exportOpen} onClick={() => setExportOpen(o => !o)}><Icon name="share" size={18} /> Compartir</button>
        {exportOpen && <div className="hbd-menu-list" role="menu">
          <button type="button" role="menuitem" onClick={exportPage}>Esta página (.html)</button>
          <button type="button" role="menuitem" onClick={exportZip}>Todo el sitio (.zip)</button>
          <button type="button" role="menuitem" onClick={exportJson}>Copia editable (.json)</button></div>}</div>
      <button type="button" className="hbd-pill" onClick={() => { loadComments(r.meta.id); setDialog('notes'); }}><Icon name="comment" size={18} /> Comentarios{openThreads > 0 && <span className="hbd-count">{openThreads}</span>}</button>
      <button type="button" className="hbd-pill hbd-square" aria-label="Vista previa" title="Vista previa" onClick={() => setDialog('preview')}><Icon name="eye" size={20} /></button>
      <button type="button" className="hbd-pill hbd-square" aria-label="Ayuda" title="Ayuda y atajos" onClick={() => setDialog('help')}><Icon name="help" size={20} /></button>
      <button type="button" className="hbd-publish" disabled={busy || (!!meta.publishedAt && !unpublished)} onClick={publish}>Publicar</button>
    </header>
    <div className="hbd-body">
      <nav className="hbd-left" aria-label="Herramientas">
        <div className="hbd-tabs hbd-tabs-line" role="tablist">{[['add', 'Añadir'], ['layers', 'Estructura'], ['design', 'Diseño']].map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={tab === k} data-on={tab === k ? 'true' : undefined} onClick={() => setTab(k)}>{n}</button>)}</div>
        <div className="hbd-panel">
          {tab === 'add' && <>
            <label className="hbd-search"><Icon name="search" size={16} /><input type="search" placeholder="Buscar elementos o secciones…" aria-label="Buscar elementos o secciones" value={query} onChange={e => setQuery(e.target.value)} /></label>
            {elementTiles.length > 0 && <><h3>Diseño</h3><div className="hbd-items">{elementTiles}</div></>}
            {contentTiles.length > 0 && <><h3>Contenido</h3><div className="hbd-items">{contentTiles}</div></>}
            {sectionTiles.length > 0 && <><h3>Secciones listas</h3><div className="hbd-items hbd-items-wide">{sectionTiles}</div></>}
            {!elementTiles.length && !contentTiles.length && !sectionTiles.length && <p className="hbd-muted">Nada coincide con «{query}».</p>}
            <p className="hbd-muted hbd-small">Haz clic para añadir en la selección o arrastra al lienzo.</p></>}
          {tab === 'layers' && <ul className="hbd-layers">{layers(page.root)}</ul>}
          {tab === 'design' && <>
            <h3>Colores del sitio</h3>
            {COLOR_KEYS.map(k => <label className="hbd-field hbd-inline" key={k}><span>{{ primary: 'Principal', text: 'Texto', bg: 'Fondo', surface: 'Superficie', muted: 'Texto suave', accent: 'Acento' }[k]}</span>
              <input type="color" value={site.tokens.colors[k]} onChange={e => setToken({ colors: { [k]: e.target.value } })} /></label>)}
            <h3>Tipografía y forma</h3>
            <label className="hbd-field"><span>Tipografía</span><select value={site.tokens.font} onChange={e => setToken({ font: e.target.value })}>{Object.keys(FONTS).map(f => <option key={f} value={f}>{f}</option>)}</select></label>
            <label className="hbd-field"><span>Redondeo base: {site.tokens.radius}px</span><input type="range" min="0" max="32" value={site.tokens.radius} onChange={e => setToken({ radius: Number(e.target.value) })} /></label>
            <label className="hbd-check"><input type="checkbox" checked={site.tokens.dark} onChange={e => setToken({ dark: e.target.checked })} /> Tema oscuro</label>
            <p className="hbd-muted hbd-small">Los elementos que usan estos colores (chips de color) cambian solos.</p></>}
        </div>
        <div className="hbd-meter" data-locked={storage?.locked ? 'true' : undefined}>
          <div className="hbd-bar" role="progressbar" aria-label="Almacenamiento usado" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}><i style={{ width: ratio * 100 + '%' }} /></div>
          <small>{storage ? `${mib(storage.used)} de ${mib(storage.allowed)}` : '…'}</small>
          {storage?.locked && <button type="button" className="hbd-link" onClick={() => setDialog('unlock')}>Pagar más y desbloquear</button>}
        </div>
      </nav>
      <main className="hbd-main">
        <Canvas site={site} page={page} selId={sel.id} device={device} zoom={zoom} testing={live} onScale={(width, scale) => setDims(d => (d.width === width && d.scale === scale ? d : { width, scale }))} onSelect={id => { setSelId(id); }} onDropItem={onDropItem} onEditText={id => { setSelId(id); setFocusText(n => n + 1); }} />
        <span className="hbd-badge" aria-live="off">{live ? 'Modo prueba · ' : ''}{dims.width} px · {Math.round(dims.scale * 100)} %</span>
      </main>
      <Inspector site={site} node={sel} state={state} setState={setState} focusText={focusText} actions={actions} tab={rtab} setTab={setRtab} />
    </div>
    {toast && <div className="hbd-toast" role="status">{toast}</div>}
    {dialog === 'pages' && <PagesDialog site={site} pageId={page.id} onClose={() => setDialog(null)} onPick={id => { const p = site.pages.find(x => x.id === id); setPageId(id); setSelId(p.root.id); }} onAdd={addPage} onDuplicate={dupPage} onRemove={removePage} onPatch={patchPage} onSites={() => setDialog('sites')} />}
    {dialog === 'sites' && <SitesDialog sites={sites} currentId={meta.id} busy={busy} onClose={() => setDialog(null)} onOpen={switchSite} onCreate={createSite} onDelete={deleteSite} onImport={importBackup} />}
    {dialog === 'versions' && versions && <VersionsDialog meta={meta} info={versions} busy={busy} onClose={() => setDialog(null)} onPublish={publish} onRestore={restore} />}
    {dialog === 'unlock' && <UnlockDialog storage={storage} onClose={() => setDialog(null)} onUnlocked={s => { setStorage(s); setSave(v => (v === 'locked' ? 'dirty' : v)); schedule(200); }} />}
    {dialog === 'preview' && <PreviewDialog site={site} page={page} onClose={() => setDialog(null)} />}
    {dialog === 'notes' && <CommentsDialog comments={comments} shares={shares} busy={busy} selectedLabel={label(sel)} canComment={comments.length < 400} whereOf={whereOf} onAdd={addComment} onDone={markDone} onDelete={removeComment} onGo={goComment} onShareCreate={createShare} onShareRevoke={revokeShare} onClose={() => setDialog(null)} />}
    {dialog === 'help' && <HelpDialog onClose={() => setDialog(null)} />}
  </div>;
}
