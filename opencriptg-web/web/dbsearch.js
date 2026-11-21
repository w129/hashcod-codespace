"use strict";
// Buscador de la base de datos interna: todo lo que se hizo y se generó (operaciones, códigos,
// etiquetas y archivos), con filtros por tipo, herramienta y fecha, y detalle de cada registro.
// Patrones de referencia: paleta de comandos y vista lista/detalle de Beautiful UI y Watermelon UI,
// adaptados a los tokens .vs-* del proyecto.
const DBS_KINDS = [["all", "Todo", "search"], ["event", "Operaciones", "terminal"], ["code", "Códigos", "key"], ["label", "Etiquetas", "tag"], ["file", "Archivos", "file"]];
const DBS_ICON = { event: "terminal", code: "key", label: "tag", file: "file" };
function dbsSize(n) { return n >= 1 << 20 ? (n / (1 << 20)).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B"; }
function dbsDate(ts) {
    const t = Date.parse(ts);
    if (!isFinite(t))
        return ts;
    return new Date(t).toLocaleString("es", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
class DbSearch extends ToolDialog {
    constructor(props) {
        super(props);
        this.timer = 0;
        this.seq = 0;
        this.qIn = null;
        this.state = { ...this.state, q: "", kind: "all", tool: "", from: "", to: "", items: [], total: 0, tools: {}, kinds: {}, loading: true, err: "", stats: null, sel: null, detail: null, dLoading: false, show: false, more: false };
    }
    componentDidMount() {
        super.componentDidMount();
        void this.search();
        void api("/api/dbsearch", "POST", { action: "stats" }).then(r => this.setState({ stats: r }), () => { });
        setTimeout(() => { var _a; return (_a = this.qIn) === null || _a === void 0 ? void 0 : _a.focus(); }, 60);
    }
    componentWillUnmount() { super.componentWillUnmount(); clearTimeout(this.timer); }
    set(p) { this.setState(p, () => { clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.search(), 220); }); }
    async search(append = false) {
        const s = this.state;
        const my = ++this.seq;
        this.setState(append ? { more: true } : { loading: true });
        try {
            const r = await api("/api/dbsearch", "POST", { action: "search", q: s.q, kind: s.kind, tool: s.tool, from: s.from, to: s.to, offset: append ? s.items.length : 0, limit: 60 });
            if (my !== this.seq)
                return;
            const items = append ? s.items.concat(r.items) : r.items;
            this.setState({ items, total: r.total, tools: r.tools || {}, kinds: r.kinds || {}, loading: false, more: false, err: "" }, () => { if (!append && items.length && (!this.state.sel || !items.some((x) => x.kind === this.state.sel.kind && x.id === this.state.sel.id)))
                void this.open(items[0]); });
        }
        catch (e) {
            if (my === this.seq)
                this.setState({ loading: false, more: false, err: (e === null || e === void 0 ? void 0 : e.message) || "Error" });
        }
    }
    async open(it) {
        var _a, _b;
        this.setState({ sel: { kind: it.kind, id: it.id }, dLoading: true, show: false });
        try {
            const d = await api("/api/dbsearch", "POST", { action: "get", kind: it.kind, id: it.id });
            if (((_a = this.state.sel) === null || _a === void 0 ? void 0 : _a.id) === it.id && ((_b = this.state.sel) === null || _b === void 0 ? void 0 : _b.kind) === it.kind)
                this.setState({ detail: d, dLoading: false });
        }
        catch (e) {
            this.setState({ detail: { error: (e === null || e === void 0 ? void 0 : e.message) || "Error" }, dLoading: false });
        }
    }
    move(dir) {
        var _a;
        const s = this.state;
        const i = s.items.findIndex((x) => s.sel && x.kind === s.sel.kind && x.id === s.sel.id);
        const n = s.items[Math.max(0, Math.min(s.items.length - 1, i + dir))];
        if (n) {
            void this.open(n);
            (_a = document.getElementById(`dbs-${n.kind}-${n.id}`)) === null || _a === void 0 ? void 0 : _a.scrollIntoView({ block: "nearest" });
        }
    }
    async saveFile(d) {
        try {
            const r = await exportFlow("/api/dbsearch", { action: "export", kind: "file", id: d.id });
            if (!r.cancelled)
                this.toast("ok", "Copia guardada en " + r.saved);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    kv(rows) {
        return h("div", { className: "dbs-kv" }, rows.filter(r => r[1] !== undefined && r[1] !== null && r[1] !== "").map(([k, v]) => h("div", { key: k }, h("span", null, k), h("strong", null, String(v)))));
    }
    block(title, text, key) {
        if (!text)
            return null;
        return h("div", { className: "dbs-block", key }, h("div", { className: "dbs-block-head" }, h("span", null, title), h("button", { className: "icon-btn", title: "Copiar", "aria-label": "Copiar " + title, onClick: () => void this.copy(text) }, ic("copy", "small-icon"))), h("pre", null, text));
    }
    renderDetail() {
        var _a, _b;
        const s = this.state;
        const d = s.detail;
        if (s.dLoading)
            return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }));
        if (!d)
            return h("div", { className: "vs-noresult" }, ic("search"), h("strong", null, "Elige un resultado"), h("span", null, "Aquí verás su contenido completo."));
        if (d.error)
            return h("p", { className: "pi-warn" }, ic("info", "small-icon"), d.error);
        const head = (icon, title, sub) => h("div", { className: "dbs-dhead" }, h("span", { className: "dbs-kicon " + d.kind }, ic(icon, "small-icon")), h("div", null, h("strong", null, title), h("small", null, sub)));
        switch (d.kind) {
            case "event": return h("div", { className: "dbs-detail" }, head("terminal", `${d.tool}${d.action ? " · " + d.action : ""}`, dbsDate(d.ts)), this.kv([["Ruta", `${d.method} ${d.path}`], ["Estado", d.status], ["Duración", d.ms + " ms"], ["Petición", dbsSize(d.reqBytes)], ["Respuesta", dbsSize(d.resBytes)], ["Registro", "#" + d.id]]), d.note && Object.keys(d.note).length ? this.block("Notas del registro", JSON.stringify(d.note, null, 2), "n") : null, this.block("Petición", d.request, "q"), this.block("Respuesta", d.response, "r"), !d.request && !d.response ? h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Este registro solo guarda metadatos (acceso o vista previa regenerable).") : null);
            case "code": return h("div", { className: "dbs-detail" }, head("key", d.label || d.type, dbsDate(d.ts)), this.kv([["Herramienta", d.tool], ["Tipo", d.type], ["Longitud", (d.value || "").length + " caracteres"], ...Object.entries(d.meta || {}).map(([k, v]) => [k, v])]), h("div", { className: "dbs-code" }, h("code", null, s.show ? d.value : (d.value || "").slice(0, 4) + "•".repeat(Math.min(40, Math.max(0, (d.value || "").length - 4)))), h("div", { className: "dbs-code-btns" }, h("button", { className: "vs-btn", onClick: () => this.setState({ show: !s.show }) }, s.show ? "Ocultar" : "Mostrar"), h("button", { className: "vs-btn", onClick: () => void this.copy(d.value, "Código copiado") }, ic("copy", "small-icon"), "Copiar"))));
            case "label": {
                const l = ((_a = d.signed) === null || _a === void 0 ? void 0 : _a.label) || {};
                return h("div", { className: "dbs-detail" }, head("tag", d.ref, dbsDate(d.ts)), h("div", { className: "dbs-verdict " + (d.valid ? "ok" : "bad") }, d.valid ? "✓ Firma Ed25519 válida" : "✗ Firma no válida", h("small", null, "clave " + (((_b = d.signed) === null || _b === void 0 ? void 0 : _b.keyFingerprint) || ""))), d.preview ? h("img", { className: "dbs-preview label", src: d.preview, alt: "Etiqueta " + d.ref }) : null, this.kv([["Fecha", l.date], ["Code del activo", l.city], ["Estándar", l.route], ["Strength", l.category], ["Score", l.pcs], ["Bits", l.qty], ["GC", l.gw], ["Sigla", l.st], ["DNI", l.dni], ["File size", l.fileSize], ["Seguimiento", l.tracking], ["Private key", l.privateKey]]), h("button", { className: "vs-btn primary", onClick: () => this.props.app.setState({ lbl: { signed: d.signed }, tool: "" }) }, ic("tag", "small-icon"), "Abrir en el editor de etiquetas"));
            }
            case "file": return h("div", { className: "dbs-detail" }, head("file", d.path.split("/").pop(), dbsDate(d.ts)), this.kv([["Ruta", d.path], ["Herramienta", d.tool], ["Tamaño", dbsSize(d.size)], ["SHA-256", d.sha256.slice(0, 32) + "…"]]), d.image ? h("div", { className: "dbs-imgwrap" }, h("img", { className: "dbs-preview", src: d.image, alt: d.path }), d.imageNote ? h("small", null, d.imageNote) : null) : null, this.block("Contenido", d.text, "t"), h("button", { className: "vs-btn primary", onClick: () => void this.saveFile(d) }, ic("save", "small-icon"), "Guardar una copia"));
        }
        return null;
    }
    render() {
        const s = this.state;
        const st = s.stats;
        const toolList = Object.keys(s.tools).sort((a, b) => s.tools[b] - s.tools[a]);
        const kindCount = (k) => k === "all" ? Object.values(s.kinds).reduce((a, b) => a + b, 0) : (s.kinds[k] || 0);
        const engines = h("div", { className: "eoc-engines" }, st ? [h("span", { key: "c", className: "eoc-engine on" }, `${st.counts.events.toLocaleString("es")} operaciones · ${st.counts.codes.toLocaleString("es")} códigos · ${st.counts.labels} etiquetas · ${st.counts.files} archivos`),
            h("span", { key: "x", className: "eoc-engine " + (st.chainOk ? "on" : "off") }, st.chainOk ? `✓ Cadena SHA-256 íntegra (${st.chainEvents.toLocaleString("es")})` : "✗ Cadena alterada"),
            h("span", { key: "b", className: "eoc-engine on" }, "SQLite cifrada · " + dbsSize(st.bytes))] : h("span", { className: "eoc-engine" }, "Cargando base…"));
        const bar = h("div", { className: "dbs-bar" }, h("div", { className: "dbs-q" }, ic("search", "small-icon"), h("input", { ref: (el) => this.qIn = el, value: s.q, placeholder: "Buscar en todo: códigos, etiquetas, DNI, Dilithium, HC-261119…, archivos, acciones…", "aria-label": "Buscar en la base de datos",
            onChange: (e) => this.set({ q: e.target.value }), onKeyDown: (e) => { if (e.key === "ArrowDown") {
                e.preventDefault();
                this.move(1);
            }
            else if (e.key === "ArrowUp") {
                e.preventDefault();
                this.move(-1);
            } } }), s.q ? h("button", { className: "icon-btn", title: "Borrar", "aria-label": "Borrar búsqueda", onClick: () => this.set({ q: "" }) }, ic("x", "small-icon")) : null), h("div", { className: "dbs-filters" }, h("div", { className: "dbs-kinds", role: "tablist" }, DBS_KINDS.map(([k, l, icon]) => h("button", { key: k, role: "tab", "aria-selected": s.kind === k, className: "dbs-kind" + (s.kind === k ? " on" : ""), onClick: () => this.set({ kind: k }) }, ic(icon, "small-icon"), l, h("span", null, kindCount(k).toLocaleString("es"))))), h("select", { className: "lb-select", value: s.tool, "aria-label": "Herramienta", onChange: (e) => this.set({ tool: e.target.value }) }, h("option", { value: "" }, "Todas las herramientas"), toolList.map(t => h("option", { key: t, value: t }, `${t} (${s.tools[t]})`))), h("label", { className: "dbs-date" }, "Desde", h("input", { type: "date", value: s.from, onChange: (e) => this.set({ from: e.target.value }) })), h("label", { className: "dbs-date" }, "Hasta", h("input", { type: "date", value: s.to, onChange: (e) => this.set({ to: e.target.value }) }))));
        const list = h("div", { className: "dbs-list", role: "listbox", "aria-label": "Resultados" }, s.err ? h("p", { className: "pi-warn" }, ic("info", "small-icon"), s.err) :
            s.loading && !s.items.length ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Buscando…") :
                !s.items.length ? h("div", { className: "vs-noresult" }, ic("search"), h("strong", null, s.q ? "Sin resultados" : "La base está vacía"), h("span", null, s.q ? "Prueba con otras palabras o quita filtros." : "Lo que hagas en el programa aparecerá aquí.")) :
                    [h("div", { key: "h", className: "dbs-count" }, `${s.total.toLocaleString("es")} resultado(s)`, s.loading ? h("span", { className: "vs-spin" }) : null),
                        ...s.items.map((it) => h("button", { key: it.kind + it.id, id: `dbs-${it.kind}-${it.id}`, role: "option", "aria-selected": !!(s.sel && s.sel.kind === it.kind && s.sel.id === it.id),
                            className: "dbs-item" + (s.sel && s.sel.kind === it.kind && s.sel.id === it.id ? " on" : ""), onClick: () => void this.open(it) }, h("span", { className: "dbs-kicon " + it.kind }, ic(DBS_ICON[it.kind] || "info", "small-icon")), h("span", { className: "dbs-item-t" }, h("strong", { className: "truncate" }, it.title), h("small", { className: "truncate" }, it.sub)), h("span", { className: "dbs-item-m" }, it.status >= 400 ? h("em", { className: "bad" }, it.status) : null, h("small", null, relTime(it.ts)), h("span", { className: "dbs-tool" }, it.tool)))),
                        s.items.length < s.total ? h("button", { key: "m", className: "vs-btn dbs-more", disabled: s.more, onClick: () => void this.search(true) }, s.more ? h("span", { className: "vs-spin" }) : null, `Cargar más (${(s.total - s.items.length).toLocaleString("es")})`) : null]);
        const body = h("div", { className: "dbs-wrap" }, bar, h("div", { className: "dbs-main" }, list, h("div", { className: "dbs-side" }, this.renderDetail())));
        return this.shell({ cls: "eoc-dialog dbs-dialog", icon: "db", tag: "DB", title: "Buscador de la base de datos", id: "dbs-title", desc: "Todo lo que se hizo y se generó en el programa: operaciones, códigos, etiquetas y archivos, descifrado solo en este equipo.", engines, body });
    }
}
