"use strict";
// ── Enviar a una cuenta (solo en el panel de administración, modo web; docs/INBOX.md de la plataforma) ──
// Cada herramienta lleva en su cabecera el botón «Enviar» (outboxBtn). Abre un diálogo propio, independiente de la herramienta:
//   1. qué se envía: el resultado actual de la herramienta (si lo ofrece con outboxCurrent()), su último resultado guardado o cualquier
//      resultado del laboratorio (/api/outbox list, solo carpetas de resultados);
//   2. a qué cuenta (GET /api/admin/accounts de la plataforma, mismo origen y con la sesión del administrador);
//   3. un mensaje opcional. El archivo va a POST /api/admin/inbox-send por trozos de 4 MB (sin tamaño máximo) y llega SOLO al buzón de esa cuenta.
// Últimos resultados guardados (revealSavedFile y exportFlow los anotan): sirven para proponer «lo que acabas de hacer».
let ocgOutputs = [];
function ocgNoteOutput(p) {
    if (!p || typeof p !== "string")
        return;
    const abs = /^([A-Za-z]:[\\/]|\/)/.test(p);
    const path = abs ? "@descargas/" + p.split(/[\\/]/).pop() : p.replace(/\\/g, "/");
    ocgOutputs = [{ path, at: Date.now() }, ...ocgOutputs.filter(o => o.path !== path)].slice(0, 30);
}
// pestaña de la herramienta → nombre de la herramienta en /api/outbox (para filtrar y proponer su último resultado)
const OB_TAG_TOOL = { DOC: "WordCraft", CONV: "Convertidor", MD: "Documentos", LBL: "Etiquetas", SCAN: "Etiquetas", REC: "Reuniones", XLS: "Registros", LOTE: "Generador por lotes", NOTAS: "Exportado", HIST: "Exportado", QR: "Exportado", DB: "Exportado" };
function obSize(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
function obB64Bytes(b) { let s = ""; for (let i = 0; i < b.length; i += 0x8000)
    s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000))); return btoa(s); }
