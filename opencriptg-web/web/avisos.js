"use strict";
// ── Avisos: OpencriptG te avisa por Telegram, Discord, correo con TLS, webhooks HTTPS… (solo en el panel, modo web) ──
// Motor: Apprise (github.com/caronc/apprise, BSD-2-Clause), en la plataforma (hashcod-notify-lib.php + scripts/apprise_send.py):
//   GET  /api/admin/notify                         → destinos (sin su dirección), eventos, servicios y registro
//   POST {action:"add"|"events"|"delete"|"test"}   → gestionar destinos        POST {action:"send-qr"} → el QR de la Consigna
// Solo destinos cifrados (HTTPS o TLS): un destino http, o con verify=no, no se puede guardar. La dirección (con su token) se guarda
// cifrada con AES-256-GCM y nunca vuelve al navegador: el panel solo ve el servicio y una huella.
// Patrones: lista de integraciones con estado y acciones por fila + formulario lateral (Beautiful UI), chips de eventos (Watermelon UI).
const NT_API = "/api/admin/notify";
async function ntFetch(body) {
    const r = await fetch(NT_API, body ? { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" }, body: JSON.stringify(body) }
        : { credentials: "same-origin", cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok)
        throw new Error(d.error || `Los avisos respondieron HTTP ${r.status}`);
    return d;
}
const NT_EXAMPLES = [
    ["Telegram", "tgram://<token del bot>/<id del chat>"],
    ["Discord", "discord://<id del webhook>/<token>"],
    ["Correo (TLS)", "mailtos://<usuario>:<contraseña>@smtp.tu-dominio.com?to=destino@tu-dominio.com"],
    ["ntfy", "ntfys://ntfy.sh/<tema>"],
    ["Webhook HTTPS", "jsons://tu-servidor.com/ruta"],
];
const NT_EVENT_SHORT = { "consigna.qr": "QR de la Consigna", "psot.issued": "Constancia PSOT", "backup.failed": "Copia fallida", "consigna.down": "Consigna caída", "restore.done": "Restauración", test: "Prueba" };
function ntEventLabel(e) { return NT_EVENT_SHORT[e] || e; }
class AvisosStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.alive = true;
        this.state = { ...this.state, data: null, err: "", name: "", url: "", ev: ["backup.failed", "consigna.down", "psot.issued", "consigna.qr"], adding: false, rowBusy: {}, confirm: "" };
    }
    componentDidMount() { super.componentDidMount(); void this.load(); }
    componentWillUnmount() { super.componentWillUnmount(); this.alive = false; }
    async load() {
        try {
            const d = await ntFetch();
            if (this.alive)
                this.setState({ data: d, err: "" });
        }
        catch (e) {
            if (this.alive)
                this.setState({ data: { destinations: [], events: {}, log: [], available: false }, err: (e === null || e === void 0 ? void 0 : e.message) || "Los avisos no responden" });
        }
    }
    setBusy(id, v) { this.setState((st) => { const b = { ...st.rowBusy }; if (v)
        b[id] = true;
    else
        delete b[id]; return { rowBusy: b }; }); }
    replace(d) { this.setState((st) => { var _a; return ({ data: { ...st.data, destinations: (((_a = st.data) === null || _a === void 0 ? void 0 : _a.destinations) || []).map((x) => x.id === d.id ? d : x) } }); }); }
    async add(e) {
        e.preventDefault();
        const s = this.state;
        if (s.adding)
            return;
        this.setState({ adding: true });
        try {
            const r = await ntFetch({ action: "add", name: s.name.trim() || "Destino", url: s.url.trim(), events: s.ev });
            this.setState((st) => { var _a; return ({ name: "", url: "", data: { ...st.data, destinations: [...(((_a = st.data) === null || _a === void 0 ? void 0 : _a.destinations) || []), r.destination] } }); });
            this.toast("ok", `${r.destination.service} añadido · su dirección se guardó cifrada`);
        }
        catch (err) {
            this.toast("err", (err === null || err === void 0 ? void 0 : err.message) || "No se pudo añadir");
        }
        finally {
            if (this.alive)
                this.setState({ adding: false });
        }
    }
    async test(d) {
        var _a;
        this.setBusy(d.id, true);
        try {
            const r = await ntFetch({ action: "test", id: d.id });
            const res = ((_a = r.results) === null || _a === void 0 ? void 0 : _a[0]) || {};
            this.toast(res.ok ? "ok" : "err", res.ok ? `Prueba enviada a ${d.name}` : `${d.name}: ${res.error || "no se pudo enviar"}`);
            await this.load();
        }
        catch (err) {
            this.toast("err", (err === null || err === void 0 ? void 0 : err.message) || "No se pudo enviar la prueba");
        }
        finally {
            if (this.alive)
                this.setBusy(d.id, false);
        }
    }
    async toggleEvent(d, ev) {
        const events = d.events.includes(ev) ? d.events.filter((x) => x !== ev) : [...d.events, ev];
        this.replace({ ...d, events });
        try {
            const r = await ntFetch({ action: "events", id: d.id, events });
            this.replace(r.destination);
        }
        catch (err) {
            this.replace(d);
            this.toast("err", (err === null || err === void 0 ? void 0 : err.message) || "No se pudo cambiar");
        }
    }
    async remove(d) {
        if (this.state.confirm !== d.id) {
            this.setState({ confirm: d.id });
            return;
        }
        this.setBusy(d.id, true);
        try {
            await ntFetch({ action: "delete", id: d.id });
            this.setState((st) => ({ confirm: "", data: { ...st.data, destinations: st.data.destinations.filter((x) => x.id !== d.id) } }));
            this.toast("ok", `${d.name} eliminado`);
        }
        catch (err) {
            this.toast("err", (err === null || err === void 0 ? void 0 : err.message) || "No se pudo eliminar");
        }
        finally {
            if (this.alive)
                this.setBusy(d.id, false);
        }
    }
    urlHint() {
        var _a, _b;
        const u = this.state.url.trim();
        if (!u)
            return null;
        const scheme = (u.split("://")[0] || "").toLowerCase();
        if (!u.includes("://"))
            return { ok: false, text: "Falta el servicio: empieza por tgram://, discord://, mailtos://…" };
        if (/[?&]verify=(no|false|0|off)\b/i.test(u))
            return { ok: false, text: "No se admite desactivar la verificación del certificado" };
        const insecure = { json: "jsons", xml: "xmls", form: "forms", ntfy: "ntfys", gotify: "gotifys", matrix: "matrixs", mmost: "mmosts", rocket: "rockets", signal: "signals", mailto: "mailtos", http: "jsons", https: "jsons" };
        if (insecure[scheme])
            return { ok: false, text: scheme.startsWith("http") ? `Usa «${insecure[scheme]}://» para un webhook HTTPS` : `«${scheme}://» va sin cifrar: usa «${insecure[scheme]}://»` };
        const svc = (_b = (_a = this.state.data) === null || _a === void 0 ? void 0 : _a.services) === null || _b === void 0 ? void 0 : _b[scheme];
        return svc ? { ok: true, text: `${svc} · cifrado` } : { ok: false, text: `«${scheme}://» no está entre los servicios admitidos` };
    }
    renderDest(d) {
        var _a, _b;
        const s = this.state;
        const events = ((_a = s.data) === null || _a === void 0 ? void 0 : _a.events) || {};
        const busy = !!s.rowBusy[d.id];
        const state = d.lastAt ? (d.lastOk ? h("span", { className: "nt-state ok" }, ic("check", "small-icon"), `Entregado ${relTime(d.lastAt)}`)
            : h("span", { className: "nt-state bad", title: d.lastError }, ic("info", "small-icon"), `Falló ${relTime(d.lastAt)}`)) : h("span", { className: "nt-state" }, "Sin envíos todavía");
        return h("div", { key: d.id, className: "nt-dest", role: "listitem" }, h("div", { className: "nt-dest-head" }, h("span", { className: "nt-svc", "aria-hidden": "true" }, d.service.slice(0, 2).toUpperCase()), h("div", { className: "nt-dest-t" }, h("strong", { className: "truncate" }, d.name), h("small", null, `${d.service} · huella ${d.fingerprint}`)), state), d.lastAt && !d.lastOk && d.lastError ? h("p", { className: "nt-err" }, d.lastError) : null, h("div", { className: "nt-chips", role: "group", "aria-label": `Avisos para ${d.name}` }, Object.keys(events).map(ev => h("button", { key: ev, type: "button", className: "nt-chip" + (d.events.includes(ev) ? " on" : ""), "aria-pressed": d.events.includes(ev), title: events[ev], onClick: () => void this.toggleEvent(d, ev) }, d.events.includes(ev) ? ic("check", "small-icon") : null, ntEventLabel(ev)))), h("div", { className: "nt-dest-acts" }, h("button", { type: "button", className: "vs-btn", disabled: busy || !((_b = s.data) === null || _b === void 0 ? void 0 : _b.available), onClick: () => void this.test(d) }, busy ? h("span", { className: "vs-spin" }) : [ic("send", "small-icon"), "Enviar prueba"]), h("button", { type: "button", className: "vs-btn" + (s.confirm === d.id ? " nt-danger" : ""), disabled: busy, onClick: () => void this.remove(d), onBlur: () => s.confirm === d.id && this.setState({ confirm: "" }) }, ic("x", "small-icon"), s.confirm === d.id ? "¿Eliminar? Pulsa otra vez" : "Eliminar")));
    }
    render() {
        const s = this.state;
        const d = s.data;
        const hint = this.urlHint();
        const list = d === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Cargando los destinos…")
            : !d.destinations.length ? h("div", { className: "cg-empty" }, h("span", { className: "cg-empty-ic" }, ic("send")), h("strong", null, "Aún no hay destinos"), h("p", null, "Añade un Telegram, un Discord, un correo con TLS o un webhook HTTPS y OpencriptG te avisará cuando falle una copia, se caiga la Consigna o emitas una constancia."))
                : d.destinations.map((x) => this.renderDest(x));
        const status = d === null ? null : !d.available ? h("div", { className: "nt-banner bad" }, ic("info", "small-icon"), "Apprise no está instalado en este servidor: puedes guardar destinos, pero no se enviará nada.")
            : s.err ? h("div", { className: "nt-banner bad" }, ic("info", "small-icon"), s.err) : null;
        const events = (d === null || d === void 0 ? void 0 : d.events) || {};
        const form = h("form", { className: "nt-form", onSubmit: (e) => void this.add(e) }, h("strong", { className: "nt-form-t" }, ic("plus", "small-icon"), "Añadir destino"), h("label", { className: "nt-field" }, h("span", null, "Nombre"), h("input", { value: s.name, maxLength: 60, placeholder: "Mi Telegram", onChange: (e) => this.setState({ name: e.target.value }) })), h("label", { className: "nt-field" }, h("span", null, "Dirección de Apprise"), h("input", { type: "password", value: s.url, autoComplete: "off", spellCheck: false, placeholder: "tgram://…", "aria-describedby": "nt-url-hint", onChange: (e) => this.setState({ url: e.target.value }) }), h("small", { id: "nt-url-hint", className: "nt-hint" + (hint ? hint.ok ? " ok" : " bad" : "") }, hint ? hint.text : "Lleva el token: se guarda cifrado y no se vuelve a mostrar.")), h("fieldset", { className: "nt-field" }, h("legend", null, "Avisarme de"), h("div", { className: "nt-checks" }, Object.keys(events).map(ev => h("label", { key: ev, className: "nt-check" }, h("input", { type: "checkbox", checked: s.ev.includes(ev), onChange: (e) => this.setState((st) => ({ ev: e.target.checked ? [...st.ev, ev] : st.ev.filter((x) => x !== ev) })) }), events[ev])))), h("button", { type: "submit", className: "vs-btn vs-primary", disabled: s.adding || !(hint === null || hint === void 0 ? void 0 : hint.ok) }, s.adding ? h("span", { className: "vs-spin dark" }) : [ic("lock", "small-icon"), "Guardar cifrado"]), h("details", { className: "nt-ex" }, h("summary", null, "Ejemplos de direcciones"), h("ul", null, NT_EXAMPLES.map(([n, u]) => h("li", { key: n }, h("span", null, n), h("code", null, u)))), h("p", null, "Solo servicios cifrados (HTTPS o TLS). Más en la documentación de Apprise.")));
        const log = ((d === null || d === void 0 ? void 0 : d.log) || []).slice(0, 12);
        const logBox = h("div", { className: "nt-log" }, h("strong", { className: "nt-form-t" }, ic("clock", "small-icon"), "Últimos avisos"), log.length ? h("ul", null, log.map((l, i) => h("li", { key: i }, h("span", { className: "nt-dot " + (l.failed ? (l.sent ? "mix" : "bad") : "ok"), "aria-hidden": "true" }), h("span", { className: "nt-log-t truncate", title: l.title }, l.title), h("small", null, `${ntEventLabel(l.event)} · ${l.sent}/${l.sent + l.failed} · ${relTime(l.at)}`)))) : h("p", { className: "nt-muted" }, "Todavía no se ha enviado nada."));
        const body = h("div", { className: "nt-wrap" }, h("div", { className: "nt-main" }, status, h("div", { className: "nt-list", role: "list" }, list)), h("div", { className: "nt-side" }, form, logBox));
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Apprise 2.3 · BSD-2"), h("span", { className: "eoc-engine on" }, "Solo HTTPS / TLS"), h("span", { className: "eoc-engine on" }, "Direcciones cifradas AES-256-GCM"));
        return this.shell({ cls: "eoc-dialog nt-dialog", icon: "send", tag: "AVISOS", title: "Avisos", id: "nt-title", noOutbox: true, desc: "OpencriptG te avisa donde quieras: copias que fallan, la Consigna caída, constancias emitidas y el QR de lo que guardas.", engines, body });
    }
}
/** Selector de destinos para mandar algo concreto (el QR de la Consigna). */
class NtSendPicker extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { dests: null, sel: [], busy: false, err: "" };
        this.alive = true;
    }
    componentDidMount() {
        ntFetch().then(d => { if (!this.alive)
            return; const dests = d.destinations || []; this.setState({ dests, available: d.available, sel: dests.filter((x) => x.events.includes("consigna.qr")).map((x) => x.id) }); })
            .catch((e) => this.alive && this.setState({ dests: [], err: (e === null || e === void 0 ? void 0 : e.message) || "Los avisos no responden" }));
    }
    componentWillUnmount() { this.alive = false; }
    async send() {
        this.setState({ busy: true });
        try {
            await this.props.onSend(this.state.sel);
        }
        finally {
            if (this.alive)
                this.setState({ busy: false });
        }
    }
    render() {
        var _a;
        const s = this.state;
        return h("div", { className: "nt-pick", role: "group", "aria-label": "Enviar el QR" }, h("div", { className: "nt-pick-h" }, h("strong", null, ic("send", "small-icon"), "Enviar el QR a"), h("button", { type: "button", className: "nt-x", "aria-label": "Cerrar", onClick: this.props.onClose }, ic("x", "small-icon"))), s.dests === null ? h("div", { className: "nt-muted" }, h("span", { className: "vs-spin" }), " Cargando…")
            : !s.dests.length ? h("p", { className: "nt-muted" }, s.err || "No hay destinos.", " ", h("button", { type: "button", className: "nt-link", onClick: this.props.onManage }, "Añadir uno en Avisos"))
                : h("div", { className: "nt-pick-l" }, s.dests.map((d) => h("label", { key: d.id, className: "nt-check" }, h("input", { type: "checkbox", checked: s.sel.includes(d.id), onChange: (e) => this.setState((st) => ({ sel: e.target.checked ? [...st.sel, d.id] : st.sel.filter((x) => x !== d.id) })) }), h("span", null, d.name), h("small", null, d.service)))), ((_a = s.dests) === null || _a === void 0 ? void 0 : _a.length) ? h("button", { type: "button", className: "vs-btn vs-primary", disabled: s.busy || !s.sel.length || s.available === false, onClick: () => void this.send() }, s.busy ? h("span", { className: "vs-spin dark" }) : [ic("send", "small-icon"), `Enviar${s.sel.length ? ` (${s.sel.length})` : ""}`]) : null);
    }
}
