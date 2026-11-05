/* Browser adaptation of vercel-labs/agent-desktop cursor overlay (Apache-2.0).
 * See agent-desktop-NOTICE.txt and agent-desktop-LICENSE.txt. Visual only. */
(() => {
  'use strict';
  if (window.HashcodAgentCursor) return;
  const labels = Object.freeze({ click: 'IA · Clic', fill: 'IA · Escribir', attach: 'IA · Adjuntar', open: 'IA · Abrir herramienta', scroll: 'IA · Desplazar', prepare: 'IA · Preparar comando', execute: 'IA · Ejecutar comando', cancel: 'IA · Cancelar comando' });
  let root, dart, pill, highlight, ripple, point = null, phase = 'hidden', generation = 0, idle, stop;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const jerk = t => t * t * t * (10 + t * (-15 + 6 * t));
  const clamp = t => Math.max(0, Math.min(1, t));
  function mount() {
    if (root) return;
    root = document.createElement('div'); root.id = 'hashcod-agent-cursor'; root.hidden = true;
    root.setAttribute('aria-hidden', 'true'); root.setAttribute('data-webmcp-control', ''); root.setAttribute('popover', 'manual');
    root.innerHTML = '<div class="hac-target"></div><div class="hac-ripple"></div><div class="hac-dart"><svg xmlns="http://www.w3.org/2000/svg" width="32" height="40" viewBox="0 0 32 40"><path d="M1 5L29.6 22.5L12.7 23.7L4.2 38.4Z"/></svg></div><div class="hac-label"></div>';
    document.body.appendChild(root); [highlight, ripple, dart, pill] = root.children;
  }
  function hide() {
    generation++; clearTimeout(idle); stop?.(); stop = null; phase = 'hidden';
    if (root) { root.hidden = true; try { root.hidePopover(); } catch (_) { /* Older browsers use the fixed layer. */ } }
  }
  function position(p) {
    point = p; dart.style.left = `${p.x - 1}px`; dart.style.top = `${p.y - 5}px`;
    const w = pill.getBoundingClientRect().width || 180;
    pill.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, p.x + 20 + w > innerWidth ? p.x - w - 20 : p.x + 20))}px`;
    pill.style.top = `${Math.max(4, Math.min(innerHeight - 28, p.y + 54 > innerHeight ? p.y - 30 : p.y + 30))}px`;
  }
  async function travel(rect, kind, signal) {
    hide(); const id = generation;
    if (!rect || document.hidden || signal?.aborted || !Object.hasOwn(labels, kind)) return false;
    mount(); root.hidden = false; try { root.showPopover(); } catch (_) { /* Fixed-position fallback. */ }
    pill.textContent = labels[kind]; highlight.classList.remove('hac-effect'); ripple.classList.remove('hac-effect');
    const destination = { x: Math.max(1, Math.min(innerWidth - 1, rect.x)), y: Math.max(1, Math.min(innerHeight - 1, rect.y)) };
    const start = point || { x: Math.max(1, destination.x - 50), y: Math.min(innerHeight - 1, destination.y + 35) };
    const dx = destination.x - start.x, dy = destination.y - start.y, distance = Math.hypot(dx, dy);
    const duration = reduced.matches ? 0 : Math.max(90, Math.min(320, 40 + 70 * Math.log2(distance / 40 + 1)));
    phase = 'moving'; position(start);
    await new Promise(resolve => {
      let frame, timer, done = false;
      const finish = () => { if (done) return; done = true; cancelAnimationFrame(frame); clearTimeout(timer); signal?.removeEventListener('abort', finish); if (stop === finish) stop = null; resolve(); };
      stop = finish; signal?.addEventListener('abort', finish, { once: true });
      const begin = performance.now();
      function tick(now) {
        if (id !== generation || signal?.aborted) return finish();
        const t = duration ? clamp((now - begin) / duration) : 1;
        const progress = 1.035 * jerk(clamp(t / .74)) - .035 * jerk(clamp((t - .62) / .38));
        const bow = Math.min(.055 * distance, 38) * Math.sin(Math.PI * Math.pow(t, .8));
        position({ x: start.x + dx * progress - (distance ? dy / distance : 0) * bow, y: start.y + dy * progress + (distance ? dx / distance : 0) * bow });
        if (t === 1) finish(); else frame = requestAnimationFrame(tick);
      }
      timer = setTimeout(finish, 900); tick(begin);
    });
    if (id !== generation || signal?.aborted) return false;
    position(destination); phase = 'ready'; idle = setTimeout(hide, 6000); return true;
  }
  function effect(rect) {
    if (!root || root.hidden || !rect || phase !== 'ready') return;
    highlight.style.left = `${rect.left - 5}px`; highlight.style.top = `${rect.top - 5}px`;
    highlight.style.width = `${rect.width + 10}px`; highlight.style.height = `${rect.height + 10}px`;
    ripple.style.left = `${point.x - 24}px`; ripple.style.top = `${point.y - 24}px`;
    for (const el of [highlight, ripple]) { el.classList.remove('hac-effect'); void el.offsetWidth; el.classList.add('hac-effect'); }
  }
  addEventListener('pagehide', hide); addEventListener('resize', hide); addEventListener('scroll', hide, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); }); reduced.addEventListener('change', hide);
  Object.defineProperty(window, 'HashcodAgentCursor', { value: Object.freeze({ travel, effect, hide, status: () => ({ phase, point: point && { ...point }, reducedMotion: reduced.matches }) }) });
})();
