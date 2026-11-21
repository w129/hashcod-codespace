"use strict";
// Etiquetas de envío firmadas y escáner de códigos.
// Editor en dos columnas (formulario + vista previa en vivo a tamaño 4 × 6 in) y escáner con imagen,
// pegar del portapapeles y cámara. Patrones de referencia: Beautiful UI (formularios por secciones,
// estados vacíos) y Watermelon UI (dropzone, tarjetas de resultado); adaptados a los tokens .vs-*.
const LB_TYPES = [
    ["pwd_numeric", "Numérico", 24], ["random_b32c", "Crockford Base32", 20], ["snowflake", "Snowflake ID", 0], ["ulid", "ULID", 0],
    ["random_hex", "Hex aleatorio", 20], ["tracking", "Tracking ID", 0], ["license", "License Key", 0], ["aes128", "AES-128 (Base64)", 0]
];
async function lbGen(id, len) {
    const gen = window.OCG_GEN;
    if (!gen)
        throw new Error("Motor del catálogo no disponible");
    return String(await gen.generate(id, len || 32, {})).trim();
}
const LB_EMPTY = { number: "", toName: "", toPhone: "", toAddress: "", qrCaption: "Digital Asset", route: "", city: "", note: "", category: "", pcs: "", qty: "", gw: "", st: "", call: "", dni: "", fileSize: "", assetId: "", assetFingerprint: "" };
// ── evaluación del code del activo ──
// Organismo del estándar a partir del campo «std» del catálogo.
function lbStdOrg(std, cat) {
    const t = std.trim();
    const rules = [[/NIST|FIPS|SP 800/i, "NIST"], [/\bRFC\b|IETF|IRTF|CFRG/i, "IETF"], [/ISO|IEC/i, "ISO/IEC"], [/GOST/i, "GOST"], [/GB\/T/i, "GB/T"],
        [/KS X|KISA/i, "KISA"], [/IEEE/i, "IEEE"], [/ANSI/i, "ANSI"], [/PKCS/i, "PKCS"], [/SEC 2/i, "SECG"], [/\bNSA\b/i, "NSA"], [/ECMA/i, "ECMA"], [/ITU/i, "ITU-T"],
        [/CAESAR/i, "CAESAR"], [/eSTREAM/i, "eSTREAM"], [/\bPHC\b/i, "PHC"], [/Finalist/i, t.replace(/\s*Finalist/i, "")]];
    for (const [re, org] of rules)
        if (re.test(t))
            return org;
    if (/^(advanced_|neo_|apex_|mobile_|hashcod_|hc|card_|token_cards)/.test(cat) || !t)
        return "Hashcod";
    return t.length > 12 ? t.slice(0, 12) : t;
}
// Bits del code: entropía declarada en el catálogo o estimada del valor generado.
function lbBits(entropy, value) {
    const e = entropy || "";
    let m = /(\d+)\s*\+\s*(\d+)/.exec(e);
    if (m)
        return Number(m[1]) + Number(m[2]);
    m = /~?(\d+(?:\.\d+)?)\s*b(?:its)?\/word/i.exec(e);
    if (m)
        return Math.round(Number(m[1]) * Math.max(1, value.split(/[\s-]+/).filter(Boolean).length));
    m = /~?(\d+(?:\.\d+)?)\s*b(?:its)?\/ch/i.exec(e);
    if (m)
        return Math.round(Number(m[1]) * value.replace(/\s/g, "").length);
    m = /~?(\d+)\s*(?:-bit|bits?)/i.exec(e);
    if (m)
        return Number(m[1]);
    const v = value.replace(/\s/g, "");
    let alpha = 0;
    if (/[a-z]/.test(v))
        alpha += 26;
    if (/[A-Z]/.test(v))
        alpha += 26;
    if (/[0-9]/.test(v))
        alpha += 10;
    if (/[^a-zA-Z0-9]/.test(v))
        alpha += 32;
    if (/^[0-9a-f]+$/i.test(v))
        alpha = 16;
    return Math.round(v.length * Math.log2(Math.max(2, alpha)));
}
// Sigla del code: acrónimo inicial (AES, SHA3, MD5, RSA), iniciales de un nombre compuesto (DDST)
// o 3 letras + nivel corto (Dilithium-5 → DIL5).
function lbSigla(label) {
    const clean = label.replace(/\b(Key|Seed|Secret|Token|Code|Hash|Digest|Pair|Stub|Ticket|Material)\b/gi, " ").replace(/\s+/g, " ").trim() || label;
    const words = clean.split(" ").filter(Boolean);
    const w = words[0] || "";
    if (/^Ed(25519|448)$/i.test(w))
        return "EDDSA";
    const segs = /^[A-Z]{2,}(?:-[A-Z]{2,})+/.exec(w);
    if (segs)
        return segs[0].split("-").slice(0, 2).join("").slice(0, 6);
    let m = /^[A-Z]{2,}[0-9]?(?![a-z])/.exec(w);
    if (m)
        return m[0].slice(0, 6);
    const named = words.filter(x => /^[A-Z]/.test(x));
    if (named.length >= 3)
        return named.map(x => x[0]).join("").slice(0, 4).toUpperCase();
    const letters = (/^[A-Za-z]+/.exec(w) || [""])[0];
    const num = (/\d+/.exec(clean) || [""])[0];
    return (letters.slice(0, 3).toUpperCase() + (num && num.length <= 2 ? num : "")) || "HSC";
}
function lbStrength(bits, posture = "") { return posture === "legacy" ? "Weak" : bits >= 256 ? "Maximum" : bits >= 192 ? "Very High" : bits >= 128 ? "High" : bits >= 112 ? "Medium" : bits >= 64 ? "Low" : "Weak"; }
// Grado de complejidad (GC 1–10): bits + post-cuántico + variedad de caracteres del valor.
function lbGC(bits, pq, value) {
    const base = bits >= 384 ? 8 : bits >= 256 ? 7 : bits >= 192 ? 6 : bits >= 128 ? 5 : bits >= 112 ? 4 : bits >= 80 ? 3 : bits >= 64 ? 2 : 1;
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9\s]/].filter(r => r.test(value)).length;
    return Math.min(10, base + (pq ? 1 : 0) + (classes >= 3 || value.length >= 64 ? 1 : 0));
}
// Puntuación de completitud (x/10) con su desglose.
function lbScore(a, f, measured, hasCode) {
    const checks = [
        ["Code asignado al archivo", 2, hasCode], ["Estándar reconocido", 2, a.org !== "Hashcod" && !!a.org], ["128 bits o más", 2, a.bits >= 128],
        ["Tamaño medido de un archivo real", 1, measured], ["DNI", 1, !!(f.dni || "").trim()], ["Moderno o post-cuántico", 1, a.posture === "modern" || a.posture === "future"], ["Sin algoritmo heredado", 1, a.posture !== "legacy"]
    ];
    return [checks.reduce((n, c) => n + (c[2] ? c[1] : 0), 0), checks];
}
async function lbSha(text) {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
function lbSize(n) { const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; let v = n; while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
} return (i ? v.toFixed(v < 10 ? 2 : 1) : String(v)) + " " + u[i]; }
// Rasteriza el SVG de la etiqueta (4 × 6 in) a PNG con fondo blanco.
async function lbRasterize(svg, dpi) {
    const W = Math.round(4 * dpi), H = Math.round(6 * dpi);
    const src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg)));
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("no se pudo dibujar la etiqueta")); i.src = src; });
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, W, H);
    return c.toDataURL("image/png");
}
// Dibuja cualquier SVG a PNG (lado mayor = maxSide px) usando su viewBox o su tamaño.
async function lbRasterizeAny(svg, maxSide) {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== "svg")
        throw new Error("SVG no válido");
    const vb = (root.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
    let w = vb.length === 4 && vb[2] > 0 ? vb[2] : parseFloat(root.getAttribute("width") || "0"), hh = vb.length === 4 && vb[3] > 0 ? vb[3] : parseFloat(root.getAttribute("height") || "0");
    if (!(w > 0 && hh > 0)) {
        w = 1000;
        hh = 1500;
    }
    const k = maxSide / Math.max(w, hh);
    const W = Math.round(w * k), H = Math.round(hh * k);
    root.setAttribute("width", String(W));
    root.setAttribute("height", String(H));
    const src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(new XMLSerializer().serializeToString(root))));
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("No se pudo dibujar el SVG")); i.src = src; });
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, W, H);
    g.drawImage(img, 0, 0, W, H);
    return c.toDataURL("image/png");
}
function lbLegibility(mm) {
    if (!mm)
        return ["", ""];
    if (mm >= 0.25)
        return ["ok", "buena lectura"];
    if (mm >= 0.19)
        return ["warn", "ajustado: imprime a 300 ppp"];
    return ["bad", "ilegible"];
}
class LabelStudio extends ToolDialog {
    constructor(props) {
        var _a, _b;
        super(props);
        this.timer = 0;
        this.seq = 0;
        this.sizeIn = null;
        const pre = (_b = (_a = props.arg) === null || _a === void 0 ? void 0 : _a.signed) === null || _b === void 0 ? void 0 : _b.label;
        this.state = { ...this.state, f: pre ? { ...LB_EMPTY, ...pre } : { ...LB_EMPTY }, ref: (pre === null || pre === void 0 ? void 0 : pre.ref) || "", tType: (pre === null || pre === void 0 ? void 0 : pre.trackingType) || "pwd_numeric", kType: (pre === null || pre === void 0 ? void 0 : pre.keyType) || "random_b32c",
            tracking: (pre === null || pre === void 0 ? void 0 : pre.tracking) || "", privateKey: (pre === null || pre === void 0 ? void 0 : pre.privateKey) || "", assetQ: "", asset: null, assetCode: "", measured: false, svg: "", info: null, err: "", previewing: false, saved: null, recent: null, tab: "form", showKey: true };
    }
    componentDidMount() {
        var _a, _b;
        super.componentDidMount();
        const s = this.state;
        const items = ((_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.hcIndex) === null || _b === void 0 ? void 0 : _b.call(_a)) || [];
        const want = s.f.assetId || "dilithium5";
        const it = items.find(x => x.id === want) || items[0];
        if (it)
            void this.pickAsset(it, !s.f.assetId || !s.f.assetFingerprint);
        if (!s.tracking || !s.privateKey)
            void this.regen(!s.tracking, !s.privateKey);
        else
            this.preview();
        void this.loadRecent();
    }
    componentWillUnmount() { super.componentWillUnmount(); clearTimeout(this.timer); }
    async loadRecent() { try {
        const r = await api("/api/label", "POST", { action: "list" });
        this.setState({ recent: r.items || [] });
    }
    catch {
        this.setState({ recent: [] });
    } }
    typeLen(id) { return (LB_TYPES.find(t => t[0] === id) || [id, "", 0])[2]; }
    async regen(track, key) {
        try {
            const patch = {};
            if (track)
                patch.tracking = await lbGen(this.state.tType, this.typeLen(this.state.tType));
            if (key)
                patch.privateKey = await lbGen(this.state.kType, this.typeLen(this.state.kType));
            this.setState(patch, () => this.preview(true));
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    // asigna un code del catálogo al archivo y rellena estándar, tipo y la tablilla
    async pickAsset(it, regenerate = true) {
        try {
            let value = this.state.assetCode;
            if (regenerate || !value)
                value = String(await window.OCG_GEN.generate(it.id, 32, {}));
            const cat = typeof tiCategory === "function" ? tiCategory(it) : it.cat;
            const posture = typeof tiPosture === "function" ? tiPosture(it, cat) : "modern";
            const org = lbStdOrg(it.std, it.cat);
            const bits = lbBits(it.entropy, value);
            const fp = regenerate || !this.state.f.assetFingerprint ? await lbSha(value) : this.state.f.assetFingerprint;
            const asset = { id: it.id, name: it.label, variant: it.variant, std: it.std, org, bits, posture, pq: cat === "pq" };
            this.setState({ asset, assetCode: regenerate ? value : this.state.assetCode, assetQ: "" }, () => this.applyAsset(fp));
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo generar el code");
        }
    }
    applyAsset(fp) {
        const s = this.state;
        const a = s.asset;
        if (!a)
            return;
        const [score] = lbScore(a, s.f, s.measured, !!(fp || s.f.assetFingerprint));
        const gc = lbGC(a.bits, a.pq, s.assetCode || "");
        this.setState({ f: { ...s.f, assetId: a.id, assetFingerprint: fp || s.f.assetFingerprint, route: a.org, city: a.name, category: lbStrength(a.bits, a.posture), pcs: `${score}/10`, qty: String(a.bits), gw: `GC ${gc}`, st: lbSigla(a.name) }, saved: null }, () => this.preview());
    }
    setF(k, v) { this.setState((st) => ({ f: { ...st.f, [k]: v }, saved: null }), () => { if (k === "dni" || k === "fileSize")
        this.applyAsset();
    else
        this.preview(); }); }
    labelBody() {
        const s = this.state;
        return { ...s.f, ref: s.ref, tracking: s.tracking, trackingType: s.tType, privateKey: s.privateKey, keyType: s.kType, number: "HSC", toName: "", toPhone: "", toAddress: "" };
    }
    preview(now = false) {
        clearTimeout(this.timer);
        this.timer = window.setTimeout(async () => {
            const s = this.state;
            if (!s.tracking || !s.privateKey)
                return;
            const my = ++this.seq;
            this.setState({ previewing: true });
            try {
                const r = await api("/api/label", "POST", { action: "preview", label: this.labelBody() });
                if (my !== this.seq)
                    return;
                this.setState({ svg: r.svg, info: r.info, ref: r.label.ref, date: r.label.date, err: "", previewing: false, fp: r.keyFingerprint });
            }
            catch (e) {
                if (my === this.seq)
                    this.setState({ err: (e === null || e === void 0 ? void 0 : e.message) || "Error", previewing: false });
            }
        }, now ? 0 : 320);
    }
    needNumber() { return true; }
    async save() {
        var _a, _b;
        if (!this.needNumber())
            return;
        this.setState({ busy: true });
        try {
            const r = await api("/api/label", "POST", { action: "save", label: this.labelBody(), assetCode: this.state.assetCode });
            let shown = r.saved.path, pngOk = false;
            try {
                const png = await lbRasterize(r.svg, 300);
                const pr = await api("/api/label", "POST", { action: "png", ref: r.label.ref, image: png });
                shown = pr.path;
                pngOk = true;
            }
            catch (e) {
                this.toast("err", "No se pudo crear el PNG: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
            }
            this.setState({ busy: false, saved: r.saved, ref: r.label.ref });
            try {
                await revealSavedFile(shown, r.saved.external);
                this.toast("ok", `Etiqueta guardada: ${pngOk ? "PNG, " : ""}PDF, SVG y .ocglabel firmados · carpeta abierta`);
            }
            catch (e) {
                this.toast("err", "Guardada, pero no se pudo abrir la carpeta: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
            }
            void this.loadRecent();
            (_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.refreshFiles) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
        catch (e) {
            this.setState({ busy: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async exportAs(fmt) {
        if (!this.needNumber())
            return;
        try {
            const r = await exportFlow("/api/label", { action: "export", format: fmt, label: this.labelBody() });
            if (!r.cancelled) {
                this.toast("ok", "Guardado en " + r.saved);
                void this.loadRecent();
            }
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    print() {
        if (!this.needNumber() || !this.state.svg)
            return;
        const box = document.createElement("div");
        box.className = "lb-print";
        box.innerHTML = this.state.svg;
        document.body.appendChild(box);
        document.body.classList.add("lb-printing");
        const done = () => { document.body.classList.remove("lb-printing"); box.remove(); window.removeEventListener("afterprint", done); };
        window.addEventListener("afterprint", done);
        setTimeout(() => { window.print(); setTimeout(done, 1500); }, 60);
    }
    // ── Asignar a una cuenta (solo en el panel de administración, modo web): la etiqueta llega al buzón de ESA cuenta ──
    async openAssign() {
        if (!this.state.svg)
            return;
        this.setState({ assign: { q: "", list: null, err: "", picked: null, sending: false } });
        try {
            const r = await fetch("/api/admin/accounts", { credentials: "same-origin", cache: "no-store" });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok)
                throw new Error(d.error || `No se pudieron leer las cuentas (HTTP ${r.status}).`);
            this.setState((st) => st.assign ? { assign: { ...st.assign, list: (d.accounts || []).filter((a) => !a.banned) } } : null);
        }
        catch (e) {
            this.setState((st) => st.assign ? { assign: { ...st.assign, list: [], err: (e === null || e === void 0 ? void 0 : e.message) || "Error" } } : null);
        }
    }
    async sendAssign() {
        const s = this.state;
        const a = s.assign;
        if (!(a === null || a === void 0 ? void 0 : a.picked) || !s.svg || a.sending)
            return;
        this.setState({ assign: { ...a, sending: true, err: "" } });
        try {
            const label = { ref: s.ref, svg: s.svg, title: s.f.city ? `${s.f.city} · ${s.f.route || ""}`.replace(/ · $/, "") : "Etiqueta " + s.ref, note: s.f.note || "", big4: (s.privateKey || "").slice(0, 4) };
            const r = await fetch("/api/admin/label-inbox-send", { method: "POST", credentials: "same-origin", cache: "no-store",
                headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" }, body: JSON.stringify({ id: a.picked.id, email: a.picked.email, label }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok)
                throw new Error(d.error || `No se pudo enviar (HTTP ${r.status}).`);
            this.setState({ assign: null });
            this.toast("ok", `Etiqueta ${d.ref} enviada al buzón de ${a.picked.email}. Solo esa cuenta la verá.`);
        }
        catch (e) {
            this.setState((st) => st.assign ? { assign: { ...st.assign, sending: false, err: (e === null || e === void 0 ? void 0 : e.message) || "Error" } } : null);
        }
    }
    assignPanel() {
        const a = this.state.assign;
        if (!a)
            return null;
        const q = a.q.trim().toLowerCase();
        const list = (a.list || []).filter((x) => !q || String(x.email).toLowerCase().includes(q) || String(x.id).includes(q)).slice(0, 200);
        const close = () => { if (!a.sending)
            this.setState({ assign: null }); };
        return h("div", { className: "lb-assign-layer", onMouseDown: (e) => { if (e.target === e.currentTarget)
                close(); } }, h("div", { className: "lb-assign", role: "dialog", "aria-modal": "true", "aria-labelledby": "lb-assign-t", onKeyDown: (e) => { if (e.key === "Escape") {
                e.stopPropagation();
                close();
            } } }, h("div", { className: "lb-assign-head" }, h("div", null, h("strong", { id: "lb-assign-t" }, "Asignar etiqueta a una cuenta"), h("small", null, `${this.state.ref} · llegará solo al buzón de la cuenta que elijas`)), h("button", { className: "icon-btn", title: "Cerrar", "aria-label": "Cerrar", onClick: close }, ic("x", "small-icon"))), h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: true, value: a.q, placeholder: "Buscar por correo o id de cuenta", "aria-label": "Buscar cuenta", onChange: (e) => this.setState({ assign: { ...a, q: e.target.value } }) })), h("div", { className: "lb-assign-list", role: "listbox", "aria-label": "Cuentas" }, a.list === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Cargando cuentas…")
            : !list.length ? h("div", { className: "vs-noresult" }, ic("user"), h("strong", null, a.list.length ? "Sin resultados" : "No hay cuentas"), a.err ? null : h("span", null, a.list.length ? "Prueba con otra parte del correo." : "Cuando alguien cree una cuenta aparecerá aquí."))
                : list.map((x) => {
                    var _a, _b, _c;
                    return h("button", { key: x.id, role: "option", "aria-selected": ((_a = a.picked) === null || _a === void 0 ? void 0 : _a.id) === x.id, className: "lb-assign-row" + (((_b = a.picked) === null || _b === void 0 ? void 0 : _b.id) === x.id ? " on" : ""), onClick: () => this.setState({ assign: { ...a, picked: x, err: "" } }) }, h("span", { className: "lb-assign-av", "aria-hidden": "true" }, String(x.email || "?").slice(0, 1).toUpperCase()), h("span", { className: "lb-assign-t" }, h("strong", { className: "truncate" }, x.email || "(sin correo)"), h("small", { className: "truncate" }, `${x.provider} · ${x.pro ? "Pro" : "Gratis"} · ${x.id.slice(0, 8)}…`)), ((_c = a.picked) === null || _c === void 0 ? void 0 : _c.id) === x.id ? ic("check", "small-icon") : null);
                })), a.err ? h("div", { className: "lb-err", role: "alert" }, ic("info", "small-icon"), a.err) : null, h("div", { className: "lb-assign-foot" }, h("span", { className: "truncate" }, a.picked ? ["Para: ", h("strong", { key: "e" }, a.picked.email)] : "Elige una cuenta"), h("button", { className: "vs-btn", onClick: close, disabled: a.sending }, "Cancelar"), h("button", { className: "vs-btn vs-primary", disabled: !a.picked || a.sending, onClick: () => void this.sendAssign() }, a.sending ? h("span", { className: "vs-spin dark" }) : ic("send", "small-icon"), "Enviar al buzón"))));
    }
    async open(ref) {
        try {
            const r = await api("/api/label", "POST", { action: "load", ref });
            const l = r.signed.label;
            this.setState({ f: { ...LB_EMPTY, ...l }, ref: l.ref, tType: l.trackingType || this.state.tType, kType: l.keyType || this.state.kType, tracking: l.tracking, privateKey: l.privateKey, tab: "form", saved: null }, () => this.preview(true));
            this.toast("ok", "Etiqueta " + l.ref + " abierta" + (r.valid ? " · firma válida" : " · firma NO válida"));
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    input(k, label, ph, max, extra = {}) {
        const s = this.state;
        return h("label", { className: "lb-field" + (extra.wide ? " wide" : ""), key: k }, h("span", null, label), extra.area ? h("textarea", { value: s.f[k], maxLength: max, rows: 3, placeholder: ph, onChange: (e) => this.setF(k, e.target.value) })
            : h("input", { value: s.f[k], maxLength: max, placeholder: ph, className: extra.mono ? "mono" : "", onChange: (e) => this.setF(k, e.target.value) }));
    }
    codeRow(kind) {
        const s = this.state;
        const isT = kind === "t";
        const type = isT ? s.tType : s.kType;
        const val = isT ? s.tracking : s.privateKey;
        const mm = s.info ? (isT ? s.info.trackModMM : s.info.keyModMM) : 0;
        const [lv, lt] = lbLegibility(mm);
        return h("div", { className: "lb-code" }, h("div", { className: "lb-code-head" }, h("strong", null, isT ? "Código de seguimiento" : "Private key"), h("small", null, isT ? "barras de arriba" : "debajo del numeraje y barras de abajo")), h("div", { className: "lb-code-row" }, h("select", { className: "lb-select", value: type, "aria-label": "Tipo de código", onChange: (e) => this.setState(isT ? { tType: e.target.value } : { kType: e.target.value }, () => void this.regen(isT, !isT)) }, LB_TYPES.map(t => h("option", { key: t[0], value: t[0] }, t[1]))), h("button", { className: "vs-btn", onClick: () => void this.regen(isT, !isT), title: "Generar otro" }, ic("refresh", "small-icon"), "Generar")), h("div", { className: "lb-code-val" }, h("code", null, val || "…"), h("button", { className: "icon-btn", title: "Copiar", "aria-label": "Copiar", onClick: () => void this.copy(val) }, ic("copy", "small-icon"))), mm ? h("div", { className: "lb-meter " + lv }, h("span", null), `${isT ? s.info.trackModules : s.info.keyModules} módulos · ${mm.toFixed(2)} mm por módulo · ${lt}`) : null);
    }
    assetSection() {
        var _a, _b;
        const s = this.state;
        const a = s.asset;
        const items = ((_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.hcIndex) === null || _b === void 0 ? void 0 : _b.call(_a)) || [];
        const q = s.assetQ.trim().toLowerCase();
        const list = q ? items.filter(x => x.hay.includes(q)).slice(0, 40) : [];
        const [score, checks] = a ? lbScore(a, s.f, s.measured, !!s.f.assetFingerprint) : [0, []];
        return h("section", { className: "vs-step", key: "a" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Code del archivo", h("small", null, `${items.length.toLocaleString("es")} en el catálogo`)), h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.assetQ, placeholder: "Buscar code: Dilithium, Kyber, AES-256, SHA-3…", "aria-label": "Buscar code del catálogo", onChange: (e) => this.setState({ assetQ: e.target.value }) })), q ? h("div", { className: "lb-pick" }, list.length ? list.map(x => h("button", { key: x.id, className: "lb-pick-row" + ((a === null || a === void 0 ? void 0 : a.id) === x.id ? " on" : ""), onClick: () => void this.pickAsset(x) }, h("strong", { className: "truncate" }, x.label), h("small", { className: "truncate" }, `${lbStdOrg(x.std, x.cat)} · ${x.std || "—"} · ${x.entropy || "—"}`))) : h("div", { className: "vs-noresult" }, "Sin resultados")) : null, a ? h("div", { className: "lb-asset" }, h("div", { className: "lb-asset-head" }, h("div", null, h("strong", null, a.name), h("small", null, `${a.variant} · ${a.std || "sin estándar"}`)), h("button", { className: "vs-btn", title: "Generar otro code de este tipo", onClick: () => { const it = items.find(x => x.id === a.id); if (it)
                void this.pickAsset(it); } }, ic("refresh", "small-icon"), "Generar")), h("div", { className: "lb-asset-grid" }, [["Estándar", a.org], ["Tipo", a.name], ["Strength", lbStrength(a.bits, a.posture)], ["Score", `${score}/10`], ["Bits", String(a.bits)], ["GC", s.f.gw || "—"]].map(([k, v]) => h("div", { key: k }, h("span", null, k), h("strong", { className: "truncate" }, v)))), h("div", { className: "lb-code-val" }, h("code", null, s.assetCode.length > 160 ? s.assetCode.slice(0, 160) + "…" : s.assetCode), h("button", { className: "icon-btn", title: "Copiar code", "aria-label": "Copiar code", onClick: () => void this.copy(s.assetCode) }, ic("copy", "small-icon"))), h("ul", { className: "lb-checks" }, checks.map(([t, w, ok]) => h("li", { key: t, className: ok ? "ok" : "" }, (ok ? "✓ " : "· ") + t, h("span", null, ok ? `+${w}` : `0/${w}`)))), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "En la etiqueta: el estándar va donde decía «LVE-14», el tipo donde decía «La Vega» y la tablilla muestra Strength, Score, Bits y GC. El code completo se guarda cifrado en el Historial; en la etiqueta solo va su huella SHA-256 (" + (s.f.assetFingerprint || "…") + ").")) : h("div", { className: "vs-noresult" }, "Cargando catálogo…"));
    }
    render() {
        const s = this.state;
        const inf = s.info;
        const form = [
            h("section", { className: "vs-step", key: "c" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "1"), "Códigos criptográficos", h("small", null, "se generan con el catálogo")), this.codeRow("t"), this.codeRow("k"), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "La private key queda impresa en la etiqueta (texto y barras) y sus 4 primeros caracteres van en grande: trátala como un identificador visible, no como un secreto.")),
            h("section", { className: "vs-step", key: "n" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Encabezado"), h("div", { className: "lb-fixed" }, h("strong", null, "HSC"), h("span", null, "Texto fijo de la etiqueta: siempre se imprime «HSC» encima de la private key."))),
            h("section", { className: "vs-step", key: "d" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Activo: DNI y tamaño"), h("div", { className: "lb-grid" }, this.input("dni", "DNI", "000-0000000-0", 24), h("label", { className: "lb-field", key: "fs" }, h("span", null, "File size"), h("div", { className: "lb-inrow" }, h("input", { value: s.f.fileSize, maxLength: 24, placeholder: "Ej. 2.4 MB", onChange: (e) => { this.setState({ measured: false }); this.setF("fileSize", e.target.value); } }), h("button", { className: "icon-btn", type: "button", title: "Medir un archivo", "aria-label": "Medir un archivo", onClick: (e) => { var _a; e.preventDefault(); (_a = this.sizeIn) === null || _a === void 0 ? void 0 : _a.click(); } }, ic("file", "small-icon")), h("input", { type: "file", hidden: true, ref: (el) => this.sizeIn = el, onChange: (e) => { var _a; const f = (_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0]; if (f) {
                    this.setState({ measured: true });
                    this.setF("fileSize", lbSize(f.size));
                    this.toast("ok", `${f.name}: ${lbSize(f.size)} (${f.size.toLocaleString("es")} bytes)`);
                } e.target.value = ""; } }))), this.input("call", "Call (pie)", "Teléfono de contacto", 24, { wide: true }))),
            this.assetSection(),
            h("section", { className: "vs-step", key: "e" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "5"), "Otros datos"), h("div", { className: "lb-grid" }, this.input("note", "Nota", "Frágil, entregar en recepción…", 60, { wide: true }), this.input("st", "Sigla del code (casilla)", "DIL5", 8), this.input("qrCaption", "Texto bajo el QR", "Digital Asset", 24))),
        ];
        const recent = h("div", { className: "lb-recent" }, s.recent === null ? h("div", { className: "vs-noresult" }, "Cargando…") : !s.recent.length ? h("div", { className: "vs-noresult" }, ic("tag"), h("strong", null, "Aún no hay etiquetas"), h("span", null, "Las etiquetas guardadas o exportadas aparecen aquí, cifradas con tu code de acceso.")) :
            s.recent.map((r) => h("button", { key: r.ref, className: "lb-rec" + (r.ref === s.ref ? " on" : ""), onClick: () => void this.open(r.ref) }, h("span", { className: "lb-rec-big" }, r.big4), h("span", { className: "lb-rec-t" }, h("strong", { className: "truncate" }, r.number || "—"), h("small", { className: "truncate" }, [r.city, r.toName].filter(Boolean).join(" · ") || "—")), h("span", { className: "lb-rec-m" }, h("code", null, r.ref), h("small", null, relTime(r.created))))));
        const side = h("div", { className: "lb-side" }, segmented([["form", "Datos"], ["recent", "Recientes"]], s.tab, v => this.setState({ tab: v })), s.tab === "form" ? form : recent);
        const stage = h("div", { className: "lb-stage" }, h("div", { className: "lb-stage-head" }, h("span", null, ic("tag", "small-icon"), s.ref || "Referencia nueva"), h("span", null, s.date || ""), s.previewing ? h("span", { className: "vs-spin" }) : null), s.err ? h("div", { className: "lb-err" }, ic("info", "small-icon"), s.err) : null, s.svg ? h("div", { className: "lb-paper", role: "img", "aria-label": "Vista previa de la etiqueta " + s.ref, dangerouslySetInnerHTML: { __html: s.svg } }) : h("div", { className: "lb-paper empty" }, h("span", { className: "vs-spin" })), inf ? h("div", { className: "lb-chips" }, h("span", { className: "lb-chip" }, `QR v${inf.qrVersion} · ${inf.qrModMM.toFixed(2)} mm/módulo · ${inf.qrChars} car.`), h("span", { className: "lb-chip" }, "Ed25519 · " + (s.fp || "").slice(0, 12)), h("span", { className: "lb-chip" }, "4 × 6 in")) : null, h("p", { className: "pi-hint" }, ic("shield", "small-icon"), "El QR contiene el archivo de la etiqueta (.ocglabel) firmado: al escanearlo con el Escáner se verifica y se sube a la app."));
        const foot = [h("div", { className: "cl-export", key: "x" }, h("span", null, "Exportar"), h("button", { className: "eoc-op", onClick: () => void this.exportAs("pdf") }, "PDF 4×6"), h("button", { className: "eoc-op", onClick: () => void this.exportAs("svg") }, "SVG"), h("button", { className: "eoc-op", onClick: () => void this.exportAs("ocglabel") }, ".ocglabel"), h("button", { className: "eoc-op", onClick: () => this.print() }, ic("printer", "small-icon"), "Imprimir")),
            OCG_WEB ? h("button", { key: "as", className: "vs-btn", disabled: !s.svg || s.previewing, title: "Enviar esta etiqueta al buzón de una cuenta de la plataforma", onClick: () => void this.openAssign() }, ic("user", "small-icon"), "Asignar a cuenta") : null,
            h("button", { key: "s", className: "vs-btn vs-primary", disabled: s.busy || !s.svg, onClick: () => void this.save() }, s.busy ? h("span", { className: "vs-spin dark" }) : ic("folder", "small-icon"), "Guardar y abrir carpeta")];
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · Code 128 + QR alfanumérico + PDF"), h("span", { className: "eoc-engine on" }, "Ed25519 · archivo firmado"), h("span", { className: "eoc-engine on" }, "TypeScript · catálogo de códigos"));
        return this.shell({ cls: "eoc-dialog lb-dialog", icon: "tag", tag: "LBL", title: "Etiqueta de envío", id: "lb-title", desc: "Etiqueta 4 × 6 in con tus códigos criptográficos en barras, el numeraje, la private key y un QR con el archivo firmado de la etiqueta.", engines, body: h("div", { className: "lb-wrap" }, side, stage, this.assignPanel()), foot });
    }
}
// ── Escáner ──
class ScannerStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.fileIn = null;
        this.state = { ...this.state, java: true, img: "", imgName: "", kind: "", res: null, working: false, imported: {}, drag: false };
    }
    readAs(f, how) {
        return new Promise((ok, bad) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = () => bad(new Error("No se pudo leer el archivo")); if (how === "text")
            fr.readAsText(f);
        else
            fr.readAsDataURL(f); });
    }
    // Solo SVG y PDF: el SVG se dibuja a 300 ppp en el navegador; el PDF lo rasteriza el servidor a 300 ppp.
    async readFile(f) {
        const name = f.name.toLowerCase();
        const isSvg = f.type === "image/svg+xml" || name.endsWith(".svg"), isPdf = f.type === "application/pdf" || name.endsWith(".pdf");
        if (!isSvg && !isPdf) {
            this.toast("err", "Solo se escanean etiquetas en SVG o PDF");
            return;
        }
        if (f.size > 8 << 20) {
            this.toast("err", "Archivo demasiado grande (máx. 8 MB)");
            return;
        }
        this.setState({ working: true, res: null, imgName: f.name, kind: isSvg ? "SVG" : "PDF", img: "" });
        try {
            if (isSvg) {
                const svg = await this.readAs(f, "text");
                if (!/<svg[\s>]/i.test(svg))
                    throw new Error("El archivo no contiene un SVG válido");
                const png = await lbRasterizeAny(svg, 2400);
                this.setState({ img: "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg))) });
                const r = await api("/api/label", "POST", { action: "scan", image: png, java: this.state.java });
                this.setState({ res: r, working: false });
            }
            else {
                const pdf = await this.readAs(f, "url");
                const r = await api("/api/label", "POST", { action: "scanpdf", image: pdf, java: this.state.java });
                this.setState({ res: r, img: r.preview || "", working: false });
            }
        }
        catch (e) {
            this.setState({ working: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async importLabel(text) {
        var _a, _b;
        try {
            const r = await api("/api/label", "POST", { action: "import", qrText: text });
            this.setState({ imported: { ...this.state.imported, [text]: r } });
            this.toast("ok", "Etiqueta subida a la app · " + r.signed.label.ref);
            (_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.refreshFiles) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    card(f, i) {
        const s = this.state;
        const imp = s.imported[f.text];
        const head = h("div", { className: "sc-card-head" }, h("span", { className: "sc-fmt" }, ic(f.format === "QR" ? "grid" : "barcode", "small-icon"), f.format), (f.engines || []).map((e) => h("span", { key: e, className: "sc-eng" }, e === "Go" ? "Go ✓" : "ZXing ✓")));
        if (f.kind === "label") {
            const sg = f.signed;
            const l = sg === null || sg === void 0 ? void 0 : sg.label;
            return h("div", { key: i, className: "sc-card label " + (f.valid ? "ok" : "bad") }, head, f.error ? h("p", { className: "pi-warn" }, ic("info", "small-icon"), f.error) : [
                h("div", { key: "v", className: "sc-verdict" }, f.valid ? "✓ Etiqueta OpencriptG con firma válida" : "✗ Firma NO válida: la etiqueta fue alterada", h("small", null, f.local ? "Emitida por este equipo" : "Emitida por otro equipo · clave " + sg.keyFingerprint)),
                h("div", { key: "g", className: "sc-grid" }, [["Referencia", l.ref], ["Fecha", l.date], ["Numeraje", l.number], ["DNI", l.dni], ["File size", l.fileSize], ["Code del activo", l.city], ["Estándar", l.route], ["Strength", l.category], ["Score", l.pcs], ["Bits", l.qty], ["GC", l.gw], ["Seguimiento", l.tracking], ["Private key", l.privateKey]]
                    .map(([k, v]) => h("div", { key: k, className: "sc-kv" }, h("span", null, k), h(k === "Seguimiento" || k === "Private key" || k === "Referencia" ? "code" : "strong", null, v || "—")))),
                h("div", { key: "b", className: "qr-btns" }, imp ? h("span", { className: "sc-done" }, ic("check", "small-icon"), "Subida · " + imp.path) : h("button", { className: "vs-btn primary", disabled: !f.valid, onClick: () => void this.importLabel(f.text) }, ic("upload", "small-icon"), "Subir etiqueta a la app"), imp || f.known ? h("button", { className: "vs-btn", onClick: () => { this.props.app.setState({ lbl: { signed: sg }, scan: false }); } }, ic("tag", "small-icon"), "Abrir en el editor") : null)
            ]);
        }
        return h("div", { key: i, className: "sc-card" }, head, h("div", { className: "sc-text" }, h("code", null, f.text), h("button", { className: "icon-btn", title: "Copiar", "aria-label": "Copiar", onClick: () => void this.copy(f.text) }, ic("copy", "small-icon"))), f.role ? h("p", { className: "sc-role" }, ic("check", "small-icon"), (f.role === "tracking" ? "Código de seguimiento" : "Private key") + ` de la etiqueta ${f.ref} · numeraje «${f.number}» · ${f.date}`)
            : h("p", { className: "sc-role muted" }, ic("info", "small-icon"), `Código de ${f.text.length} caracteres que no corresponde a ninguna etiqueta de este equipo.`));
    }
    render() {
        var _a;
        const s = this.state;
        const r = s.res;
        const left = h("div", { className: "sc-left" }, h("div", { className: "sc-drop" + (s.img ? " has" : "") + (s.drag ? " over" : ""), tabIndex: 0, role: "button", "aria-label": "Subir etiqueta en SVG o PDF",
            onClick: () => { var _a; return (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click(); }, onKeyDown: (e) => { var _a; if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click();
            } },
            onDragOver: (e) => { e.preventDefault(); if (!s.drag)
                this.setState({ drag: true }); }, onDragLeave: () => this.setState({ drag: false }),
            onDrop: (e) => { var _a; e.preventDefault(); this.setState({ drag: false }); const f = (_a = e.dataTransfer.files) === null || _a === void 0 ? void 0 : _a[0]; if (f)
                void this.readFile(f); } }, h("input", { type: "file", accept: ".svg,.pdf,image/svg+xml,application/pdf", hidden: true, ref: (el) => this.fileIn = el, onChange: (e) => { var _a; const f = (_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0]; if (f)
                void this.readFile(f); e.target.value = ""; } }), s.img ? [h("img", { key: "i", src: s.img, alt: s.imgName }), h("span", { key: "k", className: "sc-kind" }, s.kind + " · " + s.imgName)]
            : [h("span", { key: "i", className: "sc-drop-icon" }, ic("upload")), h("strong", { key: "t" }, "Sube la etiqueta en SVG o PDF"), h("small", { key: "s" }, "Arrástrala aquí o haz clic para elegirla · se lee a 300 ppp"),
                h("span", { key: "f", className: "sc-formats" }, h("b", null, "SVG"), h("b", null, "PDF"))]), h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: s.java, onChange: (e) => this.setState({ java: e.target.checked }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Comprobar también con ZXing (Java)"), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Usa el SVG o el PDF que exporta o guarda la herramienta de etiquetas. Se leen los dos Code 128 y el QR con lectores propios en Go; con Java instalado, ZXing confirma cada lectura."));
        const right = h("div", { className: "sc-right" }, s.working ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Leyendo códigos…") :
            !r ? h("div", { className: "vs-noresult" }, ic("barcode"), h("strong", null, "Sin lecturas todavía"), h("span", null, "Sube el SVG o el PDF de una etiqueta: verás su archivo firmado y a qué etiqueta pertenece cada código.")) :
                [h("div", { key: "h", className: "sc-sum" }, h("strong", null, r.found.length ? `${r.found.length} código(s) leído(s)` : "No se encontró ningún código"), h("small", null, `${r.width}×${r.height} px · ${r.ms} ms${r.java ? (r.java.available ? ` · ZXing ${(_a = r.java.count) !== null && _a !== void 0 ? _a : 0}` : " · Java no detectado") : ""}`)),
                    !r.found.length ? h("p", { key: "n", className: "pi-warn" }, ic("info", "small-icon"), "Comprueba que el archivo sea una etiqueta exportada por OpencriptG (SVG o PDF).") : null,
                    ...r.found.map((f, i) => this.card(f, i))]);
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · lector Code 128 y QR propios"), h("span", { className: "eoc-engine on" }, "Java + ZXing · segunda lectura"), h("span", { className: "eoc-engine on" }, "Ed25519 · verificación de la etiqueta"));
        return this.shell({ cls: "eoc-dialog sc-dialog", icon: "scan", tag: "SCAN", title: "Escáner de códigos", id: "sc-title", desc: "Sube la etiqueta en SVG o PDF: lee sus códigos de barras y el QR, verifica la firma y la sube a la app.", engines, body: h("div", { className: "sc-wrap" }, left, right) });
    }
}
