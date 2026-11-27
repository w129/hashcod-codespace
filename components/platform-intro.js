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

  // Once dismissed, remember it for the rest of this browser tab's session (sessionStorage, not a cookie:
  // a fresh visit later still gets the welcome). Without this, the browser's back/forward cache (bfcache)
  // can restore this page exactly as it looked before the "Entrar" click — overlay undismissed, from the
  // top — making it look like the welcome "goes back to the start" every time the user navigates back.
  var SEEN_KEY = 'hashcodPlatformIntroSeen';
  try { if (!forced && sessionStorage.getItem(SEEN_KEY) === '1') return; } catch (e) { /* storage blocked: always show it */ }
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
      html.style.overflow = saved[0];
      body.style.overflow = saved[1];
      window.dispatchEvent(new CustomEvent('hashcod:platform-intro-done'));
    };
    if (immediate === true) {
      // The new visitor landing is already mounted: remove the old overlay
      // synchronously instead of waiting for a transition that blocks taps.
      finish();
    } else {
      root.addEventListener('transitionend', finish, { once: true });
      setTimeout(finish, 800); // also covers reduced-motion / no transition
    }
  }
  button.addEventListener('click', enter);
  // React only signals this when the visitor-only DitherField is actually visible.
  // Signed-in users keep the existing legacy welcome flow unchanged.
  window.addEventListener('hashcod:landing-visible', function () { enter(true); }, { once: true });
})();
