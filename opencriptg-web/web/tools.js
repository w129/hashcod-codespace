"use strict";
// Herramientas portadas de opencriptG v10 y rediseñadas con el lenguaje .vs-*:
// 1 Información técnica · 2 Generador por lotes · 3 Historial cifrado · 4 QR Vault · 5 Sesiones (diálogo).
// Patrones de referencia: Cult UI (halo-progress, rolling-number, border-beam-card), animate-ui (dialog, tabs)
// y Beautiful UI (listas con selección, estados vacíos); adaptados a los tokens del proyecto.
// ── utilidades ──
function relTime(iso) {
    const t = Date.parse(iso);
    if (!isFinite(t))
        return iso;
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 45)
        return "hace un momento";
    if (s < 3600)
        return `hace ${Math.round(s / 60)} min`;
    if (s < 86400)
        return `hace ${Math.round(s / 3600)} h`;
    return new Date(t).toLocaleDateString("es", { day: "2-digit", month: "short", year: "numeric" });
}
function maskVal(v, show) { return show ? v : v.slice(0, 4) + "•".repeat(Math.min(28, Math.max(0, v.length - 4))); }
async function exportFlow(path, body) {
    let r;
    try {
        r = await api(path, "POST", { ...body, mode: "saveas" });
    }
    catch (e) {
        if (/solo está disponible en Windows/.test((e === null || e === void 0 ? void 0 : e.message) || ""))
            r = await api(path, "POST", { ...body, mode: "downloads" });
        else
            throw e;
    }
    if (r && typeof r.saved === "string")
        ocgNoteOutput(r.saved);
    return r;
}
let ocgRawMap = null;
function ocgRaw(id) {
    if (!ocgRawMap) {
        ocgRawMap = {};
        for (const g of (window.OCG_CATALOG || []))
            for (const it of (g.items || g.types || []))
                ocgRawMap[it.id] = { ...it, cat: g.id };
    }
    return ocgRawMap[id];
}
// ── base de diálogo ──
class ToolDialog extends React.Component {
    constructor(props) {
        super(props);
        this.state = { closing: false, toast: null, busy: false };
        this.toastTimer = 0;
        this.onKey = (e) => { if (e.key === "Escape" && !this.state.busy && !e.ocgHandled) {
            e.preventDefault();
            this.close();
        } };
    }
    componentDidMount() { window.addEventListener("keydown", this.onKey); }
    componentWillUnmount() { window.removeEventListener("keydown", this.onKey); clearTimeout(this.toastTimer); }
    close() { if (this.state.closing)
        return; this.setState({ closing: true }); setTimeout(() => this.props.onClose(), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 190); }
    toast(kind, text) { text = ocgMsg(text); clearTimeout(this.toastTimer); this.setState({ toast: { kind, text, id: Date.now() } }); this.toastTimer = window.setTimeout(() => this.setState({ toast: null }), 3800); }
    async copy(text, msg = "Copiado") { try {
        await navigator.clipboard.writeText(text);
        this.toast("ok", msg);
    }
    catch {
        this.toast("err", "No se pudo copiar");
    } }
    shell(o) {
        const s = this.state;
        return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !s.busy)
                this.close(); } }, h("section", { className: "vs-dialog " + o.cls + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": o.id }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic(o.icon)), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: o.id }, h("span", { className: "eoc-tag" }, o.tag), o.title), h("p", null, o.desc)), o.noOutbox ? null : outboxBtn(this, OB_TAG_TOOL[o.tag] || "", o.title), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))), o.engines || null, h("div", { className: "vs-body" }, o.body), o.foot ? h("footer", { className: "vs-foot" }, o.foot) : null), s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
    }
}
// ── 1 · Información técnica ──
const TI_POSTURE = { modern: ["Moderno / recomendado", "ok"], caution: ["Usar con cuidado", "warn"], legacy: ["Heredado / conviene migrar", "bad"], future: ["Emergente / post-cuántico", "pq"], hashcod: ["Construcción propia de Hashcod", "hc"] };
const TI_LEGACY = /\b(md5|sha-?1\b|des3?|3des|rc4|rsa-?1024|blowfish|uuid ?v?1\b|uuid ?v?3\b|pin ?4|cbc-?mac)/;
const TI_CAUTION = /\b(rsa-?2048|rsa-?3072|aes-?192|salsa20|bcrypt|pbkdf2|scrypt|uuid ?v?5|sm4)\b/;
const TI_CATS = [["all", "Todas"], ["symmetric", "Simétricas"], ["asymmetric", "Asimétricas"], ["hashes", "Hashes"], ["macs", "MAC"], ["kdf", "KDF"], ["passwords", "Contraseñas"], ["identifiers", "Identificadores"], ["tokens", "Tokens"], ["pq", "Post-cuántico"]];
function tiCategory(it) {
    const raw = ocgRaw(it.id) || {};
    const base = ["symmetric", "asymmetric", "hashes", "passwords", "identifiers", "tokens", "pq"];
    const t = `${raw.originalLabel || it.label} ${it.engine} ${it.about} ${it.std}`.toLowerCase();
    if (it.cat === "macs")
        return /kdf|pbkdf|scrypt|argon|bcrypt|hkdf/.test(t) ? "kdf" : "macs";
    if (base.includes(it.cat))
        return it.cat;
    if (it.cat === "token_cards")
        return "tokens";
    if (/kem|kyber|dilithium|ml-dsa|ml-kem|slh-dsa|sphincs|falcon|pqc|post-quantum|post-cuánt/.test(t))
        return "pq";
    if (/argon|pbkdf|scrypt|bcrypt|hkdf|\bkdf\b/.test(t))
        return "kdf";
    if (/hmac|\bmac\b|cmac|poly1305|gmac|kmac/.test(t))
        return "macs";
    if (/rsa|ecdsa|ed25519|ed448|x25519|x448|ecdh|p-256|p-384|secp|signature|firma/.test(t))
        return "asymmetric";
    if (/password|passphrase|\bpin\b|contraseñ|diceware/.test(t))
        return "passwords";
    if (/uuid|ulid|ksuid|nanoid|snowflake|identifier|cuid/.test(t))
        return "identifiers";
    if (/token|jwt|api key|apikey|session|otp|totp|cookie|bearer|card/.test(t))
        return "tokens";
    if (/sha|blake|hash|digest|keccak|shake|ripemd/.test(t))
        return "hashes";
    return "symmetric";
}
function tiPosture(it, cat) {
    const raw = ocgRaw(it.id) || {};
    const t = `${raw.originalLabel || it.label}`.toLowerCase();
    if (TI_LEGACY.test(t))
        return "legacy";
    if (cat === "pq")
        return "future";
    if (TI_CAUTION.test(t))
        return "caution";
    if (/^(advanced_|neo_|apex_|mobile_|hashcod_)/.test(it.cat))
        return "hashcod";
    return "modern";
}
function tiGuide(it) {
    const cat = tiCategory(it);
    const base = TI_DATA.cat[cat] || TI_DATA.cat.symmetric;
    const ov = TI_DATA.ov[it.id] || {};
    return { cat, ...base, ...ov };
}
class TechInfoDialog extends ToolDialog {
    constructor(props) { var _a, _b; super(props); this.state = { ...this.state, q: ((_a = props.arg) === null || _a === void 0 ? void 0 : _a.q) || "", cat: "all", sel: ((_b = props.arg) === null || _b === void 0 ? void 0 : _b.id) || "", limit: 120 }; }
    render() {
        const s = this.state;
        const app = this.props.app;
        const all = app.hcIndex();
        const q = s.q.trim().toLowerCase();
        const list = all.filter(x => (!q || x.hay.includes(q)) && (s.cat === "all" || tiCategory(x) === s.cat));
        const sel = all.find(x => x.id === s.sel) || list[0];
        const g = sel ? tiGuide(sel) : null;
        const pos = sel ? tiPosture(sel, g.cat) : "modern";
        const raw = sel ? ocgRaw(sel.id) || {} : {};
        const sec = (title, items, kind) => (items === null || items === void 0 ? void 0 : items.length) ? h("div", { className: "ti-sec " + kind }, h("h4", null, title), h("ul", null, items.map((x, i) => h("li", { key: i }, ic(kind === "avoid" ? "x" : kind === "use" ? "check" : "right", "small-icon"), h("span", null, x))))) : null;
        const md = sel ? [`# ${sel.label} (${sel.variant})`, "", `- Postura: ${TI_POSTURE[pos][0]}`, `- Formato: ${sel.engine}`, `- Entropía: ${sel.entropy}`, `- Espacio de búsqueda: ${raw.space || "—"}`, `- Estándar: ${sel.std || "—"}`, "", sel.about, "", `**Mejor uso:** ${g.bestFit}`, `**Hogar habitual:** ${g.home}`, "", "## Dónde usarlo", ...(g.use || []).map((x) => "- " + x), "", "## Dónde no usarlo", ...(g.avoid || []).map((x) => "- " + x), "", "## Entornos típicos", ...(g.where || []).map((x) => "- " + x), "", "## Notas operativas", ...(g.notes || []).map((x) => "- " + x)].join("\n") : "";
        const body = h("div", { className: "ti-layout" }, h("aside", { className: "ti-list" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar entre los 10.100…", "aria-label": "Buscar código", onChange: (e) => this.setState({ q: e.target.value, limit: 120 }) })), h("div", { className: "ti-chips" }, TI_CATS.map(([k, l]) => h("button", { key: k, className: "lk-chip" + (s.cat === k ? " on" : ""), onClick: () => this.setState({ cat: k, limit: 120 }) }, l))), h("div", { className: "ti-count" }, `${list.length.toLocaleString("es")} códigos`), h("div", { className: "ti-items" }, list.slice(0, s.limit).map(x => { const p = tiPosture(x, tiCategory(x)); return h("button", { key: x.id, className: "ti-item" + ((sel === null || sel === void 0 ? void 0 : sel.id) === x.id ? " on" : ""), onClick: () => this.setState({ sel: x.id }) }, h("i", { className: "ti-dot " + TI_POSTURE[p][1], title: TI_POSTURE[p][0] }), h("span", { className: "truncate" }, x.label), h("small", null, x.variant)); }), list.length > s.limit ? h("button", { className: "cat-more", onClick: () => this.setState({ limit: s.limit + 300 }) }, `Mostrar más (${(list.length - s.limit).toLocaleString("es")})`) : null, !list.length ? h("div", { className: "vs-noresult" }, "Sin resultados") : null)), sel ? h("article", { className: "ti-detail", key: sel.id }, h("div", { className: "ti-top" }, h("span", { className: "vs-variant" }, sel.variant), h("span", { className: "ti-badge " + TI_POSTURE[pos][1] }, TI_POSTURE[pos][0]), h("span", { className: "ti-catname" }, sel.catLabel)), h("h3", null, sel.label), h("p", { className: "ti-about" }, sel.about || "—"), h("div", { className: "eoc-tiles ti-tiles" }, h("div", { className: "eoc-tile" }, h("span", null, "Formato de salida"), h("strong", { className: "ti-small" }, sel.engine || "—")), h("div", { className: "eoc-tile" }, h("span", null, "Entropía"), h("strong", { className: "ti-small" }, sel.entropy || "—")), h("div", { className: "eoc-tile" }, h("span", null, "Espacio de búsqueda"), h("strong", { className: "ti-small" }, raw.space || "—")), h("div", { className: "eoc-tile" }, h("span", null, "Estándar"), h("strong", { className: "ti-small" }, sel.std || "—"))), h("div", { className: "ti-fit" }, h("div", null, h("span", null, "Mejor uso"), h("strong", null, g.bestFit)), h("div", null, h("span", null, "Hogar habitual"), h("strong", null, g.home))), pos === "hashcod" ? h("p", { className: "pi-warn" }, ic("info", "small-icon"), "Construcción propia de Hashcod sobre primitivas estándar. Para interoperar con otros sistemas, usa el tipo estándar equivalente.") : null, /card/.test(sel.id) ? h("p", { className: "pi-warn" }, ic("info", "small-icon"), "Datos de prueba: no son tarjetas reales ni sirven para pagar.") : null, h("div", { className: "ti-grid" }, sec("Dónde usarlo", g.use, "use"), sec("Dónde no usarlo", g.avoid, "avoid"), sec("Entornos típicos", g.where, "where"), sec("Notas operativas", g.notes, "notes")), h("div", { className: "ti-actions" }, h("button", { className: "vs-btn primary", onClick: () => { void app.hcGenerate(sel); this.toast("ok", "Generado y guardado en el Explorador"); } }, ic("plus", "small-icon"), "Generar este código"), h("button", { className: "vs-btn", onClick: () => { this.props.onClose(); app.setState({ tool: "batch", toolArg: { id: sel.id } }); } }, ic("layers", "small-icon"), "Generar un lote"), h("button", { className: "vs-btn", onClick: () => void this.copy(md, "Ficha copiada en Markdown") }, ic("copy", "small-icon"), "Copiar ficha"))) : h("div", { className: "viewer-empty" }, ic("info"), h("strong", null, "Elige un código")));
        return this.shell({ cls: "tool-wide", icon: "info", tag: "INFO", title: "Información técnica", id: "ti-title", desc: "Qué es cada código, dónde usarlo y dónde no, con su postura de seguridad.", body });
    }
}
// ── 2 · Generador por lotes ──
const BT_ALPHA = [["hex", "Hex"], ["base64url", "Base64url"], ["base64", "Base64"], ["alnum", "Alfanumérico"], ["alpha", "Letras"], ["numeric", "Números"], ["crockford", "Crockford"], ["custom", "Propio"]];
class BatchStudio extends ToolDialog {
    constructor(props) {
        var _a;
        super(props);
        const id = (_a = props.arg) === null || _a === void 0 ? void 0 : _a.id;
        const it = id ? props.app.hcIndex().find(x => x.id === id) : null;
        this.state = { ...this.state, src: it ? "catalog" : "custom", item: it || null, q: "", charset: "base64url", custom: "", length: 32, prefix: "", qty: 10, items: [], stats: null, java: null, progress: 0, show: false, history: true, saved: null, limit: 200 };
    }
    async generate() {
        const s = this.state;
        this.setState({ busy: true, items: [], stats: null, java: null, saved: null, progress: 0 });
        try {
            if (s.src === "custom") {
                const r = await api("/api/batch", "POST", { action: "generate", charset: s.charset, custom: s.custom, length: Number(s.length), qty: Number(s.qty), prefix: s.prefix.trim(), verify: true });
                this.setState({ items: r.items, stats: r.stats, java: r.java, busy: false, progress: 1 });
            }
            else {
                const gen = window.OCG_GEN;
                const raw = ocgRaw(s.item.id) || {};
                const n = Math.max(1, Math.min(500, Number(s.qty) || 10));
                const out = [];
                for (let i = 0; i < n; i++) {
                    out.push({ value: String(await gen.generate(s.item.id, raw.hasLen ? Number(s.length) : 32, raw.id === "apikey" && s.prefix ? { prefix: s.prefix.trim() } : {})) });
                    if (i % 20 === 19) {
                        this.setState({ progress: (i + 1) / n });
                        await new Promise(r => setTimeout(r, 0));
                    }
                }
                const r = await api("/api/batch", "POST", { action: "analyze", items: out, verify: true });
                this.setState({ items: out, stats: r.stats, java: r.java, busy: false, progress: 1 });
            }
        }
        catch (e) {
            this.setState({ busy: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo generar");
        }
    }
    meta() { const s = this.state; return s.src === "custom" ? { typeId: "custom_" + s.charset, label: `Personalizado · ${BT_ALPHA.find(x => x[0] === s.charset)[1]} · ${s.length}`, variant: "", charset: s.charset, custom: s.custom, length: Number(s.length), prefix: s.prefix } : { typeId: s.item.id, label: s.item.label, variant: s.item.variant }; }
    async save() {
        const s = this.state;
        this.setState({ busy: true });
        try {
            const r = await api("/api/batch", "POST", { action: "save", items: s.items, history: s.history, ...this.meta() });
            this.setState({ busy: false, saved: r.saved, java: r.java || s.java });
            await this.props.app.refreshFiles();
            try {
                await revealSavedFile(r.saved.path, r.saved.external);
                this.toast("ok", `Lote guardado${r.historyAdded ? " · " + r.historyAdded + " en el historial" : ""} · carpeta abierta`);
            }
            catch (e) {
                this.toast("err", "Guardado, pero no se pudo abrir la carpeta: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
            }
        }
        catch (e) {
            this.setState({ busy: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo guardar");
        }
    }
    async exportAs(format) {
        try {
            const r = await exportFlow("/api/batch", { action: "export", format, items: this.state.items, ...this.meta() });
            if (!r.cancelled)
                this.toast("ok", "Exportado en " + r.exported);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo exportar");
        }
    }
    render() {
        const s = this.state;
        const all = this.props.app.hcIndex();
        const q = s.q.trim().toLowerCase();
        const hits = q ? all.filter(x => x.hay.includes(q)).slice(0, 8) : [];
        const raw = s.item ? ocgRaw(s.item.id) || {} : {};
        const st = s.stats, jv = s.java;
        const showLen = s.src === "custom" || raw.hasLen;
        const verdict = st ? (st.theoretical ? (st.p >= 0.01 ? "Distribución compatible con uniforme" : "Desviación significativa (p < 0,01)") : "Lote del catálogo: el χ² mide el alfabeto observado") : "";
        const hmax = st ? Math.max(1, ...st.hist) : 1;
        const body = [
            h("section", { className: "vs-step", key: "t" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "1"), "Tipo de código"), segmented([["catalog", "Del catálogo (10.100)"], ["custom", "Personalizado"]], s.src, v => this.setState({ src: v, items: [], stats: null, saved: null })), s.src === "catalog" ? h("div", null, h("div", { className: "vs-search", style: { marginTop: "10px" } }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar código…", "aria-label": "Buscar código", onChange: (e) => this.setState({ q: e.target.value }), onKeyDown: (e) => { if (e.key === "Enter" && hits[0])
                    this.setState({ item: hits[0], q: "" }); } })), q ? h("div", { className: "vs-results" }, hits.length ? hits.map(x => h("button", { key: x.id, className: "vs-result", onClick: () => this.setState({ item: x, q: "", items: [], stats: null }) }, h("span", { className: "vs-variant" }, x.variant), h("span", { className: "truncate", style: { flex: 1 } }, x.label), h("small", { className: "truncate" }, x.catLabel))) : h("div", { className: "vs-noresult" }, "Sin resultados"))
                : h("div", { className: "vs-chips" }, ["aes256", "chacha20", "uuid4", "apikey", "random_hex", "sha256", "ulid"].map(id => all.find(x => x.id === id)).filter(Boolean).map((x) => { var _a; return h("button", { key: x.id, className: "vs-chip" + (((_a = s.item) === null || _a === void 0 ? void 0 : _a.id) === x.id ? " on" : ""), onClick: () => this.setState({ item: x, items: [], stats: null }) }, x.label); })), s.item ? h("div", { className: "vs-code-card" }, h("div", { className: "vs-code-icon" }, ic("layers")), h("div", { style: { minWidth: 0, flex: 1 } }, h("div", { className: "vs-code-top" }, h("span", { className: "vs-variant" }, s.item.variant), h("span", { className: "vs-cat truncate" }, s.item.catLabel)), h("strong", { className: "truncate" }, s.item.label), h("code", { className: "eoc-val truncate" }, `${s.item.engine} · ${s.item.entropy}`))) : null)
                : h("div", null, h("div", { className: "eoc-row", style: { marginTop: "10px" } }, h("label", null, "Alfabeto"), h("div", { className: "ti-chips", role: "radiogroup", "aria-label": "Alfabeto" }, BT_ALPHA.map(([k, l]) => h("button", { key: k, role: "radio", "aria-checked": s.charset === k, className: "lk-chip" + (s.charset === k ? " on" : ""), onClick: () => this.setState({ charset: k }) }, l)))), s.charset === "custom" ? h("div", { className: "eoc-row" }, h("label", null, "Caracteres"), h("input", { className: "pi-name", value: s.custom, placeholder: "p. ej. ACDEFHJKMNPRTWXY347", spellCheck: false, onChange: (e) => this.setState({ custom: e.target.value }) })) : null)),
            h("section", { className: "vs-step", key: "o" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Opciones"), showLen ? h("div", { className: "eoc-row" }, h("label", null, "Longitud"), h("div", { className: "bt-stepper" }, h("button", { onClick: () => this.setState({ length: Math.max(4, Number(s.length) - 4) }), "aria-label": "Menos" }, "−"), h("input", { type: "number", min: 4, max: 1024, value: s.length, "aria-label": "Longitud", onChange: (e) => this.setState({ length: e.target.value }) }), h("button", { onClick: () => this.setState({ length: Math.min(1024, Number(s.length) + 4) }), "aria-label": "Más" }, "+")), h("div", { className: "pi-presets" }, [16, 24, 32, 64, 128].map(n => h("button", { key: n, className: "eoc-op" + (Number(s.length) === n ? " on" : ""), onClick: () => this.setState({ length: n }) }, n)))) : h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Este tipo tiene un tamaño fijo definido por su estándar."), (s.src === "custom" || raw.id === "apikey") ? h("div", { className: "eoc-row" }, h("label", null, "Prefijo"), h("input", { className: "pi-scope", value: s.prefix, maxLength: 16, placeholder: "ocg_", spellCheck: false, onChange: (e) => this.setState({ prefix: e.target.value }) })) : null, h("div", { className: "eoc-row" }, h("label", null, "Cantidad"), segmented([["10", "10"], ["100", "100"], ["500", "500"]], String(s.qty), v => this.setState({ qty: Number(v) })), h("input", { type: "number", min: 1, max: 500, value: s.qty, className: "eoc-n", "aria-label": "Cantidad", onChange: (e) => this.setState({ qty: e.target.value }) })), h("button", { className: "vs-btn primary bt-go", disabled: s.busy || (s.src === "catalog" && !s.item), onClick: () => void this.generate() }, s.busy ? h("span", { className: "vs-spin dark" }) : ic("spark", "small-icon"), s.busy ? "Generando…" : `Generar ${s.qty} códigos`), s.busy || (s.progress > 0 && s.progress < 1) ? h("div", { className: "bt-progress", role: "progressbar", "aria-valuenow": Math.round(s.progress * 100) }, h("i", { style: { transform: `scaleX(${Math.max(0.04, s.progress)})` } })) : null),
            st ? h("section", { className: "vs-step", key: "r" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Resultado", h("small", null, verdict)), h("div", { className: "eoc-tiles" }, h("div", { className: "eoc-tile" }, h("span", null, "Elementos"), h("strong", null, h(RollNum, { value: st.n })), h("small", null, `longitud ${st.minLen === st.maxLen ? st.minLen : st.minLen + "–" + st.maxLen}`)), h("div", { className: "eoc-tile" + (st.entropyBits >= 128 ? " good" : st.entropyBits ? " bad" : "") }, h("span", null, "Entropía por código"), h("strong", null, st.entropyBits ? h(RollNum, { value: st.entropyBits, digits: 1 }) : "—"), h("small", null, st.entropyBits ? "bits (≥ 128 recomendado)" : "según el estándar del tipo")), h("div", { className: "eoc-tile" + (st.dupes === 0 ? " good" : " bad") }, h("span", null, "Duplicados"), h("strong", null, h(RollNum, { value: st.dupes })), h("small", null, st.collisionLog10 ? `P(colisión) ≈ 10^${Math.round(st.collisionLog10)}` : "en este lote")), h("div", { className: "eoc-tile" + (st.theoretical ? (st.p >= 0.01 ? " good" : " bad") : "") }, h("span", null, "χ² de uniformidad"), h("strong", null, h(RollNum, { value: st.chi2, digits: 1 })), h("small", null, `gl ${st.dof} · p = ${st.p.toFixed(3)}`)), h("div", { className: "eoc-tile" }, h("span", null, "Shannon"), h("strong", null, h(RollNum, { value: st.shannonChar, digits: 3 })), h("small", null, `bits/carácter (máx. ${Math.log2(Math.max(2, st.alphabet)).toFixed(2)})`)), h("div", { className: "eoc-tile" }, h("span", null, "Alfabeto"), h("strong", null, h(RollNum, { value: st.alphabet })), h("small", null, st.theoretical ? "símbolos posibles" : "símbolos observados"))), st.hist.length > 1 ? h("div", { className: "bt-hist", "aria-label": "Frecuencia por símbolo" }, st.hist.map((c, i) => h("span", { key: i, style: { height: `${Math.max(3, (c / hmax) * 100)}%` }, title: `${c}` }))) : null, h("div", { className: "bt-listhead" }, h("strong", null, "Códigos"), h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: s.show, onChange: (e) => this.setState({ show: e.target.checked }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Mostrar"), h("button", { className: "vs-btn", onClick: () => void this.copy(s.items.map((x) => x.value).join("\n"), `${s.items.length} códigos copiados`) }, ic("copy", "small-icon"), "Copiar todo")), h("ol", { className: "bt-list" }, s.items.slice(0, s.limit).map((x, i) => h("li", { key: i }, h("code", { title: s.show ? x.value : "" }, maskVal(x.value, s.show)), h("button", { className: "vs-copy", "aria-label": "Copiar", onClick: () => void this.copy(x.value) }, ic("copy", "small-icon"))))), s.items.length > s.limit ? h("button", { className: "cat-more", onClick: () => this.setState({ limit: s.limit + 300 }) }, `Mostrar ${s.items.length - s.limit} más`) : null, h("div", { className: "bt-export" }, h("span", null, "Exportar"), ["csv", "json", "md", "txt"].map(f => h("button", { key: f, className: "eoc-op", onClick: () => void this.exportAs(f) }, f.toUpperCase())))) : null,
            s.saved ? h("div", { className: "vs-kv saved", key: "sv" }, h("span", null, "Guardado"), h("code", { className: "truncate" }, s.saved.external || s.saved.path)) : null
        ];
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · CSPRNG sin sesgo"), h("span", { className: "eoc-engine on" }, "Web Crypto · catálogo"), h("span", { className: "eoc-engine" + (jv ? (jv.available ? (jv.verified ? " on" : " off") : " off") : "") }, jv ? (jv.available ? (jv.verified ? `Java ${jv.version} · χ² coincide` : "Java · difiere") : "Java · no detectado") : "Java · verificador"));
        const foot = h("div", { className: "vs-action" }, h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: s.history, onChange: (e) => this.setState({ history: e.target.checked }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Añadir al historial"), h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !s.items.length || s.busy, onClick: () => void this.save() }, ic("folder", "small-icon"), "Guardar y abrir carpeta"));
        return this.shell({ cls: "eoc-dialog tool-mid", icon: "layers", tag: "LOTE", title: "Generador por lotes", id: "bt-title", desc: "Genera 10, 100 o 500 códigos a la vez, comprueba que no se repitan y que se distribuyan de forma uniforme.", engines, body, foot });
    }
}
// ── 3 · Historial cifrado ──
class HistoryDialog extends ToolDialog {
    constructor(props) { super(props); this.state = { ...this.state, items: null, err: "", q: "", tool: "all", sel: {}, shown: {}, confirmClear: false, limit: 150 }; }
    componentDidMount() { super.componentDidMount(); void this.load(); }
    async load() { try {
        const r = await api("/api/history", "POST", { action: "list" });
        this.setState({ items: r.items || [], err: "" });
    }
    catch (e) {
        this.setState({ items: [], err: (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir" });
    } }
    async del(ids) { try {
        await api("/api/history", "POST", { action: "delete", ids });
        this.setState({ sel: {} });
        this.toast("ok", ids.length > 1 ? `${ids.length} entradas borradas` : "Entrada borrada");
        await this.load();
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    async clear() { try {
        await api("/api/history", "POST", { action: "clear" });
        this.setState({ confirmClear: false, sel: {} });
        this.toast("ok", "Historial vaciado");
        await this.load();
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    async exportAs(format, ids) { try {
        const r = await exportFlow("/api/history", { action: "export", format, ids });
        if (!r.cancelled)
            this.toast("ok", `${r.count} entradas exportadas en ${r.saved}`);
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    render() {
        const s = this.state;
        const items = s.items || [];
        const tools = Array.from(new Set(items.map(x => x.tool))).filter(Boolean);
        const q = s.q.trim().toLowerCase();
        const list = items.filter(x => (s.tool === "all" || x.tool === s.tool) && (!q || `${x.label} ${x.variant} ${x.type} ${x.tool} ${x.value}`.toLowerCase().includes(q)));
        const selIds = Object.keys(s.sel).filter(k => s.sel[k]);
        const allSel = list.length > 0 && list.every(x => s.sel[x.id]);
        const body = s.items === null ? h("div", { className: "viewer-empty" }, h("span", { className: "viewer-spinner" }), h("span", null, "Descifrando el historial…"))
            : s.err ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.err)
                : !items.length ? h("div", { className: "hi-empty" }, h("span", { className: "hi-empty-icon" }, ic("clock")), h("strong", null, "Aún no hay nada en el historial"), h("p", null, "Cada código que generes desde el catálogo o con el Generador por lotes aparecerá aquí, cifrado con tu code de acceso."))
                    : h("div", null, h("div", { className: "hi-bar" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar por nombre, tipo o valor…", "aria-label": "Buscar en el historial", onChange: (e) => this.setState({ q: e.target.value, limit: 150 }) })), h("div", { className: "ti-chips" }, [["all", "Todo"], ...tools.map(t => [t, t])].map(([k, l]) => h("button", { key: k, className: "lk-chip" + (s.tool === k ? " on" : ""), onClick: () => this.setState({ tool: k }) }, l)))), h("div", { className: "hi-actions" }, h("label", { className: "hi-check" }, h("input", { type: "checkbox", checked: allSel, onChange: () => { const n = { ...s.sel }; list.forEach(x => { n[x.id] = !allSel; }); this.setState({ sel: n }); } }), `${list.length.toLocaleString("es")} de ${items.length.toLocaleString("es")}`), selIds.length ? h("span", { className: "hi-selcount" }, `${selIds.length} seleccionadas`) : null, h("div", { className: "hi-export" }, h("span", null, selIds.length ? "Exportar selección" : "Exportar todo"), ["csv", "json", "md", "txt"].map(f => h("button", { key: f, className: "eoc-op", onClick: () => void this.exportAs(f, selIds) }, f.toUpperCase()))), selIds.length ? h("button", { className: "vs-btn", onClick: () => void this.del(selIds) }, ic("x", "small-icon"), "Borrar") : null), h("div", { className: "hi-list" }, list.slice(0, s.limit).map(x => h("div", { key: x.id, className: "hi-row" + (s.sel[x.id] ? " on" : "") }, h("input", { type: "checkbox", checked: !!s.sel[x.id], "aria-label": "Seleccionar", onChange: () => this.setState({ sel: { ...s.sel, [x.id]: !s.sel[x.id] } }) }), h("div", { className: "hi-main" }, h("div", { className: "hi-meta" }, h("span", { className: "hi-tool" }, x.tool), x.variant ? h("span", { className: "vs-variant" }, x.variant) : null, h("strong", { className: "truncate" }, x.label || x.type), h("small", null, relTime(x.ts))), h("code", { className: "hi-val" }, maskVal(x.value, !!s.shown[x.id]))), h("div", { className: "hi-btns" }, h("button", { className: "vs-copy", title: s.shown[x.id] ? "Ocultar" : "Mostrar", "aria-label": "Mostrar u ocultar", onClick: () => this.setState({ shown: { ...s.shown, [x.id]: !s.shown[x.id] } }) }, ic(s.shown[x.id] ? "lock" : "search", "small-icon")), h("button", { className: "vs-copy", title: "Copiar", "aria-label": "Copiar", onClick: () => void this.copy(x.value) }, ic("copy", "small-icon")), h("button", { className: "vs-copy", title: "Crear QR", "aria-label": "Crear QR", onClick: () => { this.props.onClose(); this.props.app.setState({ tool: "qr", toolArg: { entries: [x] } }); } }, ic("grid", "small-icon")), h("button", { className: "vs-copy", title: "Borrar", "aria-label": "Borrar", onClick: () => void this.del([x.id]) }, ic("x", "small-icon")))))), list.length > s.limit ? h("button", { className: "cat-more", onClick: () => this.setState({ limit: s.limit + 300 }) }, `Mostrar ${list.length - s.limit} más`) : null);
        const foot = h("div", { className: "vs-action" }, h("span", { className: "vs-action-note" }, ic("shield", "small-icon"), " Cifrado con AES-256-GCM y una clave que solo se abre con tu code de acceso. Máximo 5.000 entradas."), items.length ? (s.confirmClear ? h("div", { className: "hi-confirm" }, h("span", null, "¿Vaciar todo?"), h("button", { className: "vs-btn", onClick: () => this.setState({ confirmClear: false }) }, "Cancelar"), h("button", { className: "vs-btn danger", onClick: () => void this.clear() }, "Sí, vaciar"))
            : h("button", { className: "vs-btn", onClick: () => this.setState({ confirmClear: true }) }, "Vaciar historial")) : null);
        return this.shell({ cls: "tool-mid", icon: "clock", tag: "HIST", title: "Historial cifrado", id: "hi-title", desc: "Todo lo que generas queda aquí: busca, copia, crea un QR o exporta a CSV, JSON, Markdown o TXT.", body, foot });
    }
}
// ── 4 · QR Vault ──
const QR_THEMES = { claro: ["#000000", "#ffffff"], oscuro: ["#f4f4f5", "#0b0c0d"], sellado: ["#143478", "#f7f5ee"] };
function qrPath(rows) {
    let d = "";
    rows.forEach((r, y) => { for (let x = 0; x < r.length; x++)
        if (r[x] === "1")
            d += `M${x + 4} ${y + 4}h1v1h-1z`; });
    return d;
}
class QrVault extends ToolDialog {
    constructor(props) {
        var _a;
        super(props);
        const pre = ((_a = props.arg) === null || _a === void 0 ? void 0 : _a.entries) || [];
        this.state = { ...this.state, src: pre.length ? "history" : "history", hist: null, q: "", sel: Object.fromEntries(pre.map((x) => [x.id, true])), preset: pre, text: "", mode: "single", style: "packet", level: "Q", theme: "claro", scale: 10, cards: [], making: false };
    }
    componentDidMount() { super.componentDidMount(); void api("/api/history", "POST", { action: "list" }).then(r => this.setState({ hist: r.items || [] }), () => this.setState({ hist: [] })); }
    payloadFor(rows) {
        const s = this.state;
        if (s.src === "text")
            return s.text;
        if (s.mode === "bundle")
            return JSON.stringify({ ocg: 1, kind: "bundle", created: new Date().toISOString(), items: rows.map(r => ({ label: r.label, variant: r.variant, type: r.type, value: r.value })) });
        const r = rows[0];
        return s.style === "raw" ? r.value : JSON.stringify({ ocg: 1, label: r.label, variant: r.variant, type: r.type, value: r.value });
    }
    async make() {
        const s = this.state;
        const hist = s.hist || [];
        const chosen = hist.filter(x => s.sel[x.id]).concat(s.preset.filter((p) => s.sel[p.id] && !hist.some(x => x.id === p.id)));
        if (s.src === "history" && !chosen.length) {
            this.toast("err", "Elige al menos un código del historial");
            return;
        }
        if (s.src === "text" && !s.text.trim()) {
            this.toast("err", "Escribe el contenido del QR");
            return;
        }
        const groups = s.src === "text" ? [[{ label: "Texto propio", value: s.text }]] : s.mode === "bundle" ? [chosen] : chosen.slice(0, 12).map(x => [x]);
        this.setState({ making: true, cards: [] });
        const cards = [];
        for (const g of groups) {
            const payload = this.payloadFor(g);
            try {
                const r = await api("/api/qr", "POST", { action: "make", payload, level: s.level });
                cards.push({ id: Math.random().toString(36).slice(2), title: s.mode === "bundle" ? `Paquete de ${g.length}` : g[0].label, sub: g[0].variant || "", payload, ...r, check: null });
            }
            catch (e) {
                cards.push({ id: Math.random().toString(36).slice(2), title: g[0].label, error: (e === null || e === void 0 ? void 0 : e.message) || "Error", payload });
            }
        }
        this.setState({ cards, making: false }, () => { if (cards[0] && !cards[0].error)
            void this.verify(cards[0].id); });
    }
    async verify(id) {
        const s = this.state;
        const c = s.cards.find((x) => x.id === id);
        if (!c)
            return;
        this.setCard(id, { checking: true });
        try {
            const r = await api("/api/qr", "POST", { action: "verify", payload: c.payload, level: s.level, theme: s.theme, scale: s.scale });
            this.setCard(id, { checking: false, check: r.java });
        }
        catch (e) {
            this.setCard(id, { checking: false, check: { error: e === null || e === void 0 ? void 0 : e.message } });
        }
    }
    setCard(id, patch) { this.setState((st) => ({ cards: st.cards.map((x) => x.id === id ? { ...x, ...patch } : x) })); }
    async download(c) {
        try {
            const r = await exportFlow("/api/qr", { action: "export", payload: c.payload, level: this.state.level, theme: this.state.theme, scale: this.state.scale, label: c.title });
            if (!r.cancelled) {
                this.toast("ok", "QR guardado en " + r.saved);
                this.setCard(c.id, { check: r.java });
            }
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    render() {
        const s = this.state;
        const hist = s.hist || [];
        const q = s.q.trim().toLowerCase();
        const list = hist.filter(x => !q || `${x.label} ${x.variant} ${x.tool}`.toLowerCase().includes(q)).slice(0, 80);
        const nSel = Object.keys(s.sel).filter(k => s.sel[k]).length;
        const [fg, bg] = QR_THEMES[s.theme];
        const body = [
            h("section", { className: "vs-step", key: "s" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "1"), "Contenido", h("small", null, s.src === "history" ? `${nSel} elegido(s)` : `${new TextEncoder().encode(s.text).length} bytes`)), segmented([["history", "Del historial"], ["text", "Texto propio"]], s.src, v => this.setState({ src: v })), s.src === "history" ? (s.hist === null ? h("div", { className: "vs-noresult" }, "Cargando historial…") : !hist.length && !s.preset.length ? h("div", { className: "vs-noresult" }, "El historial está vacío: genera códigos desde el catálogo o con el Generador por lotes.") : h("div", null, h("div", { className: "vs-search", style: { marginTop: "10px" } }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Filtrar historial…", "aria-label": "Filtrar historial", onChange: (e) => this.setState({ q: e.target.value }) })), h("div", { className: "qr-pick" }, list.map(x => h("label", { key: x.id, className: "qr-opt" + (s.sel[x.id] ? " on" : "") }, h("input", { type: "checkbox", checked: !!s.sel[x.id], onChange: () => this.setState({ sel: { ...s.sel, [x.id]: !s.sel[x.id] } }) }), h("span", { className: "truncate" }, x.label || x.type), h("small", null, relTime(x.ts)))))))
                : h("textarea", { className: "qr-text", value: s.text, rows: 4, placeholder: "Pega aquí el valor o texto (máx. 2.953 bytes con nivel L).", onChange: (e) => this.setState({ text: e.target.value }) })),
            h("section", { className: "vs-step", key: "o" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Formato"), s.src === "history" ? h("div", { className: "eoc-row" }, h("label", null, "Modo"), segmented([["single", "Un QR por código"], ["bundle", "Un paquete con todos"]], s.mode, v => this.setState({ mode: v }))) : null, s.src === "history" && s.mode === "single" ? h("div", { className: "eoc-row" }, h("label", null, "Contenido"), segmented([["packet", "Paquete OCG (nombre + valor)"], ["raw", "Solo el valor"]], s.style, v => this.setState({ style: v }))) : null, h("div", { className: "eoc-row" }, h("label", null, "Corrección"), segmented([["L", "L · 7 %"], ["M", "M · 15 %"], ["Q", "Q · 25 %"], ["H", "H · 30 %"]], s.level, v => this.setState({ level: v }))), h("div", { className: "eoc-row" }, h("label", null, "Tema"), segmented([["claro", "Claro"], ["oscuro", "Oscuro"], ["sellado", "Sellado"]], s.theme, v => this.setState({ theme: v }))), h("div", { className: "eoc-row" }, h("label", null, "Tamaño PNG"), h("input", { type: "range", min: 4, max: 20, value: s.scale, className: "qr-range", "aria-label": "Píxeles por módulo", onChange: (e) => this.setState({ scale: Number(e.target.value) }) }), h("span", { className: "qr-scale" }, `${s.scale} px/módulo`)), h("button", { className: "vs-btn primary bt-go", disabled: s.making, onClick: () => void this.make() }, s.making ? h("span", { className: "vs-spin dark" }) : ic("grid", "small-icon"), s.making ? "Creando…" : "Crear QR")),
            s.cards.length ? h("section", { className: "vs-step", key: "c" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Códigos QR", h("small", null, "un QR con un secreto es tan sensible como el secreto")), h("div", { className: "qr-cards" }, s.cards.map((c) => c.error ? h("div", { key: c.id, className: "qr-card err" }, h("strong", null, c.title), h("p", { className: "pi-warn" }, ic("info", "small-icon"), c.error)) : h("div", { key: c.id, className: "qr-card" }, h("div", { className: "qr-svgwrap", style: { background: bg } }, h("svg", { viewBox: `0 0 ${c.size + 8} ${c.size + 8}`, role: "img", "aria-label": "Código QR de " + c.title, shapeRendering: "crispEdges" }, h("rect", { width: c.size + 8, height: c.size + 8, fill: bg }), h("path", { d: qrPath(c.rows), fill: fg }))), h("div", { className: "qr-info" }, h("strong", { className: "truncate" }, c.title), h("small", null, `v${c.version} · ${c.size}×${c.size} · nivel ${c.level} · máscara ${c.mask}`), h("small", null, `${c.bytes} / ${c.capacity} bytes`), h("span", { className: "qr-check " + (c.checking ? "" : c.check ? (c.check.verified ? "ok" : c.check.available === false ? "na" : "bad") : "") }, c.checking ? "Leyendo con ZXing…" : c.check ? (c.check.verified ? `ZXing (Java) lo lee: ✓ nivel ${c.check.ecl}` : c.check.available === false ? "Java no detectado" : "ZXing no lo leyó") : "Sin verificar")), h("div", { className: "qr-btns" }, h("button", { className: "vs-btn", onClick: () => void this.verify(c.id) }, ic("shield", "small-icon"), "Verificar"), h("button", { className: "vs-btn", onClick: () => void this.copy(c.payload, "Contenido copiado") }, ic("copy", "small-icon"), "Copiar"), h("button", { className: "vs-btn primary", onClick: () => void this.download(c) }, ic("save", "small-icon"), "PNG")))))) : null
        ];
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · codificador QR (ISO/IEC 18004)"), h("span", { className: "eoc-engine on" }, "Java + ZXing · lector"), h("span", { className: "eoc-engine on" }, "SVG · vista nítida"));
        return this.shell({ cls: "eoc-dialog tool-mid", icon: "grid", tag: "QR", title: "QR Vault", id: "qr-title", desc: "Convierte códigos en QR para respaldarlos o pasarlos a otro dispositivo; cada QR se puede leer con ZXing para comprobarlo.", engines, body });
    }
}
// ── 5 · Sesiones ──
class SessionDialog extends ToolDialog {
    constructor(props) {
        super(props);
        this.fileInput = null;
        this.state = { ...this.state, tab: props.tab === "save" ? "save" : "open", list: null, name: props.app.state.sessName || ("Sesión " + new Date().toLocaleDateString("es")) };
    }
    componentDidMount() { super.componentDidMount(); void this.load(); }
    async load() { try {
        const r = await api("/api/sessions", "POST", { action: "list" });
        this.setState({ list: r.sessions || [] });
    }
    catch (e) {
        this.setState({ list: [] });
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    async open(path, name) { try {
        const r = await api("/api/sessions", "POST", { action: "open", path });
        this.props.app.applySession(r.data, name);
        this.props.onClose();
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir");
    } }
    importFile(f) {
        if (!f)
            return;
        if (f.size > 3 * 1024 * 1024) {
            this.toast("err", "Archivo demasiado grande");
            return;
        }
        const rd = new FileReader();
        rd.onload = async () => { const b64 = String(rd.result || "").split(",")[1] || ""; try {
            const r = await api("/api/sessions", "POST", { action: "import", b64 });
            this.props.app.applySession(r.data, f.name.replace(/\.ocgsess$/, ""));
            this.props.onClose();
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir");
        } };
        rd.readAsDataURL(f);
    }
    async save(external) {
        const s = this.state;
        const app = this.props.app;
        this.setState({ busy: true });
        try {
            const body = { action: external ? "saveas" : "save", name: s.name, data: app.sessionSnapshot() };
            const r = external ? await exportFlow("/api/sessions", body) : await api("/api/sessions", "POST", body);
            this.setState({ busy: false });
            if (r.cancelled)
                return;
            app.setState({ sessName: s.name, lastStatus: "Sesión guardada (cifrada) en " + r.saved });
            void app.refreshFiles();
            this.toast("ok", "Sesión guardada en " + r.saved);
            void this.load();
        }
        catch (e) {
            this.setState({ busy: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo guardar");
        }
    }
    async remove(path) { try {
        await api("/api/sessions", "POST", { action: "delete", path });
        void this.load();
        void this.props.app.refreshFiles();
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    render() {
        const s = this.state;
        const app = this.props.app;
        const st = app.state;
        const body = [
            segmented([["open", "Abrir"], ["save", "Guardar"]], s.tab, v => this.setState({ tab: v })),
            s.tab === "save" ? h("section", { className: "vs-step", key: "sv" }, h("div", { className: "eoc-row" }, h("label", null, "Nombre"), h("input", { className: "pi-name", value: s.name, maxLength: 60, onChange: (e) => this.setState({ name: e.target.value }), onKeyDown: (e) => { if (e.key === "Enter")
                    void this.save(false); } })), h("div", { className: "ss-sum" }, h("div", null, h("strong", null, st.logs.length), h("span", null, "líneas de consola")), h("div", null, h("strong", null, st.history.length), h("span", null, "comandos")), h("div", null, h("strong", null, st.editorPath ? "Sí" : "No"), h("span", null, "archivo abierto")), h("div", null, h("strong", null, Object.keys(st.expanded || {}).length), h("span", null, "carpetas abiertas"))), h("p", { className: "pi-hint" }, ic("shield", "small-icon"), "La sesión se cifra con tu code de acceso: solo tú podrás abrirla."), h("div", { className: "ss-btns" }, h("button", { className: "vs-btn primary", disabled: s.busy, onClick: () => void this.save(false) }, ic("save", "small-icon"), "Guardar en el espacio de trabajo"), h("button", { className: "vs-btn", disabled: s.busy, onClick: () => void this.save(true) }, ic("folder", "small-icon"), "Guardar como…")))
                : h("section", { className: "vs-step", key: "op" }, s.list === null ? h("div", { className: "vs-noresult" }, "Cargando…") : !s.list.length ? h("div", { className: "hi-empty" }, h("span", { className: "hi-empty-icon" }, ic("clock")), h("strong", null, "No hay sesiones guardadas"), h("p", null, "Guarda la sesión actual o importa un archivo .ocgsess."))
                    : h("div", { className: "ss-list" }, s.list.map((x) => h("div", { key: x.path, className: "ss-row" }, h("span", { className: "ss-icon" }, ic("clock", "small-icon")), h("div", { style: { minWidth: 0, flex: 1 } }, h("strong", { className: "truncate" }, x.name), h("small", null, `${relTime(x.updated)} · ${fmtSize(x.size)}`)), h("button", { className: "vs-btn primary", onClick: () => void this.open(x.path, x.name) }, "Abrir"), h("button", { className: "vs-copy", "aria-label": "Borrar sesión", title: "Borrar", onClick: () => void this.remove(x.path) }, ic("x", "small-icon"))))), h("input", { type: "file", accept: ".ocgsess", style: { display: "none" }, ref: (el) => this.fileInput = el, onChange: (e) => { var _a; const f = (_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0]; e.target.value = ""; this.importFile(f); } }), h("button", { className: "vs-btn", style: { marginTop: "10px" }, onClick: () => { var _a; return (_a = this.fileInput) === null || _a === void 0 ? void 0 : _a.click(); } }, ic("folder", "small-icon"), "Importar archivo .ocgsess…"))
        ];
        return this.shell({ cls: "tool-narrow", icon: "clock", tag: "SESIÓN", title: "Sesiones", id: "ss-title", desc: "Guarda tu consola, el archivo abierto y el estado del explorador para retomarlos después.", body });
    }
}
