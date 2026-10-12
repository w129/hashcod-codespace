import React, { useCallback, useEffect, useRef, useState } from 'react';
import { renderBody, renderCss } from '../../supabase/functions/hashcod-shared-cloud/builder-model.ts';
import { canContain, find } from './tree.js';

// The canvas is the page itself, rendered with the very same HTML/CSS the export uses, in a frame without scripts (sandbox="allow-same-origin" only:
// this window drives it). Widths of the device buttons trigger the real @media rules, and :hover works natively.
export const drag = { current: null };                                // what the palette / layers are dragging (the frame is same-origin, so one realm shares it)
const WIDTHS = { desktop: 1280, tablet: 820, mobile: 390 };       // design widths: the media queries see these, the frame is scaled down to fit when the window is narrower
const SKELETON = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style id="css"></style></head><body></body></html>';

function useSize(ref) {
  const [size, setSize] = useState({ w: 900, h: 700 });
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const read = () => setSize({ w: Math.max(200, el.clientWidth - 28), h: Math.max(320, el.clientHeight - 28) });
    read(); const ro = new ResizeObserver(read); ro.observe(el); return () => ro.disconnect();
  }, [ref]);
  return size;
}

export default function Canvas({ site, page, selId, device, onSelect, onDropItem, onEditText }) {
  const frame = useRef(null), stage = useRef(null), live = useRef({});
  const size = useSize(stage), width = WIDTHS[device], scale = Math.min(1, size.w / width);
  live.current = { site, page, selId, onSelect, onDropItem, onEditText };

  const paint = useCallback(() => {
    const doc = frame.current?.contentDocument; if (!doc?.body || !doc.getElementById('css')) return;
    const { site: s, page: p, selId: sel } = live.current, top = doc.scrollingElement?.scrollTop ?? 0;
    doc.getElementById('css').textContent = renderCss(s, p, { editor: true });
    doc.body.innerHTML = renderBody(p.root);
    if (sel) doc.querySelector(`[data-bid="${sel}"]`)?.classList.add('b-selected');
    if (doc.scrollingElement) doc.scrollingElement.scrollTop = top;
  }, []);
  useEffect(paint, [site, page, selId, paint]);

  const attach = useCallback(() => {
    const doc = frame.current.contentDocument; if (!doc || doc.__hbd) { paint(); return; }
    doc.__hbd = true;
    const target = event => event.target?.closest?.('[data-bid]');
    let hover = null, over = null;
    doc.addEventListener('click', event => { event.preventDefault(); const el = target(event); live.current.onSelect(el ? el.dataset.bid : live.current.page.root.id); }, true);
    doc.addEventListener('dblclick', event => { event.preventDefault(); const el = target(event); if (el) live.current.onEditText(el.dataset.bid); }, true);
    doc.addEventListener('mouseover', event => { const el = target(event); if (hover && hover !== el) hover.classList.remove('b-hover'); hover = el; el?.classList.add('b-hover'); });
    doc.addEventListener('mouseleave', () => { hover?.classList.remove('b-hover'); hover = null; });
    const clear = () => { over?.el.classList.remove('b-drop-in', 'b-drop-before', 'b-drop-after'); over = null; };
    doc.addEventListener('dragover', event => {
      if (!drag.current) return;
      event.preventDefault(); event.dataTransfer.dropEffect = drag.current.id ? 'move' : 'copy';
      const el = target(event) ?? doc.querySelector('main'); if (!el) return;
      const node = find(live.current.page.root, el.dataset.bid), rect = el.getBoundingClientRect(), y = (event.clientY - rect.top) / Math.max(1, rect.height);
      const root = node.id === live.current.page.root.id;
      const mode = root ? 'in' : canContain(node) && node.t !== 'a' ? (y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'in') : y < 0.5 ? 'before' : 'after';
      if (over && (over.el !== el || over.mode !== mode)) clear();
      if (!over) { over = { el, mode }; el.classList.add('b-drop-' + mode); }
      live.current.drop = { id: el.dataset.bid, mode };
    });
    doc.addEventListener('dragleave', event => { if (!event.relatedTarget) clear(); });
    doc.addEventListener('drop', event => { event.preventDefault(); const at = live.current.drop; clear(); const item = drag.current; drag.current = null; if (item && at) live.current.onDropItem(item, at.id, at.mode); });
    paint();
  }, [paint]);

  return <div className="hbd-stage" data-device={device} ref={stage}>
    <div className="hbd-scale" style={{ width: width * scale, height: size.h }}>
      <iframe ref={frame} title="Lienzo: tu página" className="hbd-frame" data-scale={scale.toFixed(3)} sandbox="allow-same-origin" srcDoc={SKELETON} onLoad={attach}
        style={{ width, height: size.h / scale, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
    </div>
  </div>;
}
