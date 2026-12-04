"use strict";
// ── PSOT: emisión de constancias desde el laboratorio (solo en el panel de administración, modo web) ──
// Sustituye al formulario de «Sellado y fabricación de constancias» del panel para emitir: los mismos campos y la misma emisión
// (POST /api/constancia/seal de la plataforma, mismo origen y con la sesión del administrador: firma Ed25519, sello de tiempo RFC 3161,
// libro, PDF y asignación a la cuenta), más los CÓDIGOS DEL CERTIFICADO que se eligen aquí:
//   · QR (hasta 600 caracteres) · código de texto (hasta 400, varias líneas) · código de barras Code 128 (ASCII, hasta 48)
// hasta 6, en el orden de la lista. Viajan dentro de la credencial firmada (credentialSubject.codes) y se dibujan en la página 3 del PDF
// (scripts/constancia_render.py); cambiar uno rompe la firma. El valor se escribe o se toma del laboratorio: el Historial (códigos ya
// generados) o el Catálogo (genera uno nuevo con el motor de OpencriptG). Vista previa con los motores de OpencriptG (/api/qr y
// /api/barcode, el mismo Code 128 que Etiquetas). El archivo del activo nunca se sube: su SHA-512 se calcula en el navegador.
// Patrones: lista de bloques reordenables y vista previa en vivo al estilo de los editores de Watermelon UI / Beautiful UI,
// con los tokens .vs-*/.lb-* de OpencriptG.
let PSOT_DEEP = (() => { try {
    return new URLSearchParams(location.search).get("tool") === "psot";
}
catch {
    return false;
} })();
const PSOT_LAB_VERSION = "10.1.0"; // la versión de OpencriptG que firma el bloque «laboratory» del certificado
const PSOT_ORIGIN = { catalogo: "Catálogo OpencriptG", historial: "Historial de OpencriptG", manual: "Escrito a mano" };
const PSOT_KINDS = {
    qr: { name: "Código QR", short: "QR", icon: "scan", max: 600, hint: "Texto o enlace, hasta 600 caracteres" },
    text: { name: "Código de texto", short: "Texto", icon: "code", max: 400, hint: "Hasta 400 caracteres en varias líneas" },
    barcode: { name: "Código de barras", short: "Code 128", icon: "barcode", max: 48, hint: "Code 128: letras, números y signos ASCII, hasta 48" },
};
const PSOT_MAX = 6;
const PSOT_EMPTY = { ownerEmail: "", holderType: "persona_fisica", holderName: "", taxId: "", assetName: "", assetType: "output", version: "1", description: "", visibility: "public", aiUse: "none", license: "", declaration: false };
const PSOT_FIELD = {
    laboratory: "La huella DVC del laboratorio no corresponde al archivo: vuelve a elegirlo.",
    ownerEmail: "Escribe el correo de la cuenta destinataria.", holderName: "Indica el nombre o la razón social.", assetName: "Indica el nombre del activo.", version: "Indica la versión.",
    declaration: "Debes aceptar la declaración de autoría.", asset: "Elige el archivo del activo.", taxId: "Cédula/RNC no válido.", assetType: "Tipo no válido.", aiUse: "Elige el uso de IA.",
};
const PSOT_CODE_ERR = { barcode: "El Code 128 solo admite letras, números y signos ASCII (hasta 48).", qr: "El QR admite hasta 600 caracteres.", text: "El código de texto admite hasta 400 caracteres y 13 líneas.", kind: "Tipo de código no válido.", label_too_long: "La etiqueta admite hasta 60 caracteres.", too_many: "Máximo 6 códigos.", encoding: "Texto no válido." };
async function psotHex(buf) {
    const d = await crypto.subtle.digest("SHA-512", buf);
    return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, "0")).join("");
}
function psotHexBytes(hex) { const u = new Uint8Array(hex.length / 2); for (let i = 0; i < u.length; i++)
    u[i] = parseInt(hex.substr(i * 2, 2), 16); return u; }