function obB64Len(d) { return Math.floor(d.length * 3 / 4) - (d.endsWith("==") ? 2 : d.endsWith("=") ? 1 : 0); }
async function obPost(body) {
    for (let attempt = 0;; attempt++) {
        let res;
        try {
            res = await fetch("/api/admin/inbox-send", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" }, body: JSON.stringify(body) });
        }
        catch (e) {
            if (attempt < 2) {
                await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
                continue;
            }
            throw new Error("Se cortó la conexión con la plataforma");
        }
        const d = await res.json().catch(() => ({}));
        if (res.ok && d.ok)
            return d;
        if (res.status >= 500 && attempt < 2) {
            await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
            continue;
        }
        throw new Error(d.error || `No se pudo enviar (HTTP ${res.status}).`);
    }
}
class OutboxDialog extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { files: null, accounts: null, err: "", src: "", path: "", q: "", only: true, accQ: "", acc: null, note: "", sending: false, done: null, sent: 0, total: 0 };
        this.onKey = (e) => { if (e.key === "Escape") {
            e.ocgHandled = true;
            e.stopImmediatePropagation();
            e.preventDefault();
            if (!this.state.sending)
                this.props.onClose();
        } };
    }
    componentDidMount() {
        window.addEventListener("keydown", this.onKey, true);
        const cur = this.props.current;
        if (cur)
            this.setState({ src: "current" });
        api("/api/outbox", "POST", { action: "list" }).then((r) => {
            var _a, _b;
            const files = r.items || [];
            const mine = files.filter((f) => !this.props.tool || f.tool === this.props.tool);
            const recent = ocgOutputs.find(o => Date.now() - o.at < 30 * 60 * 1000 && files.some((f) => f.path === o.path && (!this.props.tool || f.tool === this.props.tool)));
            const pick = (recent === null || recent === void 0 ? void 0 : recent.path) || ((_b = (_a = mine[0]) === null || _a === void 0 ? void 0 : _a.path) !== null && _b !== void 0 ? _b : "");
            this.setState((st) => ({ files, only: mine.length > 0, path: pick, src: st.src || (pick ? "file" : "") }));
        }).catch((e) => this.setState({ files: [], err: (e === null || e === void 0 ? void 0 : e.message) || "No se pudieron leer los resultados" }));
        fetch("/api/admin/accounts", { credentials: "same-origin", cache: "no-store" }).then(async (r) => {
            var _a;
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok)
                throw new Error(d.error || `No se pudieron leer las cuentas (HTTP ${r.status}).`);
            const accounts = (d.accounts || []).filter((a) => !a.banned);
            // el resultado actual puede proponer su cuenta (la Constancia PSOT, la de su dueño); se puede cambiar
            const want = String(((_a = this.props.current) === null || _a === void 0 ? void 0 : _a.account) || "").toLowerCase();
            const acc = want ? accounts.find((a) => String(a.email || "").toLowerCase() === want) || null : null;
            this.setState((st) => ({ accounts, acc: st.acc || acc }));
        }).catch((e) => this.setState({ accounts: [], err: (e === null || e === void 0 ? void 0 : e.message) || "Error" }));
    }
    componentWillUnmount() { window.removeEventListener("keydown", this.onKey, true); }
    // Envío por trozos: comenzar (la plataforma comprueba la cuenta) → trozos de 4 MB en orden → terminar. Sin tamaño máximo.
    async send() {
        var _a, _b;
        const s = this.state, cur = this.props.current;
        if (!s.acc || s.sending)
            return;
        this.setState({ sending: true, err: "", sent: 0, total: 0 });
        try {
            let meta, read;
            if (s.src === "current" && cur) {
                const bytes = cur.data ? Uint8Array.from(atob(cur.data), c => c.charCodeAt(0)) : new TextEncoder().encode(cur.text || "");
                meta = { kind: cur.kind || "file", tool: this.props.tool || this.props.title, title: cur.title || cur.name, ref: cur.ref || "", name: cur.name, size: bytes.length };
                read = async (off) => { const part = bytes.subarray(off, off + 4194304); return { data: obB64Bytes(part), len: part.length }; };
            }
            else {
                const f = (s.files || []).find((x) => x.path === s.path);
                if (!f)
                    throw new Error("Elige qué enviar");
                meta = { kind: f.tool === "Etiquetas" && /\.svg$/i.test(f.name) ? "label" : "file", tool: f.tool || this.props.tool || "OpencriptG", title: f.name, name: f.name, size: f.size };
                read = async (off) => { const r = await api("/api/outbox", "POST", { action: "read", path: f.path, offset: off }); meta.size = r.size; return { data: r.data, len: obB64Len(r.data) }; };
            }
            meta.note = s.note.trim();
            const first = await read(0);
            const b = await obPost({ action: "begin", id: s.acc.id, email: s.acc.email, item: meta });
            this.setState({ total: meta.size });
            let off = 0, n = 0, part = first;
            while (true) {
                if (part.len === 0)
                    break;
                await obPost({ action: "chunk", upload: b.upload, n, data: part.data });
                off += part.len;
                n++;
                this.setState({ sent: off });
                if (off >= meta.size)
                    break;
                part = await read(off);
            }
            const d = await obPost({ action: "finish", upload: b.upload });
            this.setState({ sending: false, done: { name: d.name, email: s.acc.email, store: d.store } });
            (_b = (_a = this.props.host) === null || _a === void 0 ? void 0 : _a.toast) === null || _b === void 0 ? void 0 : _b.call(_a, "ok", `${d.name} enviado al buzón de ${s.acc.email}`);
        }
        catch (e) {
            this.setState({ sending: false, err: (e === null || e === void 0 ? void 0 : e.message) || "Error" });
        }
    }
    fileList() {
        const s = this.state;
        const q = s.q.trim().toLowerCase();
        if (s.files === null)
            return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Buscando resultados…");
        const list = s.files.filter((f) => (!s.only || !this.props.tool || f.tool === this.props.tool) && (!q || f.name.toLowerCase().includes(q) || (f.tool || "").toLowerCase().includes(q))).slice(0, 120);
        if (!list.length)
            return h("div", { className: "vs-noresult" }, ic("file"), h("strong", null, s.files.length ? "Sin resultados" : "Aún no hay resultados guardados"), h("span", null, s.files.length ? (s.only ? "Quita el filtro de esta herramienta para ver todo el laboratorio." : "Prueba con otra parte del nombre.") : "Guarda o exporta algo en cualquier herramienta y aparecerá aquí."));
        return list.map((f) => h("button", { key: f.path, type: "button", role: "option", "aria-selected": s.src === "file" && s.path === f.path,
            className: "ob-row" + (s.src === "file" && s.path === f.path ? " on" : ""), onClick: () => this.setState({ src: "file", path: f.path, err: "" }), title: f.path }, h("span", { className: "ob-ico", "aria-hidden": "true" }, (f.name.split(".").pop() || "?").slice(0, 4).toUpperCase()), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, f.name), h("small", { className: "truncate" }, `${f.tool || "Laboratorio"} · ${obSize(f.size)} · ${relTime(new Date(f.mtime * 1000).toISOString())}`)), s.src === "file" && s.path === f.path ? ic("check", "small-icon") : null));
    }
    accList() {
        const s = this.state;
        const q = s.accQ.trim().toLowerCase();
        if (s.accounts === null)
            return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Cargando cuentas…");
        const list = s.accounts.filter((a) => !q || String(a.email).toLowerCase().includes(q) || String(a.id).startsWith(q)).slice(0, 150);
        if (!list.length)
            return h("div", { className: "vs-noresult" }, ic("user"), h("strong", null, s.accounts.length ? "Sin resultados" : "No hay cuentas"));
        return list.map((a) => {
            var _a, _b, _c;
            return h("button", { key: a.id, type: "button", role: "option", "aria-selected": ((_a = s.acc) === null || _a === void 0 ? void 0 : _a.id) === a.id, className: "ob-row" + (((_b = s.acc) === null || _b === void 0 ? void 0 : _b.id) === a.id ? " on" : ""), onClick: () => this.setState({ acc: a, err: "" }) }, h("span", { className: "ob-av", "aria-hidden": "true" }, String(a.email || "?").slice(0, 1).toUpperCase()), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, a.email || "(sin correo)"), h("small", { className: "truncate" }, `${a.provider} · ${a.pro ? "Pro" : "Gratis"}`)), ((_c = s.acc) === null || _c === void 0 ? void 0 : _c.id) === a.id ? ic("check", "small-icon") : null);
        });
    }
    render() {
        var _a;
        const s = this.state, cur = this.props.current, tool = this.props.tool;
        const close = () => { if (!s.sending)
            this.props.onClose(); };
        const picked = s.src === "current" && cur ? cur.name : (_a = (s.files || []).find((f) => f.path === s.path)) === null || _a === void 0 ? void 0 : _a.name;
        const body = s.done ? h("div", { className: "ob-done", role: "status" }, h("span", { className: "ob-done-ic" }, ic("check")), h("strong", null, "Enviado"), h("span", null, h("b", null, s.done.name), " está en el buzón de ", h("b", null, s.done.email), ". Solo esa cuenta lo verá."), h("small", { className: "ob-store" }, ic("lock", "small-icon"), s.done.store === "supabase" ? "Guardado cifrado en Supabase Storage" : "Guardado cifrado en la base de datos de la plataforma"), h("div", { className: "ob-done-act" }, h("button", { className: "vs-btn", onClick: () => this.setState({ done: null, acc: null, note: "" }) }, "Enviar a otra cuenta"), h("button", { className: "vs-btn vs-primary", autoFocus: true, onClick: close }, "Listo")))
            : [
                h("section", { className: "ob-sec", key: "q" }, h("div", { className: "ob-sec-h" }, h("span", { className: "vs-num" }, "1"), "Qué se envía"), cur ? h("div", { className: "ob-src", role: "radiogroup", "aria-label": "Origen" }, h("button", { type: "button", role: "radio", "aria-checked": s.src === "current", className: "ob-chip" + (s.src === "current" ? " on" : ""), onClick: () => this.setState({ src: "current" }) }, ic("spark", "small-icon"), "Resultado actual"), h("button", { type: "button", role: "radio", "aria-checked": s.src === "file", className: "ob-chip" + (s.src === "file" ? " on" : ""), onClick: () => this.setState({ src: "file" }) }, ic("folder", "small-icon"), "Resultados guardados")) : null, s.src === "current" && cur ? h("div", { className: "ob-current" }, h("span", { className: "ob-ico" }, (cur.name.split(".").pop() || "").toUpperCase()), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, cur.name), h("small", null, cur.title || "Lo que ves ahora en la herramienta")))
                    : [h("div", { className: "ob-tools", key: "f" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar resultado por nombre o herramienta", "aria-label": "Buscar resultado", onChange: (e) => this.setState({ q: e.target.value }) })), tool ? h("button", { type: "button", className: "ob-chip" + (s.only ? " on" : ""), "aria-pressed": s.only, onClick: () => this.setState({ only: !s.only }) }, tool) : null),
                        h("div", { className: "ob-list", role: "listbox", "aria-label": "Resultados del laboratorio", key: "l" }, this.fileList())]),
                h("section", { className: "ob-sec", key: "p" }, h("div", { className: "ob-sec-h" }, h("span", { className: "vs-num" }, "2"), "Para qué cuenta"), h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: !!cur, value: s.accQ, placeholder: "Buscar por correo", "aria-label": "Buscar cuenta", onChange: (e) => this.setState({ accQ: e.target.value }) })), h("div", { className: "ob-list short", role: "listbox", "aria-label": "Cuentas" }, this.accList())),
                h("section", { className: "ob-sec", key: "n" }, h("div", { className: "ob-sec-h" }, h("span", { className: "vs-num" }, "3"), "Mensaje ", h("small", null, "opcional")), h("textarea", { className: "ob-note", rows: 2, maxLength: 300, value: s.note, placeholder: "Ej.: Aquí tienes tu etiqueta firmada.", onChange: (e) => this.setState({ note: e.target.value }) })),
                s.err ? h("div", { className: "lb-err", role: "alert", key: "e" }, ic("info", "small-icon"), s.err) : null
            ];
        return ReactDOM.createPortal(h("div", { className: "ob-layer", onMouseDown: (e) => { if (e.target === e.currentTarget)
                close(); } }, h("div", { className: "ob-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": "ob-title" }, h("header", { className: "ob-head" }, h("span", { className: "vs-head-icon" }, ic("send")), h("div", null, h("h2", { id: "ob-title" }, "Enviar a una cuenta"), h("p", null, `${this.props.title} · llega solo al buzón de la cuenta que elijas`)), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: close, disabled: s.sending }, ic("x", "small-icon"))), h("div", { className: "ob-body" }, body), s.done ? null : h("footer", { className: "ob-foot" }, s.sending && s.total ? h("span", { className: "ob-prog", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(s.sent / s.total * 100), "aria-label": "Progreso del envío" }, h("span", { className: "ob-prog-bar" }, h("i", { style: { width: Math.max(2, Math.round(s.sent / s.total * 100)) + "%" } })), `Enviando ${obSize(s.sent)} de ${obSize(s.total)}`)
            : h("span", { className: "truncate" }, picked && s.acc ? [h("b", { key: "f" }, picked), " → ", h("b", { key: "a" }, s.acc.email)] : picked ? "Elige la cuenta" : "Elige qué enviar"), h("button", { className: "vs-btn", onClick: close, disabled: s.sending }, "Cancelar"), h("button", { className: "vs-btn vs-primary", disabled: !s.acc || !picked || s.sending, onClick: () => void this.send() }, s.sending ? h("span", { className: "vs-spin dark" }) : ic("send", "small-icon"), "Enviar al buzón")))), document.body);
    }
}
class OutboxButton extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { open: false, current: null, taking: false };
    }
    // outboxCurrent() puede ser asíncrono (PdfCraft entrega el documento tal como está en pantalla en ese momento).
    async open() {
        var _a, _b, _c, _d;
        if (this.state.taking)
            return;
        let current = null;
        this.setState({ taking: true });
        try {
            current = (await ((_b = (_a = this.props.host) === null || _a === void 0 ? void 0 : _a.outboxCurrent) === null || _b === void 0 ? void 0 : _b.call(_a))) || null;
        }
        catch (e) {
            current = null;
            if (e === null || e === void 0 ? void 0 : e.message)
                (_d = (_c = this.props.host) === null || _c === void 0 ? void 0 : _c.toast) === null || _d === void 0 ? void 0 : _d.call(_c, "err", e.message);
        }
        this.setState({ open: true, current, taking: false });
    }
    render() {
        return [h("button", { key: "b", type: "button", className: "ob-btn", disabled: this.state.taking, title: "Enviar un resultado al buzón de una cuenta", "aria-label": "Enviar a una cuenta", onClick: () => void this.open() }, this.state.taking ? h("span", { className: "vs-spin" }) : ic("send", "small-icon"), h("span", null, this.state.taking ? "Preparando…" : "Enviar")),
            this.state.open ? h(OutboxDialog, { key: "d", host: this.props.host, tool: this.props.tool, title: this.props.title, current: this.state.current, onClose: () => this.setState({ open: false }) }) : null];
    }
}
/** Botón «Enviar» para la cabecera de una herramienta. Solo en el panel (modo web); en el escritorio no aparece. */
function outboxBtn(host, tool, title) {
    return OCG_WEB ? h(OutboxButton, { host, tool, title }) : null;
}
