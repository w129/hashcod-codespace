/* Shows the full-screen welcome before the platform and lifts it when the bottom-right button is pressed.
   Loaded synchronously at the top of <body>, so the overlay exists before the page behind it paints.
   Automated browsers (navigator.webdriver) skip it so end-to-end suites keep testing the platform itself;
   add ?intro=1 to the URL to force it. */
(function () {
  'use strict';
  var forced = /(?:^|[?&])intro=1(?:&|$)/.test(location.search);
  if (navigator.webdriver && !forced) return;
  var doc = document, body = doc.body;
  if (!body || doc.getElementById('hashcodPlatformIntro')) return;

  // Show the first page on every fresh entry and page reload. Skip it only on browser back/forward
  // restoration after it was already dismissed in this tab, or during the immediate post-login reload.
  var SEEN_KEY = 'hashcodPlatformIntroSeen';
  var AUTH_RELOAD_KEY = 'hashcodAuthTransitionReload';
  var navEntry = typeof performance !== 'undefined' && performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  var isBackForward = !!(navEntry && navEntry.type === 'back_forward');
  var isAuthReload = false;
  try {
    if (sessionStorage.getItem(AUTH_RELOAD_KEY) === '1') {
      sessionStorage.removeItem(AUTH_RELOAD_KEY);
      isAuthReload = true;
    }
  } catch (e) { /* ignore */ }
  try {
    if (!forced && (isAuthReload || (isBackForward && sessionStorage.getItem(SEEN_KEY) === '1'))) return;
    if (!/^#(entrar|crear-cuenta)$/.test(location.hash)) {
      sessionStorage.removeItem('hashcodLandingDone');
    }
  } catch (e) { /* storage blocked: always show it */ }
  function markSeen() { try { sessionStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* ignore */ } }

  var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><g transform="scale(10.66667)"><path fill="currentColor" d="M12,2c-5.185,0 -9.448,3.947 -9.95,9h6.95v-3l4,4l-4,4v-3h-6.95c0.502,5.053 4.764,9 9.95,9c5.523,0 10,-4.477 10,-10c0,-5.523 -4.477,-10 -10,-10z"/></g></svg>';
  var current = doc.currentScript, base = current && current.src ? current.src.replace(/components\/platform-intro\.js.*$/, '') : '/';

  var root = doc.createElement('div');
  root.id = 'hashcodPlatformIntro';
  root.className = 'hpi';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Bienvenida a Hashcod');
  var stage = doc.createElement('div');
  stage.className = 'hpi-stage';
  // Paleta atmosférica Charcoal Black (#F7F7F7, #C8C8C8, #7E7E7E, #2B2B2B) con barrido en curva S y grano mate fino.
  var backdrop = doc.createElement('div');
  backdrop.className = 'hpi-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.innerHTML =
    '<svg class="hpi-backdrop-svg" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
      '<defs>' +
        '<linearGradient id="hpiMidWave" x1="22%" y1="0%" x2="84%" y2="100%">' +
          '<stop offset="0%" stop-color="#d8d8d8" stop-opacity="0.22"/>' +
          '<stop offset="36%" stop-color="#c8c8c8" stop-opacity="0.68"/>' +
          '<stop offset="72%" stop-color="#7e7e7e" stop-opacity="0.92"/>' +
          '<stop offset="100%" stop-color="#2b2b2b" stop-opacity="0.98"/>' +
        '</linearGradient>' +
        '<linearGradient id="hpiDeepWave" x1="0%" y1="0%" x2="100%" y2="100%">' +
          '<stop offset="0%" stop-color="#2f2f2f"/>' +
          '<stop offset="52%" stop-color="#252525"/>' +
          '<stop offset="100%" stop-color="#151515"/>' +
        '</linearGradient>' +
        '<linearGradient id="hpiRidgeGlow" x1="0%" y1="100%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="#f7f7f7" stop-opacity="0"/>' +
          '<stop offset="48%" stop-color="#f7f7f7" stop-opacity="0.52"/>' +
          '<stop offset="100%" stop-color="#f7f7f7" stop-opacity="0.08"/>' +
        '</linearGradient>' +
        '<filter id="hpiSoftBlur" x="-12%" y="-12%" width="124%" height="124%">' +
          '<feGaussianBlur stdDeviation="28"/>' +
        '</filter>' +
        '<filter id="hpiGrainFilter" x="0%" y="0%" width="100%" height="100%">' +
          '<feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="3" stitchTiles="stitch"/>' +
          '<feColorMatrix type="saturate" values="0"/>' +
        '</filter>' +
        '<filter id="hpiLiquidGlassFilter" x="-15%" y="-25%" width="130%" height="150%" color-interpolation-filters="sRGB">' +
          '<feTurbulence type="fractalNoise" baseFrequency="0.015 0.048" numOctaves="2" seed="7" result="lensNoise"/>' +
          '<feGaussianBlur in="lensNoise" stdDeviation="3.5" result="smoothLens"/>' +
          '<feDisplacementMap in="SourceGraphic" in2="smoothLens" scale="6" xChannelSelector="R" yChannelSelector="G"/>' +
        '</filter>' +
      '</defs>' +
      '<path d="M1320,-40 C1130,205 1055,480 820,640 C570,810 260,715 -60,805 L-60,960 L1660,960 L1660,-40 Z" fill="url(#hpiMidWave)" filter="url(#hpiSoftBlur)"/>' +
      '<path d="M1298,-20 C1108,225 1035,490 802,645 C558,808 258,718 -40,802" fill="none" stroke="url(#hpiRidgeGlow)" stroke-width="28" filter="url(#hpiSoftBlur)"/>' +
      '<path d="M-40,740 C240,685 520,768 830,735 C1145,702 1350,602 1640,562 L1640,940 L-40,940 Z" fill="url(#hpiDeepWave)"/>' +
      '<rect width="1600" height="900" filter="url(#hpiGrainFilter)" opacity="0.055"/>' +
    '</svg>';
  stage.appendChild(backdrop);

  // Encuadre lateral bilateral asimétrico de ramas de árbol con hojas negras (tinta monocroma transparente).
  var trees = doc.createElement('div');
  trees.className = 'hpi-trees';
  trees.setAttribute('aria-hidden', 'true');
  [
    ['left', 'assets/intro/tree-branch-left.webp?v=1', 767, 886],
    ['right', 'assets/intro/tree-branch-right.webp?v=1', 798, 686],
  ].forEach(function (spec) {
    var branch = doc.createElement('img');
    branch.className = 'hpi-tree hpi-tree--' + spec[0];
    branch.src = base + spec[1];
    branch.alt = '';
    branch.width = spec[2];
    branch.height = spec[3];
    branch.decoding = 'sync';
    branch.draggable = false;
    branch.addEventListener('error', function () { branch.hidden = true; }, { once: true });
    trees.appendChild(branch);
  });
  stage.appendChild(trees);

  var title = doc.createElement('h1');
  title.className = 'hpi-map-title';
  title.textContent = 'Tokenization';
  stage.appendChild(title);
  // Nube de logos en movimiento (como LogoCloudMarquee: una fila que se desplaza sin fin, con los bordes difuminados), con las IA
  // del mundo. Logos monocromos de Lobe Icons (github.com/lobehub/lobe-icons, MIT) y el de Higgsfield, en assets/intro/ai/.
  // La lista va dos veces seguidas para que el bucle no tenga salto; la segunda copia se oculta a los lectores de pantalla.
  var AI_LOGOS = [['claude', 'Claude'], ['openai', 'ChatGPT'], ['gemini', 'Gemini'], ['hermesagent', 'Hermes'], ['deepseek', 'DeepSeek'],
    ['higgsfield', 'Higgsfield'], ['grok', 'Grok'], ['mistral', 'Mistral'], ['metaai', 'Meta AI'], ['perplexity', 'Perplexity'],
    ['midjourney', 'Midjourney'], ['huggingface', 'Hugging Face'], ['qwen', 'Qwen'], ['copilot', 'Copilot'], ['kling', 'Kling'], ['suno', 'Suno']];
  var cloud = doc.createElement('div');
  cloud.className = 'hpi-logos';
  cloud.style.setProperty('--hpi-logos-duration', '20s');
  var track = doc.createElement('div');
  track.className = 'hpi-logos-track';
  [false, true].forEach(function (copy) {
    var list = doc.createElement('ul');
    list.className = 'hpi-logos-list';
    if (copy) list.setAttribute('aria-hidden', 'true'); else list.setAttribute('aria-label', 'Inteligencias artificiales');
    AI_LOGOS.forEach(function (item) {
      var li = doc.createElement('li');
      var img = doc.createElement('img');
      img.src = base + 'assets/intro/ai/' + item[0] + '.svg';
      img.alt = ''; img.width = 28; img.height = 28; img.decoding = 'async'; img.draggable = false;
      var name = doc.createElement('span');
      name.textContent = item[1];
      li.appendChild(img); li.appendChild(name);
      list.appendChild(li);
    });
    track.appendChild(list);
  });
  cloud.appendChild(track);
  stage.appendChild(cloud);
  var button = doc.createElement('button');
  button.id = 'hashcodPlatformIntroEnter';
  button.className = 'hpi-enter';
  button.type = 'button';
  button.setAttribute('aria-label', 'Entrar a la plataforma');
  button.innerHTML = svg + '<span class="hpi-sr">Entrar a la plataforma</span>';
  var logo = doc.createElement('img');
  logo.className = 'hpi-logo';
  logo.src = base + 'assets/intro/hashcod-logo.webp?v=20261011-9';
  logo.width = 778; logo.height = 154; logo.decoding = 'async';
  logo.alt = 'Hashcod Codespace · PSOT · Registro de comprobación';
  root.appendChild(stage); root.appendChild(logo); root.appendChild(button);

  // Arriba a la derecha: una fila con el ticker de HSC y, a su derecha, la versión de la plataforma.
  var topbar = doc.createElement('div');
  topbar.className = 'hpi-topbar';
  root.appendChild(topbar);

  // Ticker de HSC, adaptado sin framework del Ticker de Kibo UI (kibo-ui.com, MIT, por Hayden Bleasel): icono redondo de 28 px con
  // borde (aquí el icono de la plataforma tal cual, favicon.svg), símbolo, precio en gris y el alza en verde con su triángulo.
  (function ticker() {
    var t = doc.createElement('div');
    t.className = 'hpi-ticker';
    t.setAttribute('role', 'group');
    t.setAttribute('aria-label', 'HSC: 234.06, sube $34.02');
    var icon = doc.createElement('span');
    icon.className = 'hpi-ticker-icon';
    var img = doc.createElement('img');
    img.src = base + 'favicon.svg?v=10'; img.alt = ''; img.width = 28; img.height = 28; img.decoding = 'async'; img.draggable = false;
    icon.appendChild(img);
    var symbol = doc.createElement('span');
    symbol.className = 'hpi-ticker-symbol'; symbol.textContent = 'HSC';
    var price = doc.createElement('span');
    price.className = 'hpi-ticker-price'; price.textContent = '234.06';
    var change = doc.createElement('span');
    change.className = 'hpi-ticker-change is-up';
    change.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M24 22h-24l12-20z"/></svg>';
    change.appendChild(doc.createTextNode('$34.02'));
    t.appendChild(icon); t.appendChild(symbol); t.appendChild(price); t.appendChild(change);
    topbar.appendChild(t);
  })();

  // Control de versiones arriba a la derecha (docs/VERSIONS.md): la versión de la plataforma, que sube con cada cambio
  // (scripts/release-version.py → version.json; el servidor la deja en #hashcodRelease). Adaptación sin framework del ReleaseBadge
  // de jalco-ui (ui.justinlevine.me, MIT, por Justin Levine): insignia «inline» con su icono de etiqueta, el divisor y la fecha
  // relativa, y su disposición «card» para el detalle, aquí con el historial de cambios en lugar del enlace a GitHub.
  (function releaseBadge() {
    var data = null;
    try { data = JSON.parse((doc.getElementById('hashcodRelease') || {}).textContent || 'null'); } catch (e) { data = null; }
    if (!data || !/^\d+\.\d+\.\d+$/.test(String(data.version))) return;
    var ns = 'http://www.w3.org/2000/svg';
    function icon(kind) {
      var svgEl = doc.createElementNS(ns, 'svg');
      svgEl.setAttribute('viewBox', '0 0 16 16'); svgEl.setAttribute('aria-hidden', 'true'); svgEl.setAttribute('focusable', 'false');
      var path = doc.createElementNS(ns, 'path');
      if (kind === 'tag') {
        svgEl.setAttribute('fill', 'currentColor');
        path.setAttribute('d', 'M1 7.775V2.75C1 1.784 1.784 1 2.75 1h5.025c.464 0 .91.184 1.238.513l6.25 6.25a1.75 1.75 0 0 1 0 2.474l-5.026 5.026a1.75 1.75 0 0 1-2.474 0l-6.25-6.25A1.752 1.752 0 0 1 1 7.775Zm1.5 0c0 .066.026.13.073.177l6.25 6.25a.25.25 0 0 0 .354 0l5.025-5.025a.25.25 0 0 0 0-.354l-6.25-6.25a.25.25 0 0 0-.177-.073H2.75a.25.25 0 0 0-.25.25ZM6 5a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z');
      } else {
        svgEl.setAttribute('fill', 'none'); svgEl.setAttribute('stroke', 'currentColor'); svgEl.setAttribute('stroke-width', '1.5');
        svgEl.setAttribute('stroke-linecap', 'round'); svgEl.setAttribute('stroke-linejoin', 'round');
        var rect = doc.createElementNS(ns, 'rect');
        rect.setAttribute('x', '2'); rect.setAttribute('y', '3'); rect.setAttribute('width', '12'); rect.setAttribute('height', '11'); rect.setAttribute('rx', '1.5');
        svgEl.appendChild(rect);
        path.setAttribute('d', 'M5 1v3M11 1v3M2 7h12');
      }
      svgEl.appendChild(path);
      return svgEl;
    }
    function el(tag, cls, text) { var n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
    // Fecha relativa en español, como formatRelativeDate de jalco-ui.
    function ago(iso) {
      var t = Date.parse(iso || ''); if (!isFinite(t)) return '';
      var days = Math.floor((Date.now() - t) / 86400000);
      if (days <= 0) return 'hoy';
      if (days === 1) return 'ayer';
      if (days < 30) return 'hace ' + days + ' días';
      if (days < 365) { var m = Math.floor(days / 30); return 'hace ' + m + (m === 1 ? ' mes' : ' meses'); }
      var y = Math.floor(days / 365); return 'hace ' + y + (y === 1 ? ' año' : ' años');
    }
    function fullDate(iso) {
      var t = Date.parse(iso || ''); if (!isFinite(t)) return '';
      try { return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(t)); } catch (e) { return ''; }
    }
    var tag = 'v' + data.version, pre = data.channel === 'pre';
    var wrap = el('div', 'hpi-release');
    var badge = el('button', 'hpi-release-badge');
    badge.type = 'button'; badge.id = 'hashcodReleaseBadge';
    badge.setAttribute('aria-expanded', 'false'); badge.setAttribute('aria-controls', 'hashcodReleaseCard');
    badge.setAttribute('aria-label', 'Versión ' + data.version + (pre ? ' (prueba previa)' : '') + ': ver los cambios');
    badge.appendChild(icon('tag'));
    badge.appendChild(el('span', 'hpi-release-tag', tag));
    if (pre) badge.appendChild(el('span', 'hpi-release-pre', 'pre'));
    var when = ago(data.publishedAt);
    if (when) { badge.appendChild(el('span', 'hpi-release-divider')); badge.appendChild(el('span', 'hpi-release-date', when)); }
    wrap.appendChild(badge);

    var card = el('div', 'hpi-release-card');
    card.id = 'hashcodReleaseCard'; card.hidden = true;
    card.setAttribute('role', 'region'); card.setAttribute('aria-label', 'Control de versiones');
    var history = Array.isArray(data.history) ? data.history : [];
    var current = history[0] && history[0].version === data.version ? history[0] : null;
    var head = el('div', 'hpi-release-card-head');
    var title = el('div', 'hpi-release-card-tag');
    title.appendChild(icon('tag')); title.appendChild(el('strong', null, tag));
    title.appendChild(el('span', pre ? 'hpi-release-pre' : 'hpi-release-stable', pre ? 'pre-release' : 'estable'));
    head.appendChild(title);
    card.appendChild(head);
    card.appendChild(el('p', 'hpi-release-name', (current && current.title) || data.product || 'Hashcod Codespace'));
    if (data.publishedAt) {
      var meta = el('p', 'hpi-release-meta');
      meta.appendChild(icon('calendar'));
      meta.appendChild(el('span', null, fullDate(data.publishedAt) + (when ? ' · ' + when : '')));
      card.appendChild(meta);
    }
    if (current && current.changes && current.changes.length) {
      var list = el('ul', 'hpi-release-changes');
      current.changes.forEach(function (c) { list.appendChild(el('li', null, c)); });
      card.appendChild(list);
    }
    var older = history.filter(function (h) { return h.version !== data.version; }).slice(0, 5);
    if (older.length) {
      card.appendChild(el('p', 'hpi-release-eyebrow', 'Versiones anteriores'));
      var ol = el('ul', 'hpi-release-older');
      older.forEach(function (h) {
        var li = el('li');
        li.appendChild(el('span', 'hpi-release-older-tag', 'v' + h.version));
        li.appendChild(el('span', 'hpi-release-older-title', h.title || ''));
        li.appendChild(el('span', 'hpi-release-older-date', ago(h.publishedAt)));
        ol.appendChild(li);
      });
      card.appendChild(ol);
    }
    wrap.appendChild(card);
    topbar.appendChild(wrap);

    var rippleTimer = 0;
    function triggerRipple(clientX, clientY) {
      if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var r = badge.getBoundingClientRect();
      var px = (clientX != null && r.width) ? ((clientX - r.left) / r.width) * 100 : 50;
      var py = (clientY != null && r.height) ? ((clientY - r.top) / r.height) * 100 : 50;
      badge.style.setProperty('--press-x', Math.max(8, Math.min(92, px)).toFixed(1) + '%');
      badge.style.setProperty('--press-y', Math.max(12, Math.min(88, py)).toFixed(1) + '%');
      badge.classList.remove('is-rippling');
      void badge.offsetWidth;
      badge.classList.add('is-rippling');
      clearTimeout(rippleTimer);
      rippleTimer = setTimeout(function () { badge.classList.remove('is-rippling'); }, 720);
    }
    badge.addEventListener('pointerdown', function (e) { triggerRipple(e.clientX, e.clientY); }, { passive: true });
    badge.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') triggerRipple(null, null);
    });
    function setOpen(open) {
      card.hidden = !open;
      badge.setAttribute('aria-expanded', open ? 'true' : 'false');
      wrap.classList.toggle('is-open', open);
    }
    badge.addEventListener('click', function (e) { e.stopPropagation(); setOpen(card.hidden); });
    root.addEventListener('click', function (e) { if (!wrap.contains(e.target)) setOpen(false); });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !card.hidden) { e.preventDefault(); e.stopPropagation(); setOpen(false); badge.focus(); }
    });
  })();

  // Reflejo especular rasante que acompaña al puntero sobre las cápsulas Liquid Glass de arriba a la derecha.
  topbar.addEventListener('pointermove', function (e) {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var targets = topbar.querySelectorAll('.hpi-ticker, .hpi-release-badge, .hpi-release-card:not([hidden])');
    for (var i = 0; i < targets.length; i++) {
      var glass = targets[i], r = glass.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      var x = Math.max(-20, Math.min(120, ((e.clientX - r.left) / r.width) * 100));
      var y = Math.max(-40, Math.min(140, ((e.clientY - r.top) / r.height) * 100));
      glass.style.setProperty('--lg-x', x.toFixed(1) + '%');
      glass.style.setProperty('--lg-y', y.toFixed(1) + '%');
    }
  }, { passive: true });
  topbar.addEventListener('pointerleave', function () {
    var targets = topbar.querySelectorAll('.hpi-ticker, .hpi-release-badge, .hpi-release-card');
    for (var i = 0; i < targets.length; i++) {
      targets[i].style.removeProperty('--lg-x');
      targets[i].style.removeProperty('--lg-y');
    }
  }, { passive: true });
  // Child of <html>, not of <body>: a transform, filter or contain on <body> (or an ancestor) would otherwise become the containing block of
  // this fixed overlay and shrink it to the body's box, leaving a strip of the platform visible beside and below the welcome.
  doc.documentElement.appendChild(root);

  // Keep the platform behind the welcome out of reach of the keyboard and screen readers until it lifts.
  var held = [], html = doc.documentElement, saved = [html.style.overflow, body.style.overflow];
  function hold(node) {
    // The React visitor landing supersedes this legacy welcome when it appears.
    // Never mark its mount inert: mobile touch/click events are then suppressed even when it is visually on top.
    if (node.id === 'hashcodLandingMount') return;
    if (node !== root && node.nodeType === 1 && node.tagName !== 'SCRIPT' && node.tagName !== 'LINK' && !node.inert) { node.inert = true; held.push(node); }
  }
  // This script runs before the rest of <body> is parsed, so watch for the nodes that arrive afterwards.
  var watcher = new MutationObserver(function (records) {
    records.forEach(function (record) { Array.prototype.forEach.call(record.addedNodes, hold); });
  });
  watcher.observe(body, { childList: true });
  Array.prototype.forEach.call(body.children, hold);
  html.style.setProperty('overflow', 'hidden', 'important');
  body.style.setProperty('overflow', 'hidden', 'important');
  var focus = function () { try { button.focus({ preventScroll: true }); } catch (e) { button.focus(); } };
  focus();

  // The entry control is available even if the map module cannot load.
  var leaving = false;
  var animation = null;
  import(base + 'components/platform-intro-map.mjs?v=1').then(function (module) {
    if (!leaving && root.isConnected) animation = module.mountMap(stage);
  }).catch(function () { /* the intro still works without the map */ });

  function enter(immediate) {
    if (leaving) return;
    leaving = true;
    markSeen();
    root.classList.add('is-leaving');
    window.dispatchEvent(new CustomEvent('hashcod:platform-intro-enter'));
    var finish = function () {
      if (!root.parentNode) return;
      watcher.disconnect();
      if (animation) animation.stop();
      root.parentNode.removeChild(root);
      // Release only what this welcome held. While the policy is still unaccepted the platform must stay locked
      // (everything but the consent footer), and policy-consent.js releases those nodes once it is accepted.
      var policyLocked = body.classList.contains('hpc-locked');
      held.forEach(function (node) {
        if (policyLocked && node.id !== 'd5PreviewPolicyFooter') { node.dataset.hpcInert = '1'; return; }
        node.inert = false;
      });
      body.style.overflow = saved[1];
      if (!html.classList.contains('hlp-open')) {
        html.style.overflow = saved[0];
      } else {
        html.style.overflow = 'hidden';
      }
      window.dispatchEvent(new CustomEvent('hashcod:platform-intro-done'));
    };
    if (immediate === true) {
      finish();
    } else {
      root.addEventListener('transitionend', finish, { once: true });
      setTimeout(finish, 800); // also covers reduced-motion / no transition
    }
  }
  button.addEventListener('click', function () { enter(false); });
  window.addEventListener('pageshow', function (e) {
    if (e.persisted && !forced) {
      try { if (sessionStorage.getItem(SEEN_KEY) === '1') enter(true); } catch (_) { /* ignore */ }
    }
  });
})();
