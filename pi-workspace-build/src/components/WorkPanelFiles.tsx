// Port of PI-Desktop's workpanel/FilesTab.tsx + WorkTabEmpty.tsx (same DOM/classes) over the project's virtual files (store.filesOf),
// plus what this environment adds: create, edit/save, delete and import-from-device. No reveal-in-folder/markdown renderer/highlighter.
import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { useApp, actions, filesOf, toast } from '../store';
import { Button, TooltipButton, cx } from './ui';
import { IconCheck, IconChevronLeft, IconChevronRight, IconFileText, IconFolder, IconPencil, IconTrash } from './icons';

export const L = (es, en) => (i18n.language?.startsWith('en') ? en : es);

export function WorkTabEmpty({ icon: Icon, title, body, children }: { icon: React.ElementType; title: React.ReactNode; body?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="work-tab-empty">
      <span className="work-tab-empty-icon" aria-hidden><Icon size={18} /></span>
      <p className="work-tab-empty-title">{title}</p>
      {body && <p className="work-tab-empty-body">{body}</p>}
      {children}
    </div>
  );
}

const formatSize = size => (size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`);
const VIEWER_LINE_CAP = 5000;

/** Nested {dirs, files} from flat paths. */
function buildTree(paths) {
  const root = { dirs: new Map(), files: [] };
  for (const path of [...paths].sort((a, b) => a.localeCompare(b))) {
    const parts = path.split('/');
    let node = root;
    parts.slice(0, -1).forEach(part => { if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] }); node = node.dirs.get(part); });
    node.files.push({ name: parts[parts.length - 1], path });
  }
  return root;
}

function FileViewer({ path, content, onBack }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [armed, setArmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const lines = useMemo(() => content.split('\n'), [content]);
  const capped = lines.length > VIEWER_LINE_CAP;
  const save = async () => { setSaving(true); try { await actions.saveFile(path, draft); setEditing(false); } catch (error) { toast(error.message, 'error'); } finally { setSaving(false); } };
  const remove = async () => { if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 3200); return; } try { await actions.deleteFile(path); } catch (error) { toast(error.message, 'error'); } };
  return (
    <div className="file-viewer">
      <div className="file-viewer-header">
        <TooltipButton type="button" className="icon-btn icon-btn-square" tooltip={t('panel.files.back')} ariaLabel={t('panel.files.back')} onClick={onBack}><IconChevronLeft size={14} /></TooltipButton>
        <span className="file-viewer-path" title={path}>{path}</span>
        <span className="file-viewer-size">{formatSize(content.length)}</span>
        {editing ? (
          <TooltipButton type="button" className="icon-btn icon-btn-square" tooltip={t('common.save')} ariaLabel={t('common.save')} disabled={saving} onClick={() => void save()}><IconCheck size={14} /></TooltipButton>
        ) : (
          <TooltipButton type="button" className="icon-btn icon-btn-square" tooltip={L('Editar archivo', 'Edit file')} ariaLabel={L('Editar archivo', 'Edit file')} onClick={() => { setDraft(content); setEditing(true); }}><IconPencil size={14} /></TooltipButton>
        )}
        <TooltipButton type="button" className={cx('icon-btn icon-btn-square', armed && 'is-armed')} tooltip={armed ? t('nav.deleteTaskConfirm') : t('nav.deleteTask')} ariaLabel={t('nav.deleteTask')} onClick={() => void remove()}><IconTrash size={14} /></TooltipButton>
      </div>
      <div className="file-viewer-body">
        {editing ? (
          <textarea className="field-input file-viewer-code" style={{ flex: 1, minHeight: 0, resize: 'none', whiteSpace: 'pre', background: 'transparent', border: 0, outline: 'none' }} value={draft} onChange={event => setDraft(event.target.value)} spellCheck={false} aria-label={path} autoFocus />
        ) : (
          <pre className="file-viewer-code">
            {lines.slice(0, VIEWER_LINE_CAP).map((line, i) => <div className="file-viewer-line" data-line={i + 1} key={i}>{line || '\n'}</div>)}
            {capped && <div className="file-viewer-cap">…</div>}
          </pre>
        )}
      </div>
    </div>
  );
}

export function FilesTab({ creating, onCreated }) {
  const { t } = useTranslation();
  const files = useApp(s => filesOf(s));
  const hasSession = useApp(s => !!s.activeSessionId);
  const selected = useApp(s => s.openFile);
  const [expanded, setExpanded] = useState(() => new Set());
  const [newPath, setNewPath] = useState('');
  const inputRef = useRef(null);
  const tree = useMemo(() => buildTree(Object.keys(files)), [files]);

  const toggleDir = rel => setExpanded(prev => { const next = new Set(prev); if (next.has(rel)) next.delete(rel); else next.add(rel); return next; });
  const open = path => useApp.setState({ openFile: path });
  const create = async event => {
    event.preventDefault();
    try { await actions.createFile(newPath); setNewPath(''); onCreated(); } catch (error) { toast(error.message, 'error'); }
  };

  const renderNode = (node, rel, depth) => {
    if (!node.dirs.size && !node.files.length) return <div className="file-tree-note" style={{ paddingLeft: 12 + depth * 14 }} key={`${rel}:empty`}>{t('panel.files.empty')}</div>;
    return [
      ...[...node.dirs.entries()].map(([name, child]) => {
        const childRel = rel ? `${rel}/${name}` : name, isOpen = expanded.has(childRel);
        return (
          <div key={childRel}>
            <button type="button" className="file-tree-row" style={{ paddingLeft: 12 + depth * 14 }} onClick={() => toggleDir(childRel)}>
              <span className={cx('file-tree-caret', isOpen && 'open')} aria-hidden><IconChevronRight size={12} /></span>
              <IconFolder size={14} /><span className="file-tree-name">{name}</span>
            </button>
            {isOpen && renderNode(child, childRel, depth + 1)}
          </div>
        );
      }),
      ...node.files.map(file => (
        <button key={file.path} type="button" className={cx('file-tree-row', selected === file.path && 'active')} style={{ paddingLeft: 12 + depth * 14 + 16 }} onClick={() => open(file.path)} title={file.path}>
          <IconFileText size={14} /><span className="file-tree-name">{file.name}</span>
        </button>
      )),
    ];
  };

  if (!hasSession) return <WorkTabEmpty icon={IconFolder} title={t('panel.files.noWorkspace')} body={t('panel.files.noWorkspaceHint')} />;
  if (selected !== null && files[selected] !== undefined) return <FileViewer key={selected} path={selected} content={files[selected]} onBack={() => open(null)} />;
  return (
    <div className="file-tree">
      {creating ? (
        <form onSubmit={create} style={{ display: 'flex', gap: 6, padding: '6px 8px' }}>
          <input ref={inputRef} className="field-input" value={newPath} onChange={event => setNewPath(event.target.value)} placeholder={L('docs/notas.md', 'docs/notes.md')} aria-label={L('Nombre de archivo', 'File name')} maxLength={200} spellCheck={false} autoFocus />
          <Button type="submit" variant="primary" disabled={!newPath.trim()}>{L('Crear', 'Create')}</Button>
        </form>
      ) : null}
      {Object.keys(files).length ? renderNode(tree, '', 0) : !creating ? <WorkTabEmpty icon={IconFolder} title={t('panel.files.empty')} /> : null}
    </div>
  );
}
