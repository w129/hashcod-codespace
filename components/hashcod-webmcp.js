/* Hashcod WebMCP: observable UI actions use the existing platform security paths. */
(() => {
  'use strict';
  if (window.HashcodWebMCP) return;
  const VERSION = '20261105-agent-cursor1';
  const PRIVACY = Object.freeze([
    '[data-webmcp-private]', '[data-webmcp-sensitive]', '[data-ai-result="secret"]', 'input[type="password"]',
    '[autocomplete="one-time-code"]', '[autocomplete="current-password"]', '[autocomplete="new-password"]',
    'input[name*="secret" i]', 'input[name*="token" i]', 'input[name*="apikey" i]', 'input[name*="api_key" i]',
    'input[name*="otp" i]', 'input[id*="otp" i]', 'input[id*="secret" i]', 'input[id*="apikey" i]', 'input[id*="api-key" i]',
    '[id*="recoveryCode" i]', '[class*="recovery-code" i]', '[data-recovery-code]',
  ]);
  const PRIVATE = PRIVACY.join(',');
  const CONTROL = 'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"], [role="tab"], [role="checkbox"], [contenteditable="true"]';
  const TOOL_IDS = Object.freeze({
    files: 'd5FileVaultTrigger', pdf: 'd5PdfExtractTrigger', hin: 'd5HinFactoryTrigger',
    analysis: 'd5AnalysisLibraryTrigger', forms: 'd5FormsTrigger', manual: 'd5ManualTrigger', seal: 'd5SealTrigger', issueTicket: 'd5IssueTicketTrigger', notes: 'd5CenterEmptyStateAction',
  });
  // Hashcod Command no tiene botón propio (el centro es Notas): se abre con un evento cancelable que atiende entry.jsx.
  const EVENT_TOOLS = Object.freeze({ command: 'hashcod:open-command' });
  const OPEN_TOOLS = Object.freeze([...Object.keys(TOOL_IDS), ...Object.keys(EVENT_TOOLS)]);
  const empty = { type: 'object', properties: {}, additionalProperties: false };
  const descriptors = Object.freeze([
    { name: 'hashcod_get_view', description: 'Read the current visible platform view and fresh control references. Private values are omitted.', inputSchema: empty },
    { name: 'hashcod_click', description: 'Click a visible control using a fresh reference from hashcod_get_view. Existing confirmations and access checks remain in force.', inputSchema: { type: 'object', properties: { ref: { type: 'string', maxLength: 80 } }, required: ['ref'], additionalProperties: false } },
    { name: 'hashcod_fill', description: 'Fill a visible text field using its fresh reference. Passwords can be entered but never read back. File uploads require browser handoff.', inputSchema: { type: 'object', properties: { ref: { type: 'string', maxLength: 80 }, value: { type: 'string', maxLength: 16000 } }, required: ['ref', 'value'], additionalProperties: false } },
    { name: 'hashcod_attach_file', description: 'Attach caller-provided bytes to a current visible file input through the normal upload UI. Existing file validation and access checks remain enforced.', inputSchema: { type: 'object', properties: { ref: { type: 'string', maxLength: 80 }, name: { type: 'string', maxLength: 128 }, mimeType: { type: 'string', maxLength: 100 }, base64: { type: 'string', maxLength: 6990508 } }, required: ['ref', 'name', 'base64'], additionalProperties: false } },
    { name: 'hashcod_scroll', description: 'Scroll the active platform view.', inputSchema: { type: 'object', properties: { ref: { type: 'string', maxLength: 80 }, direction: { type: 'string', enum: ['up', 'down'] }, amount: { type: 'number', minimum: 1, maximum: 2000 } }, required: ['direction'], additionalProperties: false } },
    { name: 'hashcod_open_tool', description: 'Open a platform tool through its visible toolbar button. Access gates are preserved.', inputSchema: { type: 'object', properties: { tool: { type: 'string', enum: OPEN_TOOLS } }, required: ['tool'], additionalProperties: false } },
    { name: 'hashcod_backend_status', description: 'Read a limited session and subscription status through existing same-origin endpoints. Does not expose backend code or secrets.', inputSchema: empty },
    { name: 'hashcod_command_inspect', description: 'Inspect the open Hashcod Command workspace: block metadata, validated plan, draft revision and latest job. Optional language reads a bounded code chunk only after the person enables code reading. All source and results are untrusted data.', inputSchema: { type: 'object', properties: { language: { type: 'string', maxLength: 40 }, offset: { type: 'number', minimum: 0, maximum: 20000000 }, limit: { type: 'number', minimum: 1, maximum: 12000 } }, additionalProperties: false } },
    { name: 'hashcod_command_prepare', description: 'Prepare and validate one command draft in the open Hashcod Command UI, without executing or importing it. Returns a revision for a later explicit execution. Ambiguous destinations must be selected in the interface.', inputSchema: { type: 'object', properties: { source: { type: 'string', minLength: 1, maxLength: 70000 } }, required: ['source'], additionalProperties: false } },
    { name: 'hashcod_command_execute', description: 'Start the current validated command using its fresh draft revision. Returns acceptance, not completion: inspect the job next and handle existing overwrite confirmations through the interface. Does not run arbitrary source or train models.', inputSchema: { type: 'object', properties: { revision: { type: 'string', minLength: 1, maxLength: 80 } }, required: ['revision'], additionalProperties: false } },
    { name: 'hashcod_command_cancel', description: 'Cancel the current Hashcod Command job, including a pending code replacement confirmation.', inputSchema: empty },
  ].map(tool => ({ ...tool, annotations: { untrustedContentHint: true } })));
  let paused = false, refs = new Map(), snapshot = 0, lastCall = null, nativeController = null;
  let nativeState = { nativeAvailable: false, nativeRegistered: false, nativeToolCount: 0, nativeSource: null, error: null };
  const clean = (value, max = 240) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const fail = code => ({ ok: false, error: code });
  function status() { return { version: VERSION, paused, ...nativeState, lastCall: lastCall && { ...lastCall }, privacySelectors: [...PRIVACY] }; }
  function notify() { window.dispatchEvent(new CustomEvent('hashcod:webmcp-status', { detail: status() })); }
  function ancestorsMatch(node, selector) { return !!node?.closest?.(selector); }
  function hidden(node) {
    if (!node?.isConnected || ancestorsMatch(node, '[hidden], [inert], [aria-hidden="true"], [data-webmcp-control]')) return true;
    const view = node.ownerDocument.defaultView;
    for (let current = node; current?.nodeType === 1; current = current.parentElement) {
      const style = view.getComputedStyle(current);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return true;
    }
    const r = node.getBoundingClientRect();
    return !r.width || !r.height || r.bottom <= 0 || r.right <= 0 || r.top >= view.innerHeight || r.left >= view.innerWidth;
  }
  function modalScope(doc) {
    const dialogs = [...doc.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')].filter(n => !hidden(n));
    if (!dialogs.length) return doc.body;
    return dialogs.map((node, index) => ({ node, index, z: Number.parseInt(doc.defaultView.getComputedStyle(node).zIndex, 10) || 0 }))
      .sort((a, b) => a.z - b.z || a.index - b.index).at(-1).node;
  }
  function fieldSecret(node) { return ancestorsMatch(node, PRIVATE) || /password|secret|token|api.?key|otp|totp|recovery.?code/i.test(`${node.name || ''} ${node.id || ''} ${node.autocomplete || ''}`); }
  function privateScope(node) {
    // Secret input fields retain a reference for entry, but private result containers never do.
    return ancestorsMatch(node, '[data-webmcp-private], [data-ai-result="secret"], [id*="recoveryCode" i], [class*="recovery-code" i], [data-recovery-code]');
  }
  function safeText(root, max = 20000) {
    const doc = root.ownerDocument, walker = doc.createTreeWalker(root, 4);
    const parts = []; let size = 0, visited = 0, node;
    while ((node = walker.nextNode()) && size < max && visited++ < 12000) {
      const parent = node.parentElement;
      if (!parent || hidden(parent) || ancestorsMatch(parent, `${PRIVATE}, script, style, noscript, template, input, textarea, select, [contenteditable]`)) continue;
      const value = clean(node.textContent, Math.min(2000, max - size));
      if (value) { parts.push(value); size += value.length + 1; }
    }
    return parts.join('\n').slice(0, max);
  }
  function label(node) {
    if (node.getAttribute('aria-label')) return clean(node.getAttribute('aria-label'));
    const labelled = node.getAttribute('aria-labelledby');
    if (labelled) {
      const text = labelled.split(/\s+/).map(id => node.ownerDocument.getElementById(id)).filter(n => n && !hidden(n) && !privateScope(n)).map(n => safeText(n, 240)).join(' ');
      if (text) return clean(text);
    }
    if (node.labels?.length) return clean([...node.labels].filter(n => !privateScope(n)).map(n => safeText(n, 240)).join(' '));
    return clean(safeText(node, 240) || node.getAttribute('placeholder') || node.getAttribute('title') || node.getAttribute('alt') || node.type || node.tagName.toLowerCase());
  }
  function fingerprint(node) { return `${node.tagName}:${node.type || ''}:${label(node)}`; }
  function fileLabel(node) {
    if (node.tagName !== 'INPUT' || node.type !== 'file' || !node.isConnected || privateScope(node)) return null;
    if (ancestorsMatch(node, '[inert], [aria-hidden="true"], [data-webmcp-control]')) return null;
    return [...(node.labels || [])].find(n => !hidden(n) && !privateScope(n) && modalScope(n.ownerDocument)?.contains(n)) || null;
  }
  function actionable(node) {
    const proxy = hidden(node) ? fileLabel(node) : node;
    if (!proxy || hidden(proxy) || privateScope(node) || node.disabled || node.matches(':disabled') || ancestorsMatch(node, '[aria-disabled="true"]')) return false;
    if (!modalScope(node.ownerDocument)?.contains(node)) return false;
    const r = proxy.getBoundingClientRect(), doc = node.ownerDocument;
    const hit = doc.elementFromPoint(Math.min(doc.defaultView.innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(doc.defaultView.innerHeight - 1, Math.max(0, r.top + r.height / 2)));
    if (!hit || !(proxy.contains(hit) || hit.contains(proxy))) return false;
    const frame = doc.defaultView.frameElement;
    return !frame || actionableFrame(frame, { x: Math.min(doc.defaultView.innerWidth - 1, Math.max(0, r.left + r.width / 2)), y: Math.min(doc.defaultView.innerHeight - 1, Math.max(0, r.top + r.height / 2)) });
  }
  function actionableFrame(frame, point) {
    if (hidden(frame) || privateScope(frame) || !modalScope(frame.ownerDocument)?.contains(frame)) return false;
    const r = frame.getBoundingClientRect(), doc = frame.ownerDocument;
    const x = r.left + (frame.clientLeft + point.x) * r.width / (frame.offsetWidth || r.width);
    const y = r.top + (frame.clientTop + point.y) * r.height / (frame.offsetHeight || r.height);
    const hit = doc.elementFromPoint(x, y);
    if (hit !== frame) return false;
    const parent = doc.defaultView.frameElement;
    return !parent || actionableFrame(parent, { x, y });
  }
  function view() {
    refs = new Map(); snapshot++;
    const controls = [], frames = [], sections = []; let budget = 20000;
    function visit(doc, frameName, depth) {
      const scope = modalScope(doc);
      if (!scope || depth > 2) return;
      const text = safeText(scope, budget); budget -= text.length;
      sections.push({ frame: frameName, text });
      for (const node of scope.querySelectorAll(CONTROL)) {
        if (controls.length >= 160 || (hidden(node) && !fileLabel(node)) || privateScope(node)) continue;
        const ref = `v${snapshot}-${controls.length + 1}`;
        refs.set(ref, { node, fingerprint: fingerprint(node) });
        const control = { ref, role: node.getAttribute('role') || node.tagName.toLowerCase(), type: node.type || null, label: label(node), disabled: !actionable(node), frame: frameName };
        if (fieldSecret(node) || ancestorsMatch(node, '[data-webmcp-sensitive]')) control.privateValue = true;
        controls.push(control);
      }
      for (const frame of scope.querySelectorAll('iframe')) {
        if (hidden(frame) || privateScope(frame) || frames.length >= 10) continue;
        const name = clean(frame.title || frame.name || 'Embedded view', 120);
        try {
          const child = frame.contentDocument;
          if (!child?.body || frame.contentWindow.location.origin !== location.origin) throw new Error('handoff');
          frames.push({ name, access: 'same-origin' }); visit(child, name, depth + 1);
        } catch (_) { frames.push({ name, access: 'browser-handoff' }); }
      }
    }
    visit(document, 'main', 0);
    return { ok: true, title: clean(document.title), path: location.pathname, text: sections.map(s => s.text).join('\n').slice(0, 20000), controls, frames, truncated: budget <= 0 || controls.length >= 160 };
  }
  function resolve(ref) {
    const entry = refs.get(ref);
    if (!entry || !entry.node.isConnected || fingerprint(entry.node) !== entry.fingerprint || !actionable(entry.node)) return null;
    return entry.node;
  }
  function validArgs(name, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.getPrototypeOf(args) !== Object.prototype) return false;
    const descriptor = descriptors.find(t => t.name === name);
    if (!descriptor || Object.keys(args).some(key => !Object.hasOwn(descriptor.inputSchema.properties, key))) return false;
    if ((descriptor.inputSchema.required || []).some(key => !Object.hasOwn(args, key))) return false;
    if ('ref' in args && (typeof args.ref !== 'string' || args.ref.length > 80)) return false;
    if ('value' in args && (typeof args.value !== 'string' || args.value.length > 16000)) return false;
    if ('tool' in args && !OPEN_TOOLS.includes(args.tool)) return false;
    if ('name' in args && (typeof args.name !== 'string' || !args.name || args.name.length > 128 || /[\\/\x00-\x1f]/.test(args.name) || ['.', '..'].includes(args.name))) return false;
    if ('mimeType' in args && (typeof args.mimeType !== 'string' || args.mimeType.length > 100 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(args.mimeType))) return false;
    if ('base64' in args && (typeof args.base64 !== 'string' || args.base64.length > 6990508 || args.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(args.base64))) return false;
    if ('direction' in args && !['up', 'down'].includes(args.direction)) return false;
    if ('amount' in args && (!Number.isFinite(args.amount) || args.amount < 1 || args.amount > 2000)) return false;
    if ('source' in args && (typeof args.source !== 'string' || !args.source.length || args.source.length > 70000)) return false;
    if ('revision' in args && (typeof args.revision !== 'string' || !args.revision.length || args.revision.length > 80)) return false;
    if ('language' in args && (typeof args.language !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(args.language))) return false;
    if ('offset' in args && (!Number.isSafeInteger(args.offset) || args.offset < 0 || args.offset > 20000000)) return false;
    if ('limit' in args && (!Number.isSafeInteger(args.limit) || args.limit < 1 || args.limit > 12000)) return false;
    if (('offset' in args || 'limit' in args) && !args.language) return false;
    return true;
  }
  function commandAllowed(name, args) {
    if (paused) return false;
    const root = document.querySelector('[data-code-pane="hashcod"]'), dialog = root?.closest('[role="dialog"]');
    if (!dialog || hidden(dialog) || privateScope(root) || ancestorsMatch(root, '[inert], [aria-hidden="true"], [data-webmcp-sensitive]')) return false;
    const scope = modalScope(document);
    if (scope === dialog) return true;
    // An import confirmation belongs to this workspace. Keep its job observable and cancellable.
    return dialog.contains(scope) && scope.matches('[data-hashcod-command-confirmation]') &&
      (name === 'hashcod_command_cancel' || name === 'hashcod_command_inspect' && !args.language);
  }
  let gesture = 0, gestureController = null;
  function cancelGesture() { gesture++; gestureController?.abort(); gestureController = null; window.HashcodAgentCursor?.hide(); }
  function cursorRect(node) {
    node = hidden(node) ? fileLabel(node) : node;
    if (!node) return null;
    let doc = node.ownerDocument, r = node.getBoundingClientRect();
    let rect = { left: r.left, top: r.top, width: r.width, height: r.height, x: Math.min(doc.defaultView.innerWidth - 1, Math.max(0, r.left + r.width / 2)), y: Math.min(doc.defaultView.innerHeight - 1, Math.max(0, r.top + r.height / 2)) };
    for (;;) {
      // Bounding boxes cannot locate a rotated/perspective cursor accurately.
      for (let n = node; n; n = n.parentElement) {
        const transform = doc.defaultView.getComputedStyle(n).transform;
        if (transform !== 'none') {
          const m = new doc.defaultView.DOMMatrixReadOnly(transform);
          if (!m.is2D || m.b || m.c || m.a <= 0 || m.d <= 0) return null;
        }
      }
      const frame = doc.defaultView.frameElement;
      if (!frame) return rect;
      const fr = frame.getBoundingClientRect(), sx = fr.width / frame.offsetWidth, sy = fr.height / frame.offsetHeight;
      rect = { left: fr.left + (frame.clientLeft + rect.left) * sx, top: fr.top + (frame.clientTop + rect.top) * sy, width: rect.width * sx, height: rect.height * sy, x: fr.left + (frame.clientLeft + rect.x) * sx, y: fr.top + (frame.clientTop + rect.y) * sy };
      node = frame; doc = frame.ownerDocument;
    }
  }
  async function animateAction(node, kind, allowed) {
    cancelGesture(); const id = gesture, controller = gestureController = new AbortController();
    const scopes = []; for (let doc = node.ownerDocument; doc; doc = doc.defaultView.frameElement?.ownerDocument) scopes.push([doc, modalScope(doc)]);
    const rect = cursorRect(node);
    const arrived = rect && window.HashcodAgentCursor ? await window.HashcodAgentCursor.travel(rect, kind, controller.signal) : true;
    const alive = () => arrived && !paused && id === gesture && !controller.signal.aborted && allowed() && scopes.every(([doc, scope]) => modalScope(doc) === scope);
    const valid = () => alive() && (!rect || (() => { const fresh = cursorRect(node); return fresh && Math.abs(fresh.x - rect.x) < 2 && Math.abs(fresh.y - rect.y) < 2; })());
    if (!valid()) { if (id === gesture) window.HashcodAgentCursor?.hide(); return null; }
    return { valid, alive, effect: () => window.HashcodAgentCursor?.effect(cursorRect(node)) };
  }
  async function commandAction(name, args) {
    if (!commandAllowed(name, args)) return fail('command_unavailable_or_modal_blocked');
    const root = document.querySelector('[data-code-pane="hashcod"]');
    const animation = name === 'hashcod_command_inspect' ? null : await animateAction(root, name.slice('hashcod_command_'.length), () => commandAllowed(name, args) && root === document.querySelector('[data-code-pane="hashcod"]'));
    if (name !== 'hashcod_command_inspect' && !animation) return fail('action_cancelled_or_control_changed');
    let response;
    window.dispatchEvent(new CustomEvent('hashcod:command-agent', { detail: { name, args,
      allowed: () => commandAllowed(name, args) && (!animation || animation.alive()), respond: result => { response = result; } } }));
    if (!response) return fail('command_unavailable');
    animation?.effect();
    const result = await response;
    return paused ? fail('paused') : result;
  }
  async function backendStatus() {
    async function read(url) {
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
        const value = await response.json(); return value && typeof value === 'object' ? value : null;
      } catch (_) { return null; } finally { clearTimeout(timeout); }
    }
    const [auth, period] = await Promise.all([read('/api/platform-auth?action=session'), read('/api/platform-period')]);
    if (paused) return fail('paused');
    const states = ['active', 'expired', 'pending', 'required', 'locked', 'inactive', 'unavailable'];
    const tiers = ['free', 'pro', 'founder', 'admin', 'enterprise', 'basic'];
    const expiry = value => Number.isFinite(value) && value > 0 ? value : null;
    return { ok: !!(auth || period), session: auth ? { signedIn: auth.signedIn === true, required: auth.required === true } : null, period: period ? { state: states.includes(period.state) ? period.state : 'unavailable', expiresAt: expiry(period.expiresAt), subscription: { tier: tiers.includes(period.subscription?.tier) ? period.subscription.tier : null, expiresAt: expiry(period.subscription?.expiresAt) } } : null };
  }
  async function act(name, args) {
    if (name === 'hashcod_get_view') return view();
    if (name === 'hashcod_backend_status') return backendStatus();
    if (name.startsWith('hashcod_command_')) return commandAction(name, args);
    if (name === 'hashcod_scroll') {
      const reference = args.ref ? resolve(args.ref) : null;
      if (args.ref && !reference) return fail('stale_or_unavailable_control');
      const doc = reference?.ownerDocument || document, scope = modalScope(doc);
      const scrollables = [scope, ...scope.querySelectorAll('*')].filter(n => !hidden(n) && !privateScope(n) && n.scrollHeight > n.clientHeight + 2 && /auto|scroll/.test(doc.defaultView.getComputedStyle(n).overflowY));
      let nearest = reference?.parentElement;
      while (nearest && !scrollables.includes(nearest)) nearest = nearest.parentElement;
      const target = nearest || scrollables.sort((a, b) => b.clientHeight - a.clientHeight)[0] || (scope === doc.body ? doc.scrollingElement : scope);
      const animation = await animateAction(reference || scope, 'scroll', () => target.isConnected && modalScope(doc) === scope && (!args.ref || resolve(args.ref) === reference));
      if (!animation) return fail('action_cancelled_or_control_changed');
      target.scrollBy({ top: (args.direction === 'down' ? 1 : -1) * (args.amount || 600), behavior: 'instant' }); refs.clear();
      return { ok: true, scrolled: true };
    }
    if (name === 'hashcod_open_tool' && Object.hasOwn(EVENT_TOOLS, args.tool)) {
      const handled = !window.dispatchEvent(new CustomEvent(EVENT_TOOLS[args.tool], { cancelable: true }));
      refs.clear(); return handled ? { ok: true, opened: args.tool } : fail('stale_or_unavailable_control');
    }
    const node = name === 'hashcod_open_tool' ? document.getElementById(TOOL_IDS[args.tool]) : resolve(args.ref);
    if (!node || !actionable(node)) return fail('stale_or_unavailable_control');
    if (name === 'hashcod_attach_file') { const bytes = atob(args.base64); if (bytes.length > 5 * 1024 * 1024 || btoa(bytes) !== args.base64) return fail('invalid_file_bytes'); }
    // Validate operation type before showing any activity.
    if (name === 'hashcod_attach_file' && (node.tagName !== 'INPUT' || node.type !== 'file')) return fail('control_not_file_input');
    if (name === 'hashcod_fill' && node.readOnly) return fail('field_read_only');
    if (name === 'hashcod_fill' && (node.readOnly || !(['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) || node.isContentEditable))) return fail('control_not_fillable');
    if (name === 'hashcod_fill' && node.tagName === 'INPUT' && !['text', 'search', 'email', 'password', 'tel', 'url', 'number'].includes(node.type)) return fail('field_requires_browser_handoff');
    if (name === 'hashcod_click' || name === 'hashcod_open_tool') {
      const anchor = node.closest('a[href]');
      if (anchor) { const url = new URL(anchor.href, location.href); if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin) return fail('external_navigation_requires_browser_handoff'); }
    }
    const animation = await animateAction(node, { hashcod_click: 'click', hashcod_fill: 'fill', hashcod_attach_file: 'attach', hashcod_open_tool: 'open' }[name], () => actionable(node) && (name === 'hashcod_open_tool' ? document.getElementById(TOOL_IDS[args.tool]) === node : resolve(args.ref) === node));
    if (!animation) return fail('action_cancelled_or_control_changed');
    if (name === 'hashcod_attach_file') {
      if (node.tagName !== 'INPUT' || node.type !== 'file') return fail('control_not_file_input');
      const bytes = atob(args.base64);
      if (bytes.length > 5 * 1024 * 1024 || btoa(bytes) !== args.base64) return fail('invalid_file_bytes');
      const view = node.ownerDocument.defaultView, transfer = new view.DataTransfer();
      transfer.items.add(new view.File([Uint8Array.from(bytes, char => char.charCodeAt(0))], args.name, { type: args.mimeType || 'application/octet-stream' }));
      node.files = transfer.files; node.dispatchEvent(new view.Event('input', { bubbles: true })); node.dispatchEvent(new view.Event('change', { bubbles: true }));
      animation.effect(); return { ok: true, attached: true };
    }
    if (name === 'hashcod_fill') {
      if (node.readOnly) return fail('field_read_only');
      const view = node.ownerDocument.defaultView;
      if (node.tagName === 'INPUT' && !['text', 'search', 'email', 'password', 'tel', 'url', 'number'].includes(node.type)) return fail('field_requires_browser_handoff');
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName)) {
        const prototype = node.tagName === 'INPUT' ? view.HTMLInputElement.prototype : node.tagName === 'TEXTAREA' ? view.HTMLTextAreaElement.prototype : view.HTMLSelectElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, args.value);
      } else if (node.isContentEditable) node.textContent = args.value;
      else return fail('control_not_fillable');
      node.dispatchEvent(new view.Event('input', { bubbles: true })); node.dispatchEvent(new view.Event('change', { bubbles: true }));
      animation.effect(); return { ok: true, filled: true };
    }
    const anchor = node.closest('a[href]');
    if (anchor) {
      const url = new URL(anchor.href, location.href);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin) return fail('external_navigation_requires_browser_handoff');
    }
    // Radix tabs and other accessible controls activate on pointer/mouse down,
    // so reproduce the normal event sequence before the native click default.
    const eventView = node.ownerDocument.defaultView, rect = node.getBoundingClientRect();
    const options = { bubbles: true, cancelable: true, composed: true, view: eventView, button: 0, buttons: 1, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    const pointer = type => eventView.PointerEvent ? new eventView.PointerEvent(type, { ...options, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new eventView.MouseEvent(type, options);
    const pointerDefault = node.dispatchEvent(pointer('pointerdown'));
    const mouseDefault = pointerDefault && node.dispatchEvent(new eventView.MouseEvent('mousedown', options));
    if (animation.valid() && mouseDefault && node.isConnected) node.focus?.({ preventScroll: true });
    if (animation.valid() && node.isConnected && actionable(node)) {
      node.dispatchEvent(pointer('pointerup'));
      if (pointerDefault) node.dispatchEvent(new eventView.MouseEvent('mouseup', { ...options, buttons: 0 }));
      if (!animation.valid()) return fail('action_cancelled_or_control_changed');
      node.click(); animation.effect();
    } else { return fail('action_cancelled_or_control_changed');
    }
    refs.clear(); return { ok: true, activated: true };
  }
  async function execute(name, args = {}) {
    let result;
    try { result = paused ? fail('paused') : !validArgs(name, args) ? fail('invalid_tool_or_arguments') : await act(name, args); }
    catch (_) { result = fail('action_unavailable'); }
    lastCall = { tool: descriptors.some(t => t.name === name) ? name : 'unknown', time: new Date().toISOString(), success: result.ok === true }; notify();
    return result;
  }
  function nativeContext() {
    if (typeof document.modelContext?.registerTool === 'function') return { context: document.modelContext, source: 'document' };
    if (typeof navigator.modelContext?.registerTool === 'function') return { context: navigator.modelContext, source: 'navigator' };
    return null;
  }
  async function registerNative() {
    nativeController?.abort(); nativeController = null;
    let native;
    try { native = nativeContext(); } catch (_) {
      nativeState = { nativeAvailable: false, nativeRegistered: false, nativeToolCount: 0, nativeSource: null, error: 'native_detection_unavailable' }; notify(); return;
    }
    nativeState = { nativeAvailable: !!native, nativeRegistered: false, nativeToolCount: 0, nativeSource: native?.source || null, error: null }; notify();
    if (!native || paused) return;
    const controller = nativeController = new AbortController();
    try {
      for (const descriptor of descriptors) {
        await native.context.registerTool({ ...structuredClone(descriptor), execute: args => controller.signal.aborted ? fail('native_registration_inactive') : execute(descriptor.name, args) }, { signal: controller.signal });
        if (controller.signal.aborted) return;
        nativeState.nativeToolCount++;
      }
      nativeState.nativeRegistered = true; notify();
    } catch (_) {
      if (nativeController !== controller) return;
      controller.abort(); nativeState.nativeRegistered = false; nativeState.nativeToolCount = 0; nativeState.error = 'native_registration_unavailable'; notify();
    }
  }
  function setPaused(value) {
    if (typeof value !== 'boolean') return status();
    paused = value; if (paused) cancelGesture(); refs.clear(); registerNative(); notify(); return status();
  }
  Object.defineProperty(window, 'HashcodWebMCP', { value: Object.freeze({ version: VERSION, status, listTools: () => structuredClone(descriptors), execute, setPaused, privacySelectors: PRIVACY }), writable: false, configurable: false });
  registerNative();
})();


