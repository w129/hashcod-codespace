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

    // Administrator entry by ML-DSA-87 challenge-response: the server shows a one-time text, the owner signs it with the secret key on their own
    // computer and pastes the signature. Nothing reusable is typed, and the secret key never reaches this page.
    function keyStep() {
        // The animated React window (center bundle) takes over when present; this file only provides the network calls.
        if (typeof window.HashcodAdminKeyUI === 'function') {
            return window.HashcodAdminKeyUI({
                challenge: function () { return request('key-challenge', {}); },
                submit: function (token, signature) { return request('key', {token, signature}); }
            });
        }
        return new Promise(function (resolve, reject) {
            const overlay = document.createElement('div');
            overlay.id = 'hashcodAdminKey';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-labelledby', 'hashcodAdminKeyTitle');
            overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(20,20,19,.72);padding:16px';
            const form = document.createElement('form');
            form.noValidate = true;
            form.style.cssText = 'background:#fff;color:#141413;border-radius:16px;max-width:520px;width:100%;max-height:92vh;overflow:auto;padding:24px;font:15px/1.45 system-ui,sans-serif;box-sizing:border-box';
            const field = 'width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;font:13px/1.4 ui-monospace,monospace;padding:10px 12px;margin:0 0 12px;';
            const title = document.createElement('h2'); title.id = 'hashcodAdminKeyTitle'; title.textContent = 'Entrar como administrador'; title.style.cssText = 'margin:0 0 8px;font-size:20px';
            const step1 = document.createElement('label'); step1.htmlFor = 'hashcodAdminChallenge'; step1.textContent = '1. Firma este texto con tu clave ML-DSA-87:'; step1.style.cssText = 'display:block;margin:0 0 6px';
            const challenge = document.createElement('textarea'); challenge.id = 'hashcodAdminChallenge'; challenge.readOnly = true; challenge.rows = 3; challenge.style.cssText = field + 'background:#f1f5f9';
            const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar texto';
            const step2 = document.createElement('label'); step2.htmlFor = 'hashcodAdminSignature'; step2.textContent = '2. Pega aquí la firma (base64):'; step2.style.cssText = 'display:block;margin:12px 0 6px';
            const signature = document.createElement('textarea'); signature.id = 'hashcodAdminSignature'; signature.rows = 4; signature.spellcheck = false; signature.autocomplete = 'off'; signature.style.cssText = field;
            const msg = document.createElement('p'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite'); msg.style.cssText = 'margin:0 0 12px;min-height:22px;color:#b91c1c';
            const go = document.createElement('button'); go.type = 'submit'; go.textContent = 'Entrar'; go.disabled = true;
            const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancelar';
            [go, cancel, copy].forEach(function (b) { b.style.cssText = 'min-height:44px;padding:0 18px;border-radius:10px;border:1px solid #141413;font-weight:600;cursor:pointer;margin-right:8px;' + (b === go ? 'background:#141413;color:#fff' : 'background:#fff;color:#141413'); });
            form.append(title, step1, challenge, copy, step2, signature, msg, go, cancel);
            overlay.appendChild(form);
            document.body.appendChild(overlay);
            let token = '';
            const close = function () { overlay.remove(); };
            async function newChallenge() {
                go.disabled = true; challenge.value = '…';
                const data = await request('key-challenge', {});
                token = data.token; challenge.value = data.message; signature.value = ''; go.disabled = false; signature.focus();
            }
            copy.addEventListener('click', function () {
                if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(challenge.value).then(function () { msg.style.color = '#141413'; msg.textContent = 'Texto copiado.'; }, function () { challenge.select(); });
                else challenge.select();
            });
            cancel.addEventListener('click', function () { close(); reject(new Error('Entrada de administrador cancelada.')); });
            form.addEventListener('submit', async function (event) {
                event.preventDefault();
                msg.style.color = '#b91c1c';
                if (signature.value.replace(/\s+/g, '').length < 100) { msg.textContent = 'Pega la firma completa.'; return; }
                go.disabled = true; msg.textContent = '';
                try {
                    const result = await request('key', {token, signature: signature.value});
                    close(); resolve(result);
                } catch (error) {
                    msg.textContent = error.message || 'Firma no válida.';
                    try { await newChallenge(); } catch (e) { close(); reject(e); }   // a used challenge is burned: always hand out a new one
                }
            });
            newChallenge().catch(function (e) { close(); reject(e); });
        });
    }

    // ---- second proof: a hardware-bound passkey (WebAuthn). Required after the key once a passkey is enrolled (admin-passkey-lib.php).
    function b64uEncode(buffer) {
        return btoa(String.fromCharCode.apply(null, new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function b64uDecode(text) {
        return Uint8Array.from(atob(String(text).replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); });
    }
    async function passkeyAnswer() {
        if (!window.PublicKeyCredential || !navigator.credentials) throw new Error('Este navegador no admite llaves de hardware (WebAuthn).');
        const options = await request('passkey-challenge', {});
        let credential;
        try {
            credential = await navigator.credentials.get({publicKey: {
                challenge: b64uDecode(options.challenge), rpId: options.rpId, timeout: 120000, userVerification: 'required',
                allowCredentials: (options.allowCredentials || []).map(function (id) { return {type: 'public-key', id: b64uDecode(id)}; })
            }});
        } catch (error) {
            throw new Error(error && (error.name === 'NotAllowedError' || error.name === 'AbortError') ? 'No se usó la llave de hardware (se canceló o se agotó el tiempo).' : 'La llave de hardware no respondió.');
        }
        return request('passkey', {
            token: options.token, id: b64uEncode(credential.rawId), clientDataJSON: b64uEncode(credential.response.clientDataJSON),
            authenticatorData: b64uEncode(credential.response.authenticatorData), signature: b64uEncode(credential.response.signature)
        });
    }
    // A button the owner presses: browsers want a fresh gesture before talking to the authenticator. Retries on the same half-session (3 minutes).
    function passkeyStep() {
        return new Promise(function (resolve, reject) {
            const overlay = document.createElement('div');
            overlay.id = 'hashcodAdminPasskey';
            overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'hashcodAdminPasskeyTitle');
            // the account screen sits at the maximum z-index: this window must share it and come later in the document to be on top of it
            overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;padding:16px;background:rgba(20,20,19,.55);font:15px/1.5 Inter,system-ui,sans-serif';
            const card = document.createElement('div');
            card.style.cssText = 'width:min(420px,100%);background:#fff;color:#141413;border-radius:16px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,.3);display:grid;gap:12px';
            const title = document.createElement('h2'); title.id = 'hashcodAdminPasskeyTitle'; title.textContent = 'Paso 2 de 2 · Llave de hardware'; title.style.cssText = 'margin:0;font-size:18px';
            const text = document.createElement('p'); text.style.cssText = 'margin:0;color:#57534e';
            text.textContent = 'Tu firma ML-DSA-87 fue aceptada. Ahora confirma con tu llave de hardware (huella, rostro, PIN o toque). Tienes 3 minutos.';
            const msg = document.createElement('p'); msg.setAttribute('role', 'alert'); msg.style.cssText = 'margin:0;min-height:1.4em;color:#b91c1c;font-size:14px';
            const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap';
            const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancelar';
            const go = document.createElement('button'); go.type = 'button'; go.textContent = 'Usar mi llave de hardware';
            [cancel, go].forEach(function (b) { b.style.cssText = 'min-height:44px;padding:0 18px;border-radius:10px;border:1px solid #141413;font-weight:600;cursor:pointer;background:#fff;color:#141413'; });
            go.style.background = '#141413'; go.style.color = '#fff';
            row.append(cancel, go); card.append(title, text, msg, row); overlay.append(card); document.body.append(overlay);
            const close = function () { overlay.remove(); };
            cancel.addEventListener('click', function () { close(); reject(new Error('Entrada de administrador cancelada.')); });
            go.addEventListener('click', async function () {
                go.disabled = true; msg.textContent = ''; go.textContent = 'Esperando tu llave…';
                try { const result = await passkeyAnswer(); close(); resolve(result); }
                catch (error) { msg.textContent = error.message || 'La llave no fue aceptada.'; go.disabled = false; go.textContent = 'Intentar de nuevo'; }
            });
            go.focus();
        });
    }

    async function verifyNotebook(file) {
        if (!file) throw new Error('Selecciona el archivo CodeKey para continuar.');
        if (!codeKeyFilenameAllowed(file.name)) throw new Error('El nombre del archivo CodeKey no coincide con el registrado.');
        if (file.size <= 0 || file.size > 131072) throw new Error('El archivo CodeKey tiene un tamaño no permitido.');
        const notebook = await file.text();
        const result = await request('verify', {filename: file.name, notebook});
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

    // Key entry (no CodeKey file): the server still requires the authorized network and the right key.
    async function authenticateByKey() {
        const status = await request('status');
        document.documentElement.dataset.adminIp = status.ipAllowed ? 'allowed' : 'denied';
        if (!status.ipAllowed) throw new Error('Administración disponible únicamente desde la red autorizada.');
        if (!status.keyEntry) throw new Error('La entrada de administrador no está activada en este servidor.');
        if (status.passkeyPending) {
            setStatus('Clave ya verificada. Falta tu llave de hardware.');
            const resumed = await passkeyStep();
            setToolsState(true);
            setStatus('Clave y llave de hardware verificadas. Acceso administrativo habilitado.');
            clearTimeout(expiry);
            if (resumed.expiresIn > 0) expiry = setTimeout(closeTools, resumed.expiresIn * 1000);
            return true;
        }
        setStatus('Firma el reto con tu clave de administrador.');
        let result = await keyStep();
        if (result && result.passkeyRequired) {
            setStatus('Clave verificada. Falta tu llave de hardware.');
            result = await passkeyStep();
        }
        setToolsState(true);
        setStatus(result && result.via === 'dual' ? 'Clave y llave de hardware verificadas. Acceso administrativo habilitado.' : 'Clave verificada. Acceso administrativo habilitado.');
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
        keyEntry: function () { return authenticateByKey(); },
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
