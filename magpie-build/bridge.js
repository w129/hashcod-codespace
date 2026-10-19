/* URL adaptation for Magpie's original web UI, inside an opaque sandbox. */
(() => {
  'use strict';
  const config = window.HASHCOD_MAGPIE;
  delete window.HASHCOD_MAGPIE;
  if (!config || !/^\/apps\/magpie\/[A-Za-z0-9_-]+\/$/.test(config.prefix)) return;
  let prefix = config.prefix;
  const origin = config.origin;
  const upstream = config.upstream;
  const ticketPath = /^\/apps\/magpie\/[A-Za-z0-9_-]+\//;

  function mapped(value) {
    if (typeof value !== 'string' || !value || /^(?:data:|blob:|#|javascript:|mailto:|magpie:)/i.test(value)) return value;
    try {
      const url = new URL(value, document.baseURI);
      if (url.origin !== origin && url.origin !== upstream) return value;
      // A plugin's scoped capability must never be upgraded to the window's.
      if (url.origin === origin && /^\/apps\/magpie\/[A-Za-z0-9_-]+\//.test(url.pathname)
          && /^\/_magpie\/plugin\//.test(url.pathname.replace(ticketPath, '/'))) return value;
      const path = url.pathname.replace(ticketPath, '/');
      return origin + prefix + path.replace(/^\//, '') + url.search + url.hash;
    } catch { return value; }
  }

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const request = input instanceof Request ? new Request(mapped(input.url), input) : mapped(String(input));
    return nativeFetch(request, { ...init, credentials: 'omit', mode: 'cors' });
  };
  const nativeOpen = window.open.bind(window);
  window.open = (url, target, features) => nativeOpen(mapped(url), target, features);
  for (const name of ['EventSource', 'WebSocket']) {
    const Native = window[name];
    if (!Native) continue;
    window[name] = new Proxy(Native, { construct(target, args) { return Reflect.construct(target, [mapped(args[0]), ...args.slice(1)]); } });
  }
  const nativeAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    return nativeAttribute.call(this, name, /^(?:src|href|action|poster)$/i.test(name) ? mapped(value) : value);
  };
  for (const [Constructor, property] of [[HTMLImageElement, 'src'], [HTMLIFrameElement, 'src'], [HTMLScriptElement, 'src'], [HTMLLinkElement, 'href'], [HTMLAnchorElement, 'href'], [HTMLFormElement, 'action']]) {
    const descriptor = Object.getOwnPropertyDescriptor(Constructor.prototype, property);
    if (descriptor?.set) Object.defineProperty(Constructor.prototype, property, { ...descriptor, set(value) { descriptor.set.call(this, mapped(value)); } });
  }
  // HTML strings bypass attribute setters. Most icons use .src; this also
  // adapts images and links that an original plugin renders with innerHTML.
  const adapt = node => {
    if (!(node instanceof Element)) return;
    for (const element of [node, ...node.querySelectorAll('[src],[href],[action],[poster]')]) {
      for (const name of ['src', 'href', 'action', 'poster']) {
        const old = element.getAttribute(name);
        if (!old) continue;
        const next = mapped(old);
        if (next !== old) nativeAttribute.call(element, name, next);
      }
    }
  };
  new MutationObserver(records => records.forEach(record => {
    if (record.type === 'attributes') adapt(record.target);
    else record.addedNodes.forEach(adapt);
  })).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href', 'action', 'poster'] });

  // Opaque frames cannot use the host's storage or change its history.
  // Preferences stay within this window; durable data remains in Magpie.
  for (const name of ['localStorage', 'sessionStorage']) {
    const values = new Map();
    const storage = {
      get length() { return values.size; },
      key(index) { return [...values.keys()][index] ?? null; },
      getItem(key) { return values.get(String(key)) ?? null; },
      setItem(key, value) { values.set(String(key), String(value)); },
      removeItem(key) { values.delete(String(key)); },
      clear() { values.clear(); },
    };
    Object.defineProperty(window, name, { configurable: true, value: storage });
  }
  for (const name of ['replaceState', 'pushState']) {
    const native = history[name].bind(history);
    history[name] = (...args) => {
      try { return native(...args); }
      catch (error) { if (error.name !== 'SecurityError') throw error; }
    };
  }
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== origin || event.data?.type !== 'hashcod-magpie-session') return;
    if (!/^\/apps\/magpie\/[A-Za-z0-9_-]+\/$/.test(event.data.prefix)) return;
    prefix = event.data.prefix;
    const base = document.querySelector('base');
    if (base) nativeAttribute.call(base, 'href', origin + prefix);
    // Plugin documents have their own restricted capabilities and renew with the parent.
    const activePlugin = document.querySelector('#nav button[data-plugin-page].on')?.dataset.view;
    Promise.resolve(window.loadPluginPages?.()).then(() => {
      if (activePlugin && document.querySelector('#nav button[data-plugin-page].on')?.dataset.view === activePlugin) {
        window.magpie?.call(activePlugin, 'open');
      }
    });
  });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open],.sheet.open,.modal.open')) {
      window.parent.postMessage({ type: 'hashcod-magpie-close' }, origin);
    }
  });
  window.addEventListener('DOMContentLoaded', () => {
    window.parent.postMessage({ type: 'hashcod-magpie-ready' }, origin);
  }, { once: true });
})();
