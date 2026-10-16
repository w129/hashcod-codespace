(function () {
    'use strict';

    // Admin-only utilities remain loaded from the same place; only the
    // authorization ceremony changes from WebAuthn to the registered CodeKey notebook.
    (function loadDilithiumOneTimeKeyTool() {
        const current = document.currentScript;
        const currentSrc = current && current.src ? current.src : '';
        const componentBase = currentSrc && currentSrc.lastIndexOf('/') >= 0
            ? currentSrc.slice(0, currentSrc.lastIndexOf('/') + 1)
            : '/components/';
        if (!document.getElementById('dilithiumOneTimeKeyStylesheet')) {
            const link = document.createElement('link');
            link.id = 'dilithiumOneTimeKeyStylesheet';
            link.rel = 'stylesheet';
            link.href = componentBase + 'dilithium-one-time-key.css?v=20260910-2';
            document.head.appendChild(link);
        }
        if (!document.querySelector('script[data-dilithium-one-time-key]')) {
            const script = document.createElement('script');
            script.src = componentBase + 'dilithium-one-time-key.js?v=20260910-3';
            script.defer = true;
            script.dataset.dilithiumOneTimeKey = 'true';
            document.head.appendChild(script);
        }
    })();

    const base = '/api/admin-device/';
    const expectedFilename = 'OnIPFeJKssih4mbNLCYXnct6a1L_q84po-KVfKPZInHYbhNJ8OR2n3M2zFJ2zZeK9bqkcmilS1li-3DrTsaUIg.ipynb';
    function codeKeyFilenameAllowed(name) {
        const value = String(name || '');
        if (value === expectedFilename) return true;
        return value.replace(/\s*\(\d+\)(?=\.ipynb$)/i, '') === expectedFilename;
    }
    const CODEKEY_ICON = '<svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="32" height="32" viewBox="0,0,256,256" aria-hidden="true"><g fill="none" fill-rule="nonzero" stroke="none" stroke-width="1" stroke-linecap="butt" stroke-linejoin="miter" stroke-miterlimit="10" stroke-dasharray="" stroke-dashoffset="0" font-family="none" font-weight="none" font-size="none" text-anchor="none" style="mix-blend-mode: normal"><g transform="scale(5.33333,5.33333)"><path d="M33.5,10c-7.456,0 -13.5,6.044 -13.5,13.5c0,7.456 6.044,13.5 13.5,13.5c7.456,0 13.5,-6.044 13.5,-13.5c0,-7.456 -6.044,-13.5 -13.5,-13.5zM33.5,30c-3.59,0 -6.5,-2.91 -6.5,-6.5c0,-3.59 2.91,-6.5 6.5,-6.5c3.59,0 6.5,2.91 6.5,6.5c0,3.59 -2.91,6.5 -6.5,6.5z" fill="#000000"></path><path d="M19.14,28.051v-0.003c-1.18,1.204 -2.822,1.952 -4.64,1.952c-3.59,0 -6.5,-2.91 -6.5,-6.5c0,-3.59 2.91,-6.5 6.5,-6.5c1.83,0 3.481,0.759 4.662,1.976l3.75,-6.024c-2.308,-1.843 -5.229,-2.952 -8.412,-2.952c-7.456,0 -13.5,6.044 -13.5,13.5c0,7.456 6.044,13.5 13.5,13.5c3.164,0 6.067,-1.097 8.369,-2.919z" fill="#000000"></path><path d="M8,23.5c0,-1.787 0.722,-3.405 1.889,-4.58l-4.855,-5.038c-2.488,2.448 -4.034,5.851 -4.034,9.618c0,3.749 1.53,7.14 3.998,9.586l4.934,-4.964c-1.192,-1.178 -1.932,-2.813 -1.932,-4.622z" fill="#262626"></path><path d="M38.13,18.941c1.155,1.173 1.87,2.782 1.87,4.559c0,3.59 -2.91,6.5 -6.5,6.5c-1.826,0 -3.474,-0.755 -4.655,-1.968l-4.999,4.895c2.452,2.51 5.868,4.073 9.654,4.073c7.456,0 13.5,-6.044 13.5,-13.5c0,-3.684 -1.479,-7.019 -3.871,-9.455z" fill="#262626"></path></g></g></svg>';

    let pending = null;
    let pendingForced = false;
    let expiry = null;
    let fileInput = null;
    let codeKeyObserver = null;
    let codeKeyFrame = 0;

    function setToolsState(authenticated) {
        const enabled = authenticated === true;
        document.documentElement.dataset.adminAuthenticated = enabled ? 'true' : 'false';
        if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
            window.dispatchEvent(new window.CustomEvent('hashcod:admin-auth', {detail: {authenticated: enabled}}));
        }
    }

    async function request(route, body) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timeout = window.setTimeout(function () {
            if (controller) controller.abort();
        }, 12000);

        let response;
        try {
            response = await fetch(base + route, {
                method: body === undefined ? 'GET' : 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: body === undefined ? {} : {'Content-Type': 'application/json'},
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: controller ? controller.signal : undefined
            });
        } catch (error) {
            if (error && error.name === 'AbortError') {
                throw new Error('La verificación administrativa tardó demasiado en responder.');
            }
            throw error;
        } finally {
            window.clearTimeout(timeout);
        }

        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo verificar el acceso administrativo.');
        return data;
    }

    function statusElement() { return document.getElementById('adminHelloStatus'); }

    function setStatus(message) {
        const status = statusElement();
        if (status) status.textContent = message;
    }

    function closeTools() {
        setToolsState(false);
        setStatus('Carga la CodeKey .ipynb para administrar.');
        ['cryptoCardValidationModalOverlay', 'dilithiumGeneratorModal', 'dilithiumGateModal', 'd5OneTimeKeyModal', 'adminDilithiumGateOverlay', 'adminGateOverlay'].forEach(id => {
            const el = document.getElementById(id);
            if (el) { el.style.display = 'none'; el.classList.remove('open', 'is-open'); }
        });
        if (typeof window.toggleAdminPanel === 'function') window.toggleAdminPanel(false);
        sessionStorage.removeItem('l8_admin_authenticated');
    }

    function ensureFileInput() {
        if (fileInput && fileInput.isConnected) return fileInput;
        fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = '.ipynb,application/json';
        fileInput.hidden = true;
        fileInput.id = 'hashcodAdminCodeKeyFile';
        (document.body || document.documentElement).appendChild(fileInput);
        return fileInput;
    }

    function pickNotebook() {
        const input = ensureFileInput();
        input.value = '';
        return new Promise(resolve => {
            let settled = false;
            const finish = value => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            input.addEventListener('change', () => finish(input.files && input.files[0] ? input.files[0] : null), {once: true});
            input.addEventListener('cancel', () => finish(null), {once: true});
            input.click();
        });
    }

    // Voice factor: the server hands out a random phrase; the owner records saying it and the server checks phrase + speaker.
    // Records until the owner has spoken and then stopped (about 0.7 s of silence), at most `maxMs`: the phrase takes ~3-4 s, not a fixed 7.
    function recordClip(maxMs) {
        return new Promise(function (resolve, reject) {
            if (!navigator.mediaDevices || typeof MediaRecorder !== 'function') return reject(new Error('Este navegador no puede grabar audio.'));
            navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: false, noiseSuppression: false}}).then(function (stream) {
                const chunks = [];
                const recorder = new MediaRecorder(stream);
                let audio = null, analyser = null, timer = 0, spoke = false, spokeAt = 0, quietSince = 0;
                const startedAt = Date.now();
                const finish = function () {
                    window.clearInterval(timer);
                    if (recorder.state !== 'inactive') recorder.stop();
                };
                recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
                recorder.onstop = function () {
                    stream.getTracks().forEach(function (t) { t.stop(); });
                    if (audio && audio.state !== 'closed') audio.close().catch(function () {});
                    resolve(new Blob(chunks, {type: recorder.mimeType || 'audio/webm'}));
                };
                try {
                    const Ctx = window.AudioContext || window.webkitAudioContext;
                    audio = new Ctx();
                    analyser = audio.createAnalyser();
                    analyser.fftSize = 1024;
                    audio.createMediaStreamSource(stream).connect(analyser);
                } catch (e) { analyser = null; }   // no analyser: fall back to the fixed maximum
                recorder.start();
                const buffer = analyser ? new Float32Array(analyser.fftSize) : null;
                timer = window.setInterval(function () {
                    const now = Date.now();
                    if (now - startedAt >= maxMs) return finish();
                    if (!analyser) return;
                    analyser.getFloatTimeDomainData(buffer);
                    let sum = 0;
                    for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
                    const loud = Math.sqrt(sum / buffer.length) > 0.015;
                    if (loud) { if (!spoke) { spoke = true; spokeAt = now; } quietSince = 0; }
                    else if (spoke && !quietSince) quietSince = now;
                    // stop after the owner spoke for at least 1.5 s and then paused for ~0.7 s
                    if (spoke && quietSince && now - quietSince >= 700 && quietSince - spokeAt >= 1500) finish();
                }, 100);
            }).catch(function () { reject(new Error('Permite el micrófono para entrar como administrador.')); });
        });
    }

    async function postVoice(token, blob) {
        const form = new FormData();
        form.append('token', token);
        form.append('audio', blob, 'voz.webm');
        const response = await fetch(base + 'voice-verify', {method: 'POST', credentials: 'same-origin', cache: 'no-store', body: form});
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) throw new Error(data.error || 'Voz no reconocida.');
        return data;
    }

    function voiceStep() {
        return new Promise(function (resolve, reject) {
            const overlay = document.createElement('div');
            overlay.id = 'hashcodAdminVoice';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-label', 'Verificación de voz del administrador');
            overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(20,20,19,.72);padding:16px';
            const box = document.createElement('div');
            box.style.cssText = 'background:#fff;color:#141413;border-radius:16px;max-width:420px;width:100%;padding:24px;font:15px/1.45 system-ui,sans-serif;box-sizing:border-box';
            const title = document.createElement('h2'); title.textContent = 'Verificación de voz'; title.style.cssText = 'margin:0 0 8px;font-size:20px';
            const hint = document.createElement('p'); hint.style.margin = '0 0 12px';
            const phrase = document.createElement('p'); phrase.style.cssText = 'font-size:22px;font-weight:700;margin:0 0 16px;min-height:30px';
            const msg = document.createElement('p'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite'); msg.style.cssText = 'margin:0 0 12px;min-height:22px';
            const go = document.createElement('button'); go.type = 'button'; go.textContent = 'Grabar mi voz';
            const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancelar';
            [go, cancel].forEach(function (b) { b.style.cssText = 'min-height:46px;padding:0 18px;border-radius:10px;border:1px solid #141413;font-weight:600;cursor:pointer;margin-right:8px;' + (b === go ? 'background:#141413;color:#fff' : 'background:#fff;color:#141413'); });
            hint.textContent = 'Pulsa grabar y di en voz alta, con tu voz normal, esta frase:';
            box.append(title, hint, phrase, msg, go, cancel);
            overlay.appendChild(box);
            document.body.appendChild(overlay);
            let token = '';
            const close = function () { overlay.remove(); };
            cancel.addEventListener('click', function () { close(); reject(new Error('Verificación de voz cancelada.')); });
            async function newChallenge() {
                go.disabled = true; phrase.textContent = '…';
                const challenge = await request('voice-challenge', {});
                token = challenge.token; phrase.textContent = challenge.phrase;
                // No waiting for the engine: it loads while the owner records; the verdict follows right after speaking.
                msg.textContent = '';
                go.disabled = false;
            }
            go.addEventListener('click', async function () {
                go.disabled = true; msg.textContent = 'Grabando… di la frase y haz una pausa.';
                try {
                    const blob = await recordClip(7000);
                    msg.textContent = 'Comprobando tu voz…';
                    const result = await postVoice(token, blob);
                    close(); resolve(result);
                } catch (error) {
                    msg.textContent = error.message || 'Voz no reconocida.';
                    try { await newChallenge(); } catch (e) { close(); reject(e); }
                }
            });
            newChallenge().catch(function (e) { close(); reject(e); });
        });
    }

    async function verifyNotebook(file) {
        if (!file) throw new Error('Selecciona el archivo CodeKey para continuar.');
        if (!codeKeyFilenameAllowed(file.name)) throw new Error('El nombre del archivo CodeKey no coincide con el registrado.');
        if (file.size <= 0 || file.size > 131072) throw new Error('El archivo CodeKey tiene un tamaño no permitido.');
        const notebook = await file.text();
        let result = await request('verify', {filename: file.name, notebook});
        if (result.voiceRequired) {
            setStatus('CodeKey verificada. Falta tu voz: di la frase que aparece.');
            result = await voiceStep();
        }
        setToolsState(true);
        setStatus('CodeKey verificada. Acceso administrativo habilitado.');
        clearTimeout(expiry);
        if (result.expiresIn > 0) expiry = setTimeout(closeTools, result.expiresIn * 1000);
        return true;
    }

    async function authenticate(force = false) {
        if (document.documentElement.dataset.adminAuthenticated === 'true' && !force) {
            return true;
        }

        // The file chooser must be opened synchronously from the user's click.
        // Waiting on a network request first causes browsers to drop the user-activation
        // permission and the chooser may never appear.
        const file = await pickNotebook();
        if (!file) return false;

        const status = await request('status');
        document.documentElement.dataset.adminIp = status.ipAllowed ? 'allowed' : 'denied';
        if (!status.ipAllowed) throw new Error('Administración disponible únicamente desde la red 38.196.115.0–38.196.115.255 y con la CodeKey registrada.');
        if (status.authenticated && !force) {
            setToolsState(true);
            return true;
        }

        setStatus('Verificando CODEKEY1 + JUPYTER1 + HASHCOD1…');
        return verifyNotebook(file);
    }

    // Voice-only entry (no CodeKey file): the server still requires the authorized network and a matching voice for a fresh random phrase.
    async function authenticateByVoice() {
        const status = await request('status');
        document.documentElement.dataset.adminIp = status.ipAllowed ? 'allowed' : 'denied';
        if (!status.ipAllowed) throw new Error('Administración disponible únicamente desde la red autorizada.');
        if (!status.voiceRequired) throw new Error('La entrada por voz no está activada en este servidor.');
        setStatus('Di la frase que aparece para entrar.');
        const result = await voiceStep();
        setToolsState(true);
        setStatus('Voz verificada. Acceso administrativo habilitado.');
        clearTimeout(expiry);
        if (result.expiresIn > 0) expiry = setTimeout(closeTools, result.expiresIn * 1000);
        return true;
    }

    function renderButtonState(authenticated) {
        const button = document.getElementById('adminHelloButton');
        if (!button) return;
        const verified = authenticated === true;
        button.classList.toggle('is-verified', verified);
        button.dataset.verified = verified ? 'true' : 'false';
        button.title = verified ? 'CodeKey verificada. Pulsa para verificar otro archivo.' : 'Seleccionar CodeKey Jupyter para administrar';
        const label = button.querySelector('span');
        if (label) label.textContent = verified ? 'Increase the HVV · Verified' : 'Increase the HVV';
    }

    function installCodeKeyButton() {
        const original = document.getElementById('adminHelloButton');
        if (!original) return false;
        if (original.dataset.codekeyBound === 'true') return true;
        const button = original.cloneNode(false);
        button.id = 'adminHelloButton';
        button.dataset.codekeyBound = 'true';
        button.setAttribute('aria-describedby', 'adminHelloStatus');
        button.title = 'Seleccionar CodeKey Jupyter para administrar';
        button.innerHTML = CODEKEY_ICON + '<span>Increase the HVV</span>';
        original.replaceWith(button);
        setStatus('Carga la CodeKey .ipynb para administrar.');
        renderButtonState(document.documentElement.dataset.adminAuthenticated === 'true');
        button.addEventListener('click', async () => {
            button.disabled = true;
            button.setAttribute('aria-busy', 'true');
            setStatus('Selecciona la CodeKey registrada…');
            try {
                const verified = await window.HashcodAdmin.require({force: true});
                renderButtonState(verified);
                setStatus(verified
                    ? 'CodeKey verificada. Administración habilitada durante 10 minutos.'
                    : 'No se seleccionó una CodeKey.');
            } catch (error) {
                renderButtonState(false);
                setStatus(error.message || 'No se pudo verificar la CodeKey.');
            } finally {
                button.disabled = false;
                button.removeAttribute('aria-busy');
            }
        });
        return true;
    }

    function watchCodeKeyButton() {
        if (codeKeyObserver || typeof MutationObserver !== 'function') return;
        const bound = document.getElementById('adminHelloButton');
        const root = bound && bound.parentElement
            ? bound.parentElement
            : (document.getElementById('authWrapper') || document.body || document.documentElement);

        codeKeyObserver = new MutationObserver(function () {
            if (document.getElementById('adminHelloButton')?.dataset.codekeyBound === 'true') return;
            if (codeKeyFrame) return;
            codeKeyFrame = requestAnimationFrame(function () {
                codeKeyFrame = 0;
                installCodeKeyButton();
            });
        });
        codeKeyObserver.observe(root, { childList: true, subtree: root.id === 'authWrapper' });
    }

    window.HashcodAdmin = Object.freeze({
        require: async function (options = {}) {
            const force = options.force === true;
            const throwOnError = options.throwOnError === true;
            if (pending && force && !pendingForced) {
                await pending;
                return window.HashcodAdmin.require(options);
            }
            if (!pending) {
                pendingForced = force;
                pending = authenticate(force).catch(error => {
                    closeTools();
                    const message = error && error.message ? error.message : 'No se pudo verificar la CodeKey.';
                    setStatus(message);
                    if (throwOnError) throw error;
                    return false;
                }).finally(() => {
                    pending = null;
                    pendingForced = false;
                });
            }
            return pending;
        },
        verifyNotebook,
        voiceEntry: function () { return authenticateByVoice(); },
        logout: async function () { try { await request('logout', {}); } finally { closeTools(); renderButtonState(false); } }
    });

    installCodeKeyButton();
    watchCodeKeyButton();
    window.addEventListener('hashcod:admin-auth', event => renderButtonState(Boolean(event.detail && event.detail.authenticated)));
    window.addEventListener('hashcod:final-entry-screen', function () {
        if (codeKeyObserver) codeKeyObserver.disconnect();
        codeKeyObserver = null;
        if (codeKeyFrame) cancelAnimationFrame(codeKeyFrame);
        codeKeyFrame = 0;
    }, { once: true });

    request('status').then(status => {
        document.documentElement.dataset.adminIp = status.ipAllowed ? 'allowed' : 'denied';
        if (status.ipAllowed && status.authenticated) setToolsState(true);
        else closeTools();
        installCodeKeyButton();
    }).catch(() => {
        document.documentElement.dataset.adminIp = 'denied';
        closeTools();
        installCodeKeyButton();
    });
})();
