/* Open Magpie's own Library; definitions and agent files stay in that instance. */
(() => {
  'use strict';
  const origin = window.HASHCOD_MAGPIE?.origin;
  if (!origin) return;
  const sections = { roles: 'subagents', skills: 'skills' };
  const unavailable = 'Esta instancia no permite abrir Roles y Skills. Comprueba que utiliza una versión compatible de Magpie.';
  let active = null;

  const send = data => window.parent.postMessage(data, origin);
  function checkActive() {
    if (!active || active.controller.signal.aborted || (!active.confirmation && Date.now() >= active.deadline)) throw new Error(unavailable);
  }
  function armDeadline() {
    const controller = active.controller;
    active.deadline = Date.now() + 12000;
    active.timer = setTimeout(() => controller.abort(), 12000);
  }
  async function request(path, body) {
    checkActive();
    const result = await window.api(path, body, undefined, active.controller.signal);
    checkActive();
    return result;
  }
  function syncConfirmation() {
    if (!active) return;
    const confirmation = !!document.querySelector('dialog[open]');
    if (confirmation === active.confirmation) return;
    if (confirmation) clearTimeout(active.timer); else armDeadline();
    active.confirmation = confirmation;
    send({ type: 'hashcod-magpie-library-pending', requestId: active.requestId, section: active.section, phase: confirmation ? 'confirmation' : 'loading' });
  }
  async function waitFor(read, timeout = 10000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      checkActive();
      const result = read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(unavailable);
  }

  function tabs() { return document.querySelector('#view-library .lib-tabs'); }
  function selectedSection() {
    if (document.querySelector('#view-library')?.hidden !== false) return null;
    const control = tabs();
    const buttons = control ? [...control.querySelectorAll(':scope > button.opt')] : [];
    const selected = control?.dataset.kind?.split('|')[buttons.findIndex(button => button.getAttribute('aria-pressed') === 'true')];
    return selected === 'subagents' ? 'roles' : selected === 'skills' ? 'skills' : null;
  }

  async function openLibrary(section) {
    await waitFor(() => typeof window.api === 'function' && typeof window.show === 'function'
      && typeof window.writingPrefs === 'function' && window.magpie?.page('library')
      && document.querySelector('#nav button[data-view="library"]'));

    // show() already guards edits on other pages; same-page tab changes need
    // the native discard dialog before closing an open Library editor.
    const modal = document.querySelector('#modal');
    if (document.querySelector('#view-library')?.hidden === false && modal && !modal.hidden && !modal.classList.contains('out')) {
      if (typeof window.confirmDiscard !== 'function' || !(await window.confirmDiscard())) return false;
      checkActive();
      window.magpie.call('library', 'close');
      await waitFor(() => modal.hidden || modal.classList.contains('out'));
    }

    // An explicit Library click enables its native feature and leaves gateway-
    // only mode. Targeted APIs preserve all unrelated instance preferences.
    await window.writingPrefs((async () => {
      let builtins = await request('plugins/builtin');
      const library = Array.isArray(builtins) && builtins.find(item => item.id === 'library');
      if (!library || library.state === 'broken') throw new Error(unavailable);
      if (!library.on) builtins = await request('plugins/builtin', { id: 'library', on: true });
      const settings = await request('settings');
      const next = settings.gatewayOn || settings.gatewayMode === 'on'
        ? await request('settings/gateway-mode', { mode: 'off' }) : settings;
      if (!Array.isArray(builtins) || !builtins.some(item => item.id === 'library' && item.on) || next.gatewayOn) throw new Error(unavailable);
      // Native reads use this write counter to ignore stale in-flight settings.
      prefs = state.settings = { ...next, builtins };
      window.applyFeatures(builtins);
      window.setGatewayMode(false);
    })());
    checkActive();
    if (!(await window.show('library'))) return false;
    checkActive();
    const button = await waitFor(() => {
      const control = tabs();
      const index = control?.dataset.kind?.split('|').indexOf(sections[section]);
      return index >= 0 ? control.querySelectorAll(':scope > button.opt')[index] : null;
    });
    checkActive();
    button.click();
    await waitFor(() => selectedSection() === section);
    // Magpie's wide layout mirrors the hidden horizontal tabs in its sidebar.
    const visible = button.getClientRects().length ? button : document.querySelector('.nav-sub[data-view="library"] .nav-s.cur');
    visible?.focus({ preventScroll: true });
    return true;
  }

  window.addEventListener('message', async event => {
    const data = event.data;
    if (event.source !== window.parent || event.origin !== origin || data?.type !== 'hashcod-magpie-library-open'
      || !Object.hasOwn(sections, data.section) || typeof data.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(data.requestId)) return;
    const result = { type: 'hashcod-magpie-library-result', requestId: data.requestId, section: data.section };
    if (active) { send({ ...result, ok: false, error: 'Espera a que Magpie termine de abrir la biblioteca.' }); return; }
    active = { requestId: data.requestId, section: data.section, controller: new AbortController(), confirmation: false };
    armDeadline();
    try {
      const opened = await openLibrary(data.section);
      send({ ...result, ok: opened, ...(!opened && { cancelled: true }) });
    } catch {
      send({ ...result, ok: false, error: unavailable });
    } finally { clearTimeout(active.timer); active.controller.abort(); active = null; }
  });

  window.addEventListener('DOMContentLoaded', () => {
    let previousSection;
    let previousTheme;
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      syncConfirmation();
      const section = selectedSection();
      const configured = document.documentElement.dataset.theme;
      const theme = configured === 'dark' || (configured !== 'light' && media.matches) ? 'dark' : 'light';
      if (section !== previousSection) { previousSection = section; send({ type: 'hashcod-magpie-library-state', section }); }
      if (theme !== previousTheme) { previousTheme = theme; send({ type: 'hashcod-magpie-theme', theme }); }
    };
    new MutationObserver(sync).observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'aria-pressed', 'data-theme', 'open'],
    });
    media.addEventListener('change', sync);
    sync();
  }, { once: true });
})();