// Raíz Merkle del activo, igual que constanciaMerkleRoot() del servidor: hoja = SHA-512(ruta UTF-8 ‖ SHA-512 del archivo), rutas
// ordenadas por bytes, el nodo impar sube sin duplicarse. Sirve para la huella DVC del activo cuando son varios archivos.
async function psotMerkle(files) {
    const enc = new TextEncoder();
    const cmp = (a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++)
        if (a[i] !== b[i])
            return a[i] - b[i]; return a.length - b.length; };
    const sorted = files.map(f => ({ p: enc.encode(f.path), h: psotHexBytes(f.sha512) })).sort((a, b) => cmp(a.p, b.p));
    const cat = (a, b) => { const u = new Uint8Array(a.length + b.length); u.set(a); u.set(b, a.length); return u; };
    let level = [];
    for (const f of sorted)
        level.push(new Uint8Array(await crypto.subtle.digest("SHA-512", cat(f.p, f.h))));
    while (level.length > 1) {
        const next = [];
        for (let i = 0; i < level.length; i += 2)
            next.push(i + 1 < level.length ? new Uint8Array(await crypto.subtle.digest("SHA-512", cat(level[i], level[i + 1]))) : level[i]);
        level = next;
    }
    return Array.from(level[0], b => b.toString(16).padStart(2, "0")).join("");
}
async function psotApi(path, json) {
    const r = await fetch("/api/constancia" + path, { method: json ? "POST" : "GET", credentials: "same-origin", cache: "no-store", headers: json ? { "Content-Type": "application/json" } : {}, body: json ? JSON.stringify(json) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({})) };
}
function psotQrSvg(rows, size) {
    const n = rows.length, q = 4, u = size / (n + 2 * q);
    const rects = [];
    rows.forEach((row, y) => { for (let x = 0; x < n; x++)
        if (row[x] === "1")
            rects.push(h("rect", { key: y * n + x, x: (x + q) * u, y: (y + q) * u, width: u + .02, height: u + .02 })); });
    return h("svg", { className: "ps-qr", viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: "img", "aria-label": "Vista previa del código QR" }, h("rect", { width: size, height: size, fill: "#fff" }), h("g", { fill: "#000" }, rects));
}
function psotBarSvg(widths, w, hgt) {
    const total = widths.reduce((a, b) => a + b, 0) + 20, u = w / total;
    let x = 10 * u;
    const bars = [];
    widths.forEach((m, i) => { if (i % 2 === 0)
        bars.push(h("rect", { key: i, x, y: 0, width: m * u + .01, height: hgt })); x += m * u; });
    return h("svg", { className: "ps-bar", viewBox: `0 0 ${w} ${hgt}`, width: "100%", height: hgt, preserveAspectRatio: "none", role: "img", "aria-label": "Vista previa del código de barras" }, h("rect", { width: w, height: hgt, fill: "#fff" }), h("g", { fill: "#000" }, bars));
}
class PsotStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.seq = 1;
        this.fileIn = null;
        this.timers = {};
        this.alive = true;
        this.state = { ...this.state, tab: "form", info: null, infoErr: "", accounts: [], f: { ...PSOT_EMPTY }, files: [], hashing: false, codes: [], pick: 0, pickTab: "hist", pickQ: "", hist: null,
            fieldErr: {}, err: "", issuing: false, result: null, issued: null, dvc: null, dvcBusy: false, dvcErr: "" };
    }
    componentDidMount() {
        super.componentDidMount();
        psotApi("/status").then(({ status, data }) => { if (!this.alive)
            return; if (data.ok)
            this.setState({ info: data });
        else
            this.setState({ infoErr: status === 403 ? "Tu sesión de administrador terminó: vuelve a entrar al panel." : (data.error || "No se pudo consultar el emisor de constancias.") }); })
            .catch(() => this.alive && this.setState({ infoErr: "No se pudo consultar el emisor de constancias." }));
        fetch("/api/admin/accounts", { credentials: "same-origin", cache: "no-store" }).then(r => r.json()).then(d => { if (this.alive && d.ok)
            this.setState({ accounts: (d.accounts || []).filter((a) => !a.banned && a.email).map((a) => a.email) }); }).catch(() => { });
    }
    componentWillUnmount() { super.componentWillUnmount(); this.alive = false; Object.values(this.timers).forEach(t => clearTimeout(t)); }
    setF(k, v) { this.setState((st) => ({ f: { ...st.f, [k]: v }, fieldErr: { ...st.fieldErr, [k]: undefined } })); }
    // ── archivo del activo: SHA-512 en el navegador (varios archivos → manifiesto Merkle, la raíz la calcula el servidor) ──
    async addFiles(list) {
        const picked = Array.from(list || []);
        if (!picked.length)
            return;
        if (picked.some(f => f.size > 1024 * 1048576)) {
            this.toast("err", "Cada archivo puede tener hasta 1 GB aquí; para más, usa el panel.");
            return;
        }
        this.setState({ hashing: true, fieldErr: { ...this.state.fieldErr, asset: undefined } });
        try {
            const out = [];
            for (const f of picked)
                out.push({ name: f.name, path: f.webkitRelativePath || f.name, size: f.size, sha512: await psotHex(await f.arrayBuffer()) });
            const m = new Map(this.state.files.map((x) => [x.path, x]));
            out.forEach(x => m.set(x.path, x));
            const files = Array.from(m.values());
            this.setState({ files, hashing: false });
            if (!this.state.f.assetName && files.length === 1)
                this.setF("assetName", files[0].name.replace(/\.[^.]+$/, ""));
            void this.labFingerprint(files);
        }
        catch {
            this.setState({ hashing: false });
            this.toast("err", "No se pudo leer el archivo");
        }
    }
    // ── laboratorio: huella vectorial DVC-FP/1 de la huella del activo (motor Go de OpencriptG, bytes, base canónica a=2 b=4) ──
    // Va firmada en la constancia (credentialSubject.laboratory.dvc); el servidor comprueba que es de ESTE activo (srcHash = SHA-256 de la
    // huella) y cualquiera puede recalcularla en OpencriptG › DVC › Vector Fingerprint Protocol con la huella impresa en el certificado.
    async labFingerprint(files) {
        if (!files.length) {
            this.setState({ dvc: null, dvcErr: "" });
            return;
        }
        this.setState({ dvcBusy: true, dvcErr: "" });
        try {
            const digest = files.length > 1 ? await psotMerkle(files) : files[0].sha512;
            const r = await api("/api/dvc", "POST", { tool: "fingerprint", value: digest, seg: "byte", basis: "canonical", a: 2, b: 4, save: false });
            const fp = r.fingerprint || {};
            if (fp.protocol !== "DVC-FP/1" || !fp.id)
                throw new Error("respuesta del motor DVC incompleta");
            if (this.alive && this.state.files.length === files.length && this.state.files.every((x, i) => x.sha512 === files[i].sha512))
                this.setState({ dvcBusy: false, dvc: { protocol: fp.protocol, id: fp.id, merkle: fp.merkle, srcHash: fp.srcHash, engine: r.engineVersion || "1.0.0", digest } });
        }
        catch (e) {
            if (this.alive)
                this.setState({ dvcBusy: false, dvc: null, dvcErr: "No se pudo calcular la huella DVC: " + ((e === null || e === void 0 ? void 0 : e.message) || e) + ". La constancia se puede emitir sin ella." });
        }
    }
    // ── códigos del certificado ──
    addCode(kind) {
        if (this.state.codes.length >= PSOT_MAX)
            return;
        const c = { id: this.seq++, kind, label: "", value: "" };
        this.setState({ codes: [...this.state.codes, c], fieldErr: { ...this.state.fieldErr, codes: undefined } }, () => { var _a; return (_a = document.getElementById("ps-val-" + c.id)) === null || _a === void 0 ? void 0 : _a.focus(); });
    }
    patch(id, p, preview = false) {
        this.setState((st) => ({ codes: st.codes.map((c) => c.id === id ? { ...c, ...p } : c), fieldErr: { ...st.fieldErr, codes: undefined } }), () => { if (preview)
            this.schedule(id); });
    }
    move(id, d) { const a = [...this.state.codes]; const i = a.findIndex((c) => c.id === id), j = i + d; if (j < 0 || j >= a.length)
        return; [a[i], a[j]] = [a[j], a[i]]; this.setState({ codes: a }); }
    remove(id) { this.setState({ codes: this.state.codes.filter((c) => c.id !== id), pick: this.state.pick === id ? 0 : this.state.pick }); }
    // vista previa con los motores de OpencriptG, 250 ms después de dejar de escribir
    schedule(id) { clearTimeout(this.timers[id]); this.timers[id] = window.setTimeout(() => void this.preview(id), 250); }
    async preview(id) {
        const c = this.state.codes.find((x) => x.id === id);
        if (!c)
            return;
        const v = c.value.trim();
        if (!v || c.kind === "text") {
            this.patch(id, { rows: undefined, widths: undefined, err: c.kind === "text" && c.value.length > 400 ? PSOT_CODE_ERR.text : undefined });
            return;
        }
        try {
            if (c.kind === "qr") {
                if (v.length > 600)
                    throw new Error(PSOT_CODE_ERR.qr);
                const r = await api("/api/qr", "POST", { action: "make", payload: v, level: "Q" });
                this.patch(id, { rows: r.rows, err: undefined });
            }
            else {
                const r = await api("/api/barcode", "POST", { text: v });
                this.patch(id, { widths: r.widths, err: undefined });
            }
        }
        catch (e) {
            this.patch(id, { rows: undefined, widths: undefined, err: c.kind === "barcode" ? PSOT_CODE_ERR.barcode : ((e === null || e === void 0 ? void 0 : e.message) || "No se pudo dibujar") });
        }
    }
    // valor desde el laboratorio: Historial (códigos ya generados) o Catálogo (uno nuevo)
    async openPick(id) {
        this.setState({ pick: this.state.pick === id ? 0 : id, pickQ: "" });
        if (this.state.hist)
            return;
        try {
            const r = await api("/api/history", "POST", { action: "list" });
            this.setState({ hist: (r.items || []).filter((x) => x.value) });
        }
        catch {
            this.setState({ hist: [] });
        }
    }
    usePick(id, value, label, source) {
        const c = this.state.codes.find((x) => x.id === id);
        let v = value;
        if ((c === null || c === void 0 ? void 0 : c.kind) === "barcode")
            v = v.replace(/[^\x20-\x7e]/g, "").slice(0, 48);
        if ((c === null || c === void 0 ? void 0 : c.kind) === "qr")
            v = v.slice(0, 600);
        if ((c === null || c === void 0 ? void 0 : c.kind) === "text")
            v = v.slice(0, 400);
        this.patch(id, { value: v, label: (c === null || c === void 0 ? void 0 : c.label) || label.slice(0, 60), source: source || { origin: "manual" } }, true);
        this.setState({ pick: 0 });
        if ((c === null || c === void 0 ? void 0 : c.kind) === "barcode" && v.length < value.length)
            this.toast("ok", "El Code 128 tomó los primeros 48 caracteres ASCII del código");
    }
    async generate(id, it) {
        try {
            const gen = window.OCG_GEN;
            if (!gen)
                throw new Error("Motor del catálogo no disponible");
            const value = String(await gen.generate(it.id, 32, {}));
            void api("/api/history", "POST", { action: "add", items: [{ tool: "PSOT", type: it.id, label: it.label, variant: it.variant, value }] }).catch(() => { });
            this.setState({ hist: null });
            this.usePick(id, value, it.label, { origin: "catalogo", type: it.label.slice(0, 80), ...(it.std ? { std: String(it.std).slice(0, 80) } : {}) });
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo generar");
        }
    }
    renderPick(c) {
        var _a, _b;
        const s = this.state;
        const q = s.pickQ.trim().toLowerCase();
        const esc = (e) => { if (e.key === "Escape") {
            e.nativeEvent.ocgHandled = true;
            e.preventDefault();
            this.setState({ pick: 0 });
        } };
        let body;
        if (s.pickTab === "hist") {
            const list = (s.hist || []).filter((x) => !q || `${x.label} ${x.variant} ${x.tool}`.toLowerCase().includes(q)).slice(0, 60);
            body = s.hist === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Leyendo el historial…")
                : !list.length ? h("div", { className: "vs-noresult" }, ic("clock"), h("strong", null, s.hist.length ? "Sin resultados" : "El historial está vacío"), h("span", null, "Genera uno en la pestaña Catálogo."))
                    : list.map((x) => h("button", { key: x.id, type: "button", className: "lb-pick-row", onClick: () => { var _a, _b; const it = (((_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.hcIndex) === null || _b === void 0 ? void 0 : _b.call(_a)) || []).find((k) => k.id === x.type); this.usePick(c.id, x.value, x.label, { origin: "historial", type: String(x.label || x.type).slice(0, 80), ...((it === null || it === void 0 ? void 0 : it.std) ? { std: String(it.std).slice(0, 80) } : {}) }); } }, h("strong", { className: "truncate" }, x.label || x.type), h("small", { className: "truncate" }, `${x.variant || x.tool} · ${String(x.value).slice(0, 34)}${String(x.value).length > 34 ? "…" : ""}`)));
        }
        else {
            const items = ((_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.hcIndex) === null || _b === void 0 ? void 0 : _b.call(_a)) || [];
            const list = q ? items.filter(x => x.hay.includes(q)).slice(0, 40) : items.slice(0, 12);
            body = list.length ? list.map(x => h("button", { key: x.id, type: "button", className: "lb-pick-row", onClick: () => void this.generate(c.id, x) }, h("strong", { className: "truncate" }, x.label), h("small", { className: "truncate" }, `${x.variant} · ${x.std || "—"} · genera uno nuevo`))) : h("div", { className: "vs-noresult" }, "Sin resultados");
        }
        return h("div", { className: "ps-pick", role: "dialog", "aria-label": "Elegir un código del laboratorio", onKeyDown: esc }, segmented([["hist", "Historial"], ["cat", "Catálogo"]], s.pickTab, v => this.setState({ pickTab: v, pickQ: "" })), h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: true, value: s.pickQ, placeholder: s.pickTab === "hist" ? "Buscar en lo generado" : "Buscar: AES-256, Dilithium, UUID…", "aria-label": "Buscar código", onChange: (e) => this.setState({ pickQ: e.target.value }) })), h("div", { className: "lb-pick ps-pick-list" }, body));
    }
    codeCard(c, i) {
        const s = this.state;
        const k = PSOT_KINDS[c.kind];
        const n = s.codes.length;
        const over = c.value.length > k.max;
        return h("li", { key: c.id, className: "ps-code" + (c.err || over ? " bad" : "") }, h("div", { className: "ps-code-head" }, h("span", { className: "ps-kind" }, ic(k.icon, "small-icon"), k.name), h("span", { className: "ps-idx" }, `${i + 1}/${n}`), h("div", { className: "ps-code-acts" }, h("button", { type: "button", className: "icon-btn", title: "Subir", "aria-label": "Subir", disabled: i === 0, onClick: () => this.move(c.id, -1) }, h("span", { "aria-hidden": "true" }, "↑")), h("button", { type: "button", className: "icon-btn", title: "Bajar", "aria-label": "Bajar", disabled: i === n - 1, onClick: () => this.move(c.id, 1) }, h("span", { "aria-hidden": "true" }, "↓")), h("button", { type: "button", className: "icon-btn", title: "Quitar", "aria-label": "Quitar código", onClick: () => this.remove(c.id) }, ic("x", "small-icon")))), h("label", { className: "lb-field" }, h("span", null, "Etiqueta ", h("small", null, "opcional")), h("input", { value: c.label, maxLength: 60, placeholder: c.kind === "barcode" ? "Ej. Lote" : c.kind === "qr" ? "Ej. Código del laboratorio" : "Ej. Huella SHA-256", onChange: (e) => this.patch(c.id, { label: e.target.value }) })), h("label", { className: "lb-field" }, h("span", null, "Valor ", h("small", { className: over ? "ps-over" : "" }, `${c.value.length}/${k.max}`)), c.kind === "barcode"
            ? h("input", { id: "ps-val-" + c.id, value: c.value, maxLength: 48, spellCheck: false, className: "ps-mono", placeholder: "OCG-2026-000123", onChange: (e) => this.patch(c.id, { value: e.target.value, source: { origin: "manual" } }, true) })
            : h("textarea", { id: "ps-val-" + c.id, value: c.value, rows: c.kind === "text" ? 4 : 3, spellCheck: false, className: "ps-mono", placeholder: c.kind === "qr" ? "https://… o cualquier texto" : "sha256: …\nkey: …", onChange: (e) => this.patch(c.id, { value: e.target.value, source: { origin: "manual" } }, true) })), h("div", { className: "ps-code-foot" }, h("div", { className: "ps-pick-wrap" }, h("button", { type: "button", className: "vs-btn", "aria-expanded": s.pick === c.id, onClick: () => void this.openPick(c.id) }, ic("flask", "small-icon"), "Del laboratorio"), s.pick === c.id ? this.renderPick(c) : null), c.err ? h("span", { className: "ps-err", role: "alert" }, ic("info", "small-icon"), c.err)
            : c.source && c.source.origin !== "manual" && c.value ? h("small", { className: "ps-src" }, ic("flask", "small-icon"), [PSOT_ORIGIN[c.source.origin], c.source.type, c.source.std].filter(Boolean).join(" · "))
                : h("small", { className: "ps-hint" }, k.hint)));
    }
    // ── emisión ──
    async issue() {
        const s = this.state, f = s.f, e = {};
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.ownerEmail.trim()))
            e.ownerEmail = PSOT_FIELD.ownerEmail;
        if (f.holderName.trim().length < 2)
            e.holderName = PSOT_FIELD.holderName;
        if (!f.assetName.trim())
            e.assetName = PSOT_FIELD.assetName;
        if (!f.version.trim())
            e.version = PSOT_FIELD.version;
        if (!f.declaration)
            e.declaration = PSOT_FIELD.declaration;
        if (!s.files.length)
            e.asset = PSOT_FIELD.asset;
        const codes = s.codes.filter((c) => c.value.trim());
        if (s.codes.some((c) => c.err || c.value.length > PSOT_KINDS[c.kind].max))
            e.codes = "Revisa los códigos marcados en rojo.";
        this.setState({ fieldErr: e, err: "" });
        if (Object.keys(e).length) {
            this.toast("err", "Revisa los campos marcados");
            return;
        }
        this.setState({ issuing: true, result: null });
        const asset = s.files.length > 1 ? { manifest: s.files.map((x) => ({ path: x.path, sha512: x.sha512 })) } : { digest: s.files[0].sha512 };
        const dvc = s.dvc;
        const laboratory = { app: "OpencriptG", version: PSOT_LAB_VERSION, tool: "PSOT", ...(dvc ? { dvc: { protocol: dvc.protocol, id: dvc.id, merkle: dvc.merkle, srcHash: dvc.srcHash, engine: dvc.engine } } : {}) };
        const payload = { ...f, ownerEmail: f.ownerEmail.trim(), ...asset, laboratory,
            codes: codes.map((c) => ({ kind: c.kind, ...(c.label.trim() ? { label: c.label.trim() } : {}), value: c.value, source: c.source || { origin: "manual" } })) };
        try {
            const { status, data } = await psotApi("/seal", payload);
            if (!this.alive)
                return;
            if (data.ok) {
                this.setState({ issuing: false, result: { ...data, codes: codes.length, dvc: (dvc === null || dvc === void 0 ? void 0 : dvc.id) || "" }, issued: null });
                this.toast("ok", `Constancia ${data.number} emitida`);
                return;
            }
            const fe = {};
            for (const [k, v] of Object.entries(data.fields || {})) {
                if (k === "laboratory") {
                    fe.asset = "La huella DVC del laboratorio no corresponde al archivo: vuelve a elegirlo.";
                    continue;
                }
                if (k === "codes") {
                    const [idx, why] = String(v).includes(":") ? String(v).split(":") : ["", String(v)];
                    fe.codes = (idx !== "" ? `Código ${Number(idx) + 1}: ` : "") + (PSOT_CODE_ERR[why] || "no válido.");
                }
                else
                    fe[k] = typeof v === "string" && v && !/^[a-z_]+$/.test(v) ? v : PSOT_FIELD[k] || "Revisa este campo.";
            }
            this.setState({ issuing: false, fieldErr: fe, err: status === 403 ? "Tu sesión de administrador terminó: vuelve a entrar al panel." : (data.error || "No se pudo emitir la constancia.") });
        }
        catch {
            this.setState({ issuing: false, err: "Se cortó la conexión con la plataforma: no se emitió nada." });
        }
    }
    reset() { this.setState({ f: { ...PSOT_EMPTY }, files: [], codes: [], result: null, fieldErr: {}, err: "", dvc: null, dvcErr: "" }); }
    async loadIssued() {
        this.setState({ tab: "issued" });
        const { data } = await psotApi("/list").catch(() => ({ data: {} }));
        if (this.alive)
            this.setState({ issued: data.ok ? data.items : [] });
    }
    // ── vista ──
    input(k, label, ph, max, o = {}) {
        const s = this.state;
        return h("label", { className: "lb-field" + (o.wide ? " wide" : ""), key: k }, h("span", null, label), h("input", { value: s.f[k], maxLength: max, placeholder: ph, list: o.list, type: o.type || "text", "aria-invalid": !!s.fieldErr[k], onChange: (e) => this.setF(k, e.target.value) }), s.fieldErr[k] ? h("em", { className: "ps-ferr", role: "alert" }, s.fieldErr[k]) : o.hint ? h("small", { className: "ps-hint" }, o.hint) : null);
    }
    select(k, label, opts) {
        const s = this.state;
        return h("label", { className: "lb-field", key: k }, h("span", null, label), h("select", { value: s.f[k], onChange: (e) => this.setF(k, e.target.value) }, Object.entries(opts).map(([v, t]) => h("option", { key: v, value: v }, t))));
    }
    renderForm() {
        const s = this.state, inf = s.info, fe = s.fieldErr;
        const total = s.files.reduce((a, x) => a + x.size, 0);
        return [
            h("section", { className: "vs-step", key: "o" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "1"), "Cuenta destinataria", h("small", null, "la verá en «Mis constancias»")), h("div", { className: "lb-grid" }, this.input("ownerEmail", "Correo de la cuenta", "cuenta@correo.com", 200, { wide: true, list: "ps-accounts", type: "email", hint: `${s.accounts.length} cuentas activas: empieza a escribir para elegir` })), h("datalist", { id: "ps-accounts" }, s.accounts.map((a) => h("option", { key: a, value: a })))),
            h("section", { className: "vs-step", key: "t" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Titular"), h("div", { className: "lb-grid" }, this.select("holderType", "Tipo", { persona_fisica: "Persona física", persona_juridica: "Persona jurídica" }), this.input("taxId", "Cédula / RNC", "Opcional · se guarda cifrada", 20), this.input("holderName", "Nombre o razón social", "Nombre completo", 200, { wide: true }))),
            h("section", { className: "vs-step", key: "a" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Activo", h("small", null, "el archivo no se sube: solo su SHA-512")), h("div", { className: "ps-drop" + (fe.asset ? " bad" : ""), onDragOver: (e) => e.preventDefault(), onDrop: (e) => { e.preventDefault(); void this.addFiles(e.dataTransfer.files); } }, h("input", { type: "file", multiple: true, hidden: true, ref: (el) => this.fileIn = el, onChange: (e) => { void this.addFiles(e.target.files); e.target.value = ""; } }), s.hashing ? h("span", { className: "ps-drop-t" }, h("span", { className: "vs-spin" }), "Calculando SHA-512…")
                : s.files.length ? h("div", { className: "ps-files" }, s.files.slice(0, 4).map((x) => h("div", { key: x.path, className: "ps-file" }, ic("file", "small-icon"), h("span", { className: "truncate" }, x.name), h("code", null, x.sha512.slice(0, 12) + "…"))), s.files.length > 4 ? h("small", null, `y ${s.files.length - 4} más · manifiesto Merkle`) : null, h("small", null, `${s.files.length} archivo${s.files.length > 1 ? "s" : ""} · ${obSize(total)}`), h("div", { className: "ps-file-acts" }, h("button", { type: "button", className: "vs-btn", onClick: () => { var _a; return (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click(); } }, ic("plus", "small-icon"), "Añadir"), h("button", { type: "button", className: "vs-btn", onClick: () => this.setState({ files: [], dvc: null, dvcErr: "" }) }, "Quitar")))
                    : h("button", { type: "button", className: "ps-drop-t", onClick: () => { var _a; return (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click(); } }, ic("upload"), h("strong", null, "Elige o arrastra el archivo del activo"), h("small", null, "Uno o varios (manifiesto Merkle)"))), fe.asset ? h("em", { className: "ps-ferr", role: "alert" }, fe.asset) : null, s.files.length ? h("div", { className: "ps-dvc" + (s.dvcErr ? " bad" : "") }, h("span", { className: "ps-dvc-ic" }, ic("hash", "small-icon")), h("div", null, h("strong", null, "Huella vectorial DVC-FP/1 del activo"), s.dvcBusy ? h("small", null, h("span", { className: "vs-spin" }), " Calculando con el motor del laboratorio…")
                : s.dvc ? h("code", null, s.dvc.id) : h("small", null, s.dvcErr || "—")), h("span", { className: "ps-dvc-tag" }, "Laboratorio")) : null, h("div", { className: "lb-grid" }, this.input("assetName", "Nombre del activo", "Ej. Contrato de servicios", 200, { wide: true }), this.select("assetType", "Tipo de activo", (inf === null || inf === void 0 ? void 0 : inf.assetTypes) || { output: "Output" }), this.input("version", "Versión", "1.0", 60), this.select("visibility", "Visibilidad", { public: "Pública (se ve en la verificación)", private: "Privada (solo estado y sello)" }), this.select("aiUse", "Uso de IA", (inf === null || inf === void 0 ? void 0 : inf.aiUse) || { none: "Sin IA" }), this.input("description", "Descripción", "Opcional, hasta 500 caracteres", 500, { wide: true }))),
            h("section", { className: "vs-step", key: "c" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Códigos del certificado", h("small", null, `${s.codes.length}/${PSOT_MAX} · página 3 del PDF`)), h("div", { className: "ps-add" }, ["qr", "text", "barcode"].map(k => h("button", { key: k, type: "button", className: "ps-add-btn", disabled: s.codes.length >= PSOT_MAX, onClick: () => this.addCode(k) }, h("span", { className: "ps-add-ic" }, ic(PSOT_KINDS[k].icon, "small-icon")), h("span", null, h("strong", null, "+ " + (k === "barcode" ? "Código de barras" : k === "qr" ? "QR" : "Código de texto")), h("small", null, PSOT_KINDS[k].short))))), s.codes.length ? h("ol", { className: "ps-codes" }, s.codes.map((c, i) => this.codeCard(c, i)))
                : h("div", { className: "ps-empty" }, ic("grid"), h("span", null, "Sin códigos: el certificado sale con sus 2 páginas de siempre. Añade QR, texto o barras y se imprimen en una página 3, firmados.")), fe.codes ? h("em", { className: "ps-ferr", role: "alert" }, fe.codes) : null),
            h("section", { className: "vs-step", key: "d" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "5"), "Declaración"), h("label", { className: "ps-decl" + (fe.declaration ? " bad" : "") }, h("input", { type: "checkbox", checked: s.f.declaration, onChange: (e) => this.setF("declaration", e.target.checked) }), h("span", null, (inf === null || inf === void 0 ? void 0 : inf.declaration) || "El solicitante declara que es autor o titular legítimo del activo registrado.")), fe.declaration ? h("em", { className: "ps-ferr", role: "alert" }, fe.declaration) : null),
        ];
    }
    renderSheet() {
        const s = this.state;
        const codes = s.codes;
        const card = (c, i) => {
            const k = PSOT_KINDS[c.kind];
            const v = c.value.trim();
            let art = h("div", { className: "ps-sheet-empty" }, "Escribe el valor");
            if (v && c.kind === "qr")
                art = c.rows ? psotQrSvg(c.rows, 92) : h("div", { className: "ps-sheet-empty" }, c.err || h("span", { className: "vs-spin" }));
            if (v && c.kind === "barcode")
                art = c.widths ? h("div", { className: "ps-sheet-bar" }, psotBarSvg(c.widths, 420, 46), h("b", null, v)) : h("div", { className: "ps-sheet-empty" }, c.err || h("span", { className: "vs-spin" }));
            if (v && c.kind === "text")
                art = h("pre", { className: "ps-sheet-text" }, v);
            return h("div", { key: c.id, className: "ps-sheet-card" + (c.kind === "barcode" ? " wide" : "") }, h("div", { className: "ps-sheet-top" }, h("span", null, k.name.toUpperCase()), h("span", null, `${i + 1}/${codes.length}`)), c.label ? h("strong", { className: "truncate" }, c.label) : null, art, c.kind === "qr" && v ? h("small", { className: "truncate" }, v.replace(/\n+/g, " · ")) : null, v && c.source && c.source.origin !== "manual" ? h("small", { className: "ps-sheet-src truncate" }, [PSOT_ORIGIN[c.source.origin], c.source.type, c.source.std].filter(Boolean).join(" · ")) : null);
        };
        return h("div", { className: "ps-sheet", role: "img", "aria-label": "Vista previa de la página de códigos del certificado" }, h("div", { className: "ps-sheet-head" }, h("span", { className: "ps-sheet-brand" }, h("b", null, "Hashcod"), " Codespace ", h("i", null, "PSOT"), h("span", { className: "ps-sheet-sep" }), h("img", { src: ocgUrl("/opencriptg-mark.png"), alt: "" }), h("b", null, "OpencriptG")), h("span", null, "Página 3")), h("h3", null, "Códigos del certificado"), h("p", null, "Forman parte de la credencial firmada de la constancia: cualquier cambio rompe la firma."), codes.length ? h("div", { className: "ps-sheet-grid" }, codes.map(card)) : h("div", { className: "ps-sheet-none" }, ic("grid"), "Los códigos que añadas aparecen aquí tal como saldrán en el PDF."), h("div", { className: "ps-sheet-foot" }, h("span", null, "HC-AAAA-NNNNNN"), h("span", null, codes.length ? "Página 3 de 3" : "")));
    }
    // «Enviar» (cabecera): con la constancia ya emitida, el resultado actual es SU PDF (el mismo de «Ver el certificado»), y el diálogo
    // propone la cuenta a la que se asignó. Antes de emitir no hay resultado actual: el diálogo ofrece los resultados guardados.
    async outboxCurrent() {
        const r = this.state.result;
        if (!(r === null || r === void 0 ? void 0 : r.number))
            return null;
        const res = await fetch(`/api/constancia/file/${encodeURIComponent(r.number)}.pdf`, { credentials: "same-origin", cache: "no-store" });
        if (!res.ok)
            throw new Error(`No se pudo leer el PDF de la constancia ${r.number} (HTTP ${res.status}).`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length < 5 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-")
            throw new Error(`La constancia ${r.number} no devolvió un PDF.`);
        return { kind: "file", name: `${r.number}.pdf`, data: obB64Bytes(bytes), title: `Constancia ${r.number}`, ref: r.number, account: r.ownerEmail || "" };
    }
    renderResult() {
        const r = this.state.result;
        const pdf = `/api/constancia/file/${r.number}.pdf`;
        return h("div", { className: "ps-result", role: "status" }, h("span", { className: "ps-result-ic" }, ic("check")), h("strong", null, `Constancia ${r.number} emitida`), h("p", null, `Asignada a ${r.ownerEmail} · ${r.genTimeAst}${r.codes ? ` · ${r.codes} código${r.codes > 1 ? "s" : ""} desde la página 3` : ""}`), r.dvc ? h("p", { className: "ps-result-lab" }, ic("flask", "small-icon"), "Laboratorio OpencriptG " + PSOT_LAB_VERSION + " · huella ", h("code", null, r.dvc)) : null, h("dl", { className: "ps-result-kv" }, h("div", null, h("dt", null, "Huella"), h("dd", null, h("code", null, String(r.fingerprint).slice(0, 32) + "…"))), h("div", null, h("dt", null, "Verificación"), h("dd", null, h("code", null, r.verifyUrl)))), h("div", { className: "ps-result-acts" }, h("a", { className: "vs-btn vs-primary", href: pdf + "?inline=1", target: "_blank", rel: "noopener" }, ic("file", "small-icon"), "Ver el certificado"), h("a", { className: "vs-btn", href: pdf, download: `${r.number}.pdf` }, ic("download", "small-icon"), "PDF"), h("a", { className: "vs-btn", href: `/api/constancia/file/${r.number}.cod`, download: `${r.number}.cod` }, ic("download", "small-icon"), ".cod"), h("a", { className: "vs-btn", href: r.verifyUrl, target: "_blank", rel: "noopener" }, ic("shield", "small-icon"), "Verificar")), h("button", { className: "vs-btn", onClick: () => this.reset() }, ic("plus", "small-icon"), "Emitir otra"));
    }
    renderIssued() {
        const s = this.state;
        if (s.issued === null)
            return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Cargando constancias…");
        if (!s.issued.length)
            return h("div", { className: "vs-noresult" }, ic("file"), h("strong", null, "Aún no hay constancias"));
        return h("div", { className: "ps-issued" }, s.issued.slice(0, 80).map((x) => h("div", { key: x.number, className: "ps-issued-row" + (x.status === "revocada" ? " off" : "") }, h("div", { className: "ob-t" }, h("strong", null, x.number), h("small", { className: "truncate" }, `${x.asset_name} · ${x.holder_name}${x.owner_email ? " → " + x.owner_email : ""}`)), h("span", { className: "ps-badge" }, x.status === "revocada" ? "Revocada" : "Vigente"), h("a", { className: "icon-btn", href: `/api/constancia/file/${x.number}.pdf?inline=1`, target: "_blank", rel: "noopener", title: "Ver PDF", "aria-label": "Ver PDF de " + x.number }, ic("file", "small-icon")))));
    }
    render() {
        const s = this.state, inf = s.info;
        const missing = inf ? Object.entries(inf.configured || {}).filter(([, ok]) => !ok).map(([k]) => k) : [];
        const side = h("div", { className: "lb-side ps-side" }, segmented([["form", "Emitir"], ["issued", "Emitidas"]], s.tab, v => v === "issued" ? void this.loadIssued() : this.setState({ tab: v })), s.infoErr ? h("div", { className: "lb-err" }, ic("info", "small-icon"), s.infoErr) : null, missing.length ? h("div", { className: "lb-err" }, ic("info", "small-icon"), "Falta configurar en el servidor: " + missing.join(", ") + ". No se puede emitir hasta resolverlo.") : null, s.tab === "form" ? (s.result ? this.renderResult() : this.renderForm()) : this.renderIssued());
        const stage = h("div", { className: "lb-stage ps-stage" }, h("div", { className: "lb-stage-head" }, h("span", null, ic("shield", "small-icon"), "Vista previa · página de códigos"), h("span", null, inf ? inf.issuerDid : "")), this.renderSheet(), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Las páginas 1 y 2 del certificado no cambian (datos, sello de tiempo y verificación). El diseño se puede mejorar después sin tocar este flujo."));
        const foot = s.tab === "form" && !s.result ? [
            s.err ? h("span", { key: "e", className: "ps-err", role: "alert" }, ic("info", "small-icon"), s.err) : h("span", { key: "e", className: "ps-hint" }, `${s.codes.filter((c) => c.value.trim()).length} código(s) · firma Ed25519 · sello RFC 3161`),
            h("button", { key: "r", className: "vs-btn", disabled: s.issuing, onClick: () => this.reset() }, "Limpiar"),
            h("button", { key: "i", className: "vs-btn vs-primary", disabled: s.issuing || !inf || missing.length > 0 || s.hashing, onClick: () => void this.issue() }, s.issuing ? h("span", { className: "vs-spin dark" }) : ic("shield", "small-icon"), s.issuing ? "Firmando y sellando…" : "Emitir certificado")
        ] : null;
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Credencial W3C · Ed25519"), h("span", { className: "eoc-engine on" }, "Sello de tiempo RFC 3161"), h("span", { className: "eoc-engine on" }, "QR · Code 128 · texto"));
        return this.shell({ cls: "eoc-dialog lb-dialog ps-dialog", icon: "shield", tag: "PSOT", title: "Constancia PSOT", id: "ps-title", desc: "Emite el certificado PSOT desde el laboratorio, con QR, códigos de texto y códigos de barras firmados dentro de la constancia.", engines, body: h("div", { className: "lb-wrap" }, side, stage), foot });
    }
}
