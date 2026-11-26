"use strict";
// ── Consigna: todo lo que genera OpencriptG, guardado para siempre, con un QR que lo descarga (solo en el panel, modo web) ──
// Motor: FileCodeBox (github.com/vastsa/FileCodeBox, LGPL-3.0, sin modificar), en la plataforma (hashcod-consigna-lib.php):
//   GET  /api/admin/consigna                → lo guardado y el estado            POST {action:"text"} → un código como texto
//   POST {action:"begin"|"chunk"|"finish"}  → un resultado del laboratorio, por trozos de 4 MB (los mismos que lee /api/outbox)
// Cada elemento guardado tiene un enlace firmado (/c/<código>.<firma>): el QR lo lleva y, al escanearlo, se descarga lo guardado.
// Nada caduca: FileCodeBox solo admite «para siempre» y su base y sus archivos se copian cifrados al almacén compartido de la plataforma.
// Un archivo idéntico (mismo SHA-256) no se guarda dos veces: se devuelve el que ya estaba.
// «Guardar automáticamente»: mientras OpencriptG está abierto, cada 90 s guarda los resultados nuevos del laboratorio.
// Patrones: lista con estado y acción por fila + panel de detalle (Beautiful UI), tarjeta de QR (Watermelon UI), tokens .vs-*/.lb-*.
const CG_API = "/api/admin/consigna";
const CG_AUTO_KEY = "ocg.consigna.auto";
const CG_MAX = 95 * 1048576; // lo que admite la consigna por archivo (FileCodeBox y la copia persistente)
function cgFits(f) { return f.size > 0 && f.size <= CG_MAX; }
async function cgFetch(body) {
    const r = await fetch(CG_API, body ? { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" }, body: JSON.stringify(body) }
        : { credentials: "same-origin", cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok)
        throw new Error(d.error || `La consigna respondió HTTP ${r.status}`);
    return d;
}
/** Clave de un resultado del laboratorio en el índice: su ruta y su tamaño (si cambia, es otro). */
function cgLabKey(path, size) { return `lab:${path}#${size}`; }
function cgHistKey(id) { return `historial:${id}`; }
/** Guarda un resultado del laboratorio: lo lee por trozos (/api/outbox read) y lo sube por trozos a la consigna. */
async function cgSaveLab(f, onProgress) {
    const b = await cgFetch({ action: "begin", item: { name: f.name, tool: f.tool || "Laboratorio", source: cgLabKey(f.path, f.size), size: f.size } });
    let off = 0, n = 0;
    while (off < f.size) {
        const r = await api("/api/outbox", "POST", { action: "read", path: f.path, offset: off });
        const len = obB64Len(r.data);
        if (!len)
            break;
        for (let attempt = 0;; attempt++) {
            try {
                await cgFetch({ action: "chunk", upload: b.upload, n, data: r.data });
                break;
            }
            catch (e) {
                if (attempt >= 2)
                    throw e;
                await new Promise(res => setTimeout(res, 1000 * (attempt + 1)));
            }
        }
        off += len;
        n++;
        onProgress === null || onProgress === void 0 ? void 0 : onProgress(off, f.size);
    }
    return cgFetch({ action: "finish", upload: b.upload });
}
function cgHistText(x) {
    return [`OpencriptG · ${x.label || x.type}${x.variant ? ` (${x.variant})` : ""}`, `Herramienta: ${x.tool || "Catálogo"}`, `Generado: ${x.ts || ""}`, "", x.value, ""].join("\n");
}
async function cgSaveHist(x) {
    const name = `${String(x.label || x.type || "codigo").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80)}.txt`;
    return cgFetch({ action: "text", text: cgHistText(x), name, tool: x.tool || "Catálogo", source: cgHistKey(x.id) });
}
// Guardado automático (global: sigue aunque la ventana esté cerrada, mientras OpencriptG esté abierto en el panel)
let cgAutoBusy = false;
async function cgAutoTick() {
    if (!OCG_WEB || cgAutoBusy)
        return;
    let on = false;
    try {
        on = localStorage.getItem(CG_AUTO_KEY) === "1";
    }
    catch {
        on = false;
    }
    if (!on)
        return;
    cgAutoBusy = true;
    try {
        const reg = await cgFetch();
        if (!reg.up)
            return;
        const saved = new Set((reg.items || []).flatMap((i) => [i.source, ...(i.also || [])]));
        const lab = await api("/api/outbox", "POST", { action: "list" });
        for (const f of (lab.items || []).filter((f) => !saved.has(cgLabKey(f.path, f.size)) && cgFits(f)).slice(0, 20))
            await cgSaveLab(f);
    }
    catch { /* sin sesión o bloqueado: se intenta en la próxima vuelta */ }
    finally {
        cgAutoBusy = false;
    }
}
if (typeof window !== "undefined")
    setInterval(() => void cgAutoTick(), 90000);
class ConsignaStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.alive = true;
        let auto = false;
        try {
            auto = localStorage.getItem(CG_AUTO_KEY) === "1";
        }
        catch {
            auto = false;
        }
        this.state = { ...this.state, tab: "lab", reg: null, regErr: "", lab: null, hist: null, q: "", sel: null, rowBusy: {}, prog: {}, bulk: null, auto, qr: null, qrFor: "", pick: false };
    }
    componentDidMount() { super.componentDidMount(); void this.load(); }
    componentWillUnmount() { super.componentWillUnmount(); this.alive = false; }
    async load() {
        try {
            const reg = await cgFetch();
            if (this.alive)
                this.setState({ reg, regErr: "" });
        }
        catch (e) {
            if (this.alive)
                this.setState({ reg: { items: [], up: false }, regErr: (e === null || e === void 0 ? void 0 : e.message) || "La consigna no responde" });
        }
        try {
            const r = await api("/api/outbox", "POST", { action: "list" });
            if (this.alive)
                this.setState({ lab: r.items || [] });
        }
        catch {
            if (this.alive)
                this.setState({ lab: [] });
        }
        try {
            const r = await api("/api/history", "POST", { action: "list" });
            if (this.alive)
                this.setState({ hist: (r.items || []).filter((x) => x.value) });
        }
        catch {
            if (this.alive)
                this.setState({ hist: [] });
        }
    }
    // origen → elemento guardado (su origen y los de los duplicados que llegaron después)
    savedMap() { var _a; const m = new Map(); for (const i of (((_a = this.state.reg) === null || _a === void 0 ? void 0 : _a.items) || []))
        for (const src of [i.source, ...(i.also || [])])
            if (src)
                m.set(src, i); return m; }
    // muestra un elemento guardado: su QR (motor QR de OpencriptG) y su enlace
    async show(item) {
        this.setState({ sel: item, qr: null, qrFor: item.url, pick: false });
        try {
            const r = await api("/api/qr", "POST", { action: "make", payload: item.url, level: "Q" });
            if (this.alive && this.state.qrFor === item.url)
                this.setState({ qr: r.rows });
        }
        catch (e) {
            this.toast("err", "No se pudo dibujar el QR: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    async afterSave(res, quiet = false) {
        const it = res.item;
        this.setState((st) => { var _a; return ({ reg: { ...(st.reg || {}), items: [it, ...((((_a = st.reg) === null || _a === void 0 ? void 0 : _a.items) || []).filter((x) => x.code !== it.code))] } }); });
        if (!quiet) {
            this.toast("ok", res.duplicate ? `Ya estaba guardado: ${it.name}` : `Guardado para siempre: ${it.name}`);
            void this.show(it);
        }
    }
    async saveLab(f, quiet = false) {
        const key = cgLabKey(f.path, f.size);
        this.setState((st) => ({ rowBusy: { ...st.rowBusy, [key]: true } }));
        try {
            const res = await cgSaveLab(f, (d, t) => this.alive && this.setState((st) => ({ prog: { ...st.prog, [key]: Math.round(d / t * 100) } })));
            await this.afterSave(res, quiet);
        }
        catch (e) {
            if (!quiet)
                this.toast("err", `${f.name}: ` + ((e === null || e === void 0 ? void 0 : e.message) || e));
            throw e;
        }
        finally {
            if (this.alive)
                this.setState((st) => { const b = { ...st.rowBusy }; delete b[key]; const p = { ...st.prog }; delete p[key]; return { rowBusy: b, prog: p }; });
        }
    }
    async saveHist(x) {
        const key = cgHistKey(x.id);
        this.setState((st) => ({ rowBusy: { ...st.rowBusy, [key]: true } }));
        try {
            await this.afterSave(await cgSaveHist(x));
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo guardar");
        }
        finally {
            if (this.alive)
                this.setState((st) => { const b = { ...st.rowBusy }; delete b[key]; return { rowBusy: b }; });
        }
    }
    async saveAllNew() {
        const saved = this.savedMap();
        const todo = (this.state.lab || []).filter((f) => !saved.has(cgLabKey(f.path, f.size)) && cgFits(f));
        if (!todo.length) {
            this.toast("ok", "Todo lo del laboratorio ya está guardado");
            return;
        }
        this.setState({ bulk: { done: 0, total: todo.length, err: 0 } });
        for (const f of todo) {
            try {
                await this.saveLab(f, true);
            }
            catch {
                this.setState((st) => ({ bulk: { ...st.bulk, err: st.bulk.err + 1 } }));
            }
            if (!this.alive)
                return;
            this.setState((st) => ({ bulk: { ...st.bulk, done: st.bulk.done + 1 } }));
        }
        const b = this.state.bulk;
        this.setState({ bulk: null });
        this.toast(b.err ? "err" : "ok", b.err ? `Guardados ${b.total - b.err} de ${b.total}; ${b.err} con error` : `${b.total} resultado${b.total > 1 ? "s" : ""} guardado${b.total > 1 ? "s" : ""} para siempre`);
    }
    setAuto(v) {
        try {
            localStorage.setItem(CG_AUTO_KEY, v ? "1" : "0");
        }
        catch { /* sin almacenamiento local: solo esta sesión */ }
        this.setState({ auto: v });
        if (v) {
            this.toast("ok", "Lo nuevo del laboratorio se guardará solo cada 90 s");
            void cgAutoTick();
        }
    }
    /** PNG del QR (motor QR de OpencriptG, verificado al leerlo de vuelta), en base64. */
    async qrPng(it) { return (await api("/api/qr", "POST", { action: "verify", payload: it.url, level: "Q", theme: "claro", scale: 12 })).png; }
    /** Avisos (Apprise): manda el QR en PNG y el enlace a los destinos elegidos. */
    async sendQr(ids) {
        const it = this.state.sel;
        if (!it)
            return;
        try {
            const r = await ntFetch({ action: "send-qr", code: it.code, png: await this.qrPng(it), ids });
            const bad = (r.results || []).filter((x) => !x.ok);
            if (!bad.length) {
                this.toast("ok", `QR enviado a ${r.sent} destino${r.sent === 1 ? "" : "s"}`);
                this.setState({ pick: false });
            }
            else
                this.toast("err", r.sent ? `Enviado a ${r.sent}; falló ${bad.map((x) => x.name).join(", ")}` : `${bad[0].name}: ${bad[0].error || "no se pudo enviar"}`);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo enviar el QR");
        }
    }
    async downloadQr() {
        const it = this.state.sel;
        if (!it)
            return;
        try {
            const r = { png: await this.qrPng(it) };
            const bin = atob(r.png);
            const u = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++)
                u[i] = bin.charCodeAt(i);
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([u], { type: "image/png" }));
            a.download = `QR ${it.name.replace(/\.[^.]+$/, "")} (${it.code}).png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        }
        catch (e) {
            this.toast("err", "No se pudo crear la imagen del QR: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    row(key, title, sub, tag, savedItem, onSave, tooBig = false) {
        var _a;
        const s = this.state;
        const busy = !!s.rowBusy[key];
        const pct = s.prog[key];
        return h("div", { key, className: "cg-row" + (savedItem ? " saved" : "") + (s.sel && savedItem && s.sel.code === savedItem.code ? " on" : "") }, h("span", { className: "ob-ico" }, tag), h("button", { type: "button", className: "cg-row-t", disabled: !savedItem, onClick: () => savedItem && void this.show(savedItem), title: savedItem ? "Ver su QR" : title }, h("strong", { className: "truncate" }, title), h("small", { className: "truncate" }, sub)), savedItem ? h("span", { className: "cg-saved" }, ic("check", "small-icon"), savedItem.code)
            : tooBig ? h("span", { className: "cg-big", title: "La consigna admite hasta 95 MB por archivo" }, "Supera 95 MB")
                : h("button", { type: "button", className: "vs-btn cg-save", disabled: busy || !((_a = s.reg) === null || _a === void 0 ? void 0 : _a.up) || !!s.bulk, onClick: onSave }, busy ? (pct !== undefined ? `${pct} %` : h("span", { className: "vs-spin" })) : [ic("lock", "small-icon"), "Guardar"]));
    }
    renderList() {
        var _a, _b;
        const s = this.state;
        const q = s.q.trim().toLowerCase();
        const saved = this.savedMap();
        if (s.tab === "lab") {
            if (s.lab === null)
                return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Leyendo el laboratorio…");
            const list = s.lab.filter((f) => !q || `${f.name} ${f.tool}`.toLowerCase().includes(q));
            if (!list.length)
                return h("div", { className: "vs-noresult" }, ic("folder"), h("strong", null, s.lab.length ? "Sin resultados" : "El laboratorio no tiene resultados todavía"));
            return list.slice(0, 300).map((f) => this.row(cgLabKey(f.path, f.size), f.name, `${f.tool || "Laboratorio"} · ${obSize(f.size)} · ${relTime(new Date(f.mtime * 1000).toISOString())}`, (f.name.split(".").pop() || "?").slice(0, 4).toUpperCase(), saved.get(cgLabKey(f.path, f.size)), () => void this.saveLab(f).catch(() => { }), !cgFits(f)));
        }
        if (s.tab === "codes") {
            if (s.hist === null)
                return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Leyendo el historial…");
            const list = s.hist.filter((x) => !q || `${x.label} ${x.variant} ${x.tool}`.toLowerCase().includes(q));
            if (!list.length)
                return h("div", { className: "vs-noresult" }, ic("clock"), h("strong", null, s.hist.length ? "Sin resultados" : "El historial está vacío"));
            return list.slice(0, 300).map((x) => this.row(cgHistKey(x.id), x.label || x.type, `${x.variant || x.tool || "Código"} · ${relTime(x.ts)}`, "TXT", saved.get(cgHistKey(x.id)), () => void this.saveHist(x)));
        }
        const items = (((_a = s.reg) === null || _a === void 0 ? void 0 : _a.items) || []).filter((i) => !q || `${i.name} ${i.tool} ${i.code}`.toLowerCase().includes(q));
        if (!items.length)
            return h("div", { className: "vs-noresult" }, ic("lock"), h("strong", null, (((_b = s.reg) === null || _b === void 0 ? void 0 : _b.items) || []).length ? "Sin resultados" : "Aún no hay nada guardado"), h("span", null, "Guarda resultados del laboratorio o códigos del historial."));
        return items.slice(0, 500).map((i) => {
            var _a;
            return h("button", { key: i.code, type: "button", className: "cg-row saved cg-row-btn" + (((_a = s.sel) === null || _a === void 0 ? void 0 : _a.code) === i.code ? " on" : ""), onClick: () => void this.show(i) }, h("span", { className: "ob-ico" }, i.kind === "text" ? "TXT" : (i.name.split(".").pop() || "?").slice(0, 4).toUpperCase()), h("span", { className: "cg-row-t" }, h("strong", { className: "truncate" }, i.name), h("small", { className: "truncate" }, `${i.tool} · ${obSize(i.size)} · ${relTime(i.at)}`)), h("span", { className: "cg-saved" }, i.code));
        });
    }
    renderDetail() {
        const s = this.state;
        const it = s.sel;
        if (!it)
            return h("div", { className: "cg-empty" }, h("span", { className: "cg-empty-ic" }, ic("scan")), h("strong", null, "Elige algo guardado para ver su QR"), h("p", null, "Cada elemento de la consigna tiene un QR permanente: al escanearlo se descarga tal cual se guardó. Nada caduca."));
        const n = s.qr ? s.qr.length : 0;
        return h("div", { className: "cg-card" }, h("div", { className: "cg-qr" }, s.qr ? psotQrSvg(s.qr, 236) : h("span", { className: "vs-spin" })), h("strong", { className: "cg-name" }, it.name), h("small", { className: "cg-meta" }, `${it.tool} · ${obSize(it.size)} · guardado ${relTime(it.at)}`), h("div", { className: "cg-kv" }, h("div", null, h("span", null, "Código de recogida"), h("code", null, it.code)), h("div", null, h("span", null, "SHA-256"), h("code", { title: it.sha256 }, String(it.sha256).slice(0, 24) + "…")), h("div", { className: "wide" }, h("span", null, "Enlace (el del QR)"), h("code", null, it.url))), h("div", { className: "cg-acts" }, h("button", { className: "vs-btn vs-primary", onClick: () => void this.copy(it.url, "Enlace copiado") }, ic("copy", "small-icon"), "Copiar enlace"), h("a", { className: "vs-btn", href: it.url, target: "_blank", rel: "noopener" }, ic("download", "small-icon"), "Descargar"), h("button", { className: "vs-btn", onClick: () => void this.downloadQr() }, ic("scan", "small-icon"), "QR en PNG"), h("button", { className: "vs-btn" + (s.pick ? " nt-on" : ""), "aria-expanded": s.pick, onClick: () => this.setState({ pick: !s.pick }) }, ic("send", "small-icon"), "Enviar QR")), s.pick ? h(NtSendPicker, { key: it.code, onSend: (ids) => this.sendQr(ids), onClose: () => this.setState({ pick: false }), onManage: () => this.props.app.setState({ consigna: false, avisos: true }) }) : null, h("p", { className: "pi-hint" }, ic("shield", "small-icon"), n ? `QR versión ${Math.round((n - 17) / 4)} · corrección Q · el enlace lleva una firma de 80 bits: sin ella no descarga nada.` : ""));
    }
    render() {
        const s = this.state;
        const reg = s.reg;
        const saved = this.savedMap();
        const pending = (s.lab || []).filter((f) => !saved.has(cgLabKey(f.path, f.size)) && cgFits(f)).length;
        const status = reg === null ? h("span", { className: "cg-status" }, h("span", { className: "vs-spin" }), "Conectando…")
            : !reg.up ? h("span", { className: "cg-status bad" }, ic("info", "small-icon"), s.regErr || "FileCodeBox no responde ahora")
                : h("span", { className: "cg-status ok" }, ic("check", "small-icon"), `${(reg.items || []).length} guardado${(reg.items || []).length === 1 ? "" : "s"} · nunca caducan${reg.persistent ? " · copia cifrada en la plataforma" : ""}`);
        const side = h("div", { className: "lb-side cg-side" }, h("div", { className: "cg-top" }, status, h("label", { className: "cg-auto", title: "Mientras OpencriptG esté abierto en el panel, cada 90 s guarda los resultados nuevos del laboratorio" }, h("input", { type: "checkbox", checked: s.auto, onChange: (e) => this.setAuto(e.target.checked) }), "Guardar automáticamente")), segmented([["lab", `Laboratorio${s.lab ? ` · ${s.lab.length}` : ""}`], ["codes", `Códigos${s.hist ? ` · ${s.hist.length}` : ""}`], ["saved", `Guardado${reg ? ` · ${(reg.items || []).length}` : ""}`]], s.tab, v => this.setState({ tab: v, q: "" })), h("div", { className: "cg-tools" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar por nombre, herramienta o código", "aria-label": "Buscar", onChange: (e) => this.setState({ q: e.target.value }) })), s.tab === "lab" ? h("button", { className: "vs-btn vs-primary", disabled: !(reg === null || reg === void 0 ? void 0 : reg.up) || !!s.bulk || !pending, onClick: () => void this.saveAllNew() }, s.bulk ? [h("span", { key: "s", className: "vs-spin dark" }), `${s.bulk.done}/${s.bulk.total}`] : [ic("lock", "small-icon"), `Guardar todo lo nuevo${pending ? ` (${pending})` : ""}`]) : null), h("div", { className: "cg-list", role: "list" }, this.renderList()));
        const stage = h("div", { className: "lb-stage cg-stage" }, h("div", { className: "lb-stage-head" }, h("span", null, ic("scan", "small-icon"), "QR para descargar"), h("span", null, "FileCodeBox · LGPL-3.0")), this.renderDetail());
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "FileCodeBox 2.9 · sin caducidad"), h("span", { className: "eoc-engine on" }, "Copia AES-256-GCM en la plataforma"), h("span", { className: "eoc-engine on" }, "QR firmado · 80 bits"));
        return this.shell({ cls: "eoc-dialog lb-dialog cg-dialog", icon: "lock", tag: "CONSIGNA", title: "Consigna", id: "cg-title", desc: "Guarda para siempre códigos, firmas y todo lo que genera OpencriptG. Cada elemento tiene un QR que, al escanearlo, descarga lo guardado.", engines, body: h("div", { className: "lb-wrap" }, side, stage) });
    }
}
