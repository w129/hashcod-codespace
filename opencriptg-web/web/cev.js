"use strict";
// ─── Menú «Cryptographic environment variable» (CEV) ─────────────────────────────────────
// Siete subsistemas sobre una bóveda de variables de entorno cifradas (cev/store.json):
//   CEV-Key        HKDF-SHA256 (RFC 5869): K_M → K_i (cifrado) y K_A (análisis), claves separadas
//   CEV-Cipher     AES-256-GCM (NIST SP 800-38D) + demostraciones de Boneh (two-time pad, maleabilidad)
//   CEV-Basis      B = HMAC_{K_A}(A‖N‖C‖T), η = 16n/255, r(u,v,w) = (2u, 4v, 16w + ηuv) → û, v̂, ŵ
//   CEV-Geometry   J, g = JᵀJ, det J = 128, κ₂, ds², Laplace-Beltrami
//   CEV-Spectrum   z = e^{2πin/256}, DFT, P_k = |Z_k|²/N, Parseval
//   CEV-Statistics Shannon, χ², NIST frecuencia/rachas, autocorrelación R(ℓ)
//   CEV-Verify     integridad (Go + Rust/RustCrypto + Web Crypto), auditoría encadenada, consistencia
// Motores: Go (servidor), Rust → WebAssembly (RustCrypto + matemáticas), Python (verificador),
// TypeScript (interfaz + Web Crypto). Diseño: Cult UI y animate-ui adaptados (ver cabecera de vault.ts).
const CEV_COPY = {
    key: { title: "CEV-Key", math: "Funciones seudoaleatorias y derivación de claves", goal: "Separar las claves de protección", icon: "key" },
    cipher: { title: "CEV-Cipher", math: "Álgebra binaria y criptografía autenticada", goal: "Cifrar y autenticar variables", icon: "lock" },
    basis: { title: "CEV-Basis", math: "Álgebra lineal y cálculo vectorial", goal: "Construir vectores dinámicos", icon: "layers" },
    geometry: { title: "CEV-Geometry", math: "Jacobianos y tensores métricos", goal: "Analizar las transformaciones", icon: "grid" },
    spectrum: { title: "CEV-Spectrum", math: "Análisis de Fourier", goal: "Estudiar patrones de secuencias", icon: "chart" },
    statistics: { title: "CEV-Statistics", math: "Probabilidad y teoría de la información", goal: "Evaluar distribuciones y comportamientos", icon: "hash" },
    verify: { title: "CEV-Verify", math: "Seguridad computacional y verificación", goal: "Comprobar integridad y consistencia", icon: "shield" },
};
const CEV_SIZES = [["32", "32 B"], ["256", "256 B"], ["1024", "1 KB"], ["4096", "4 KB"]];
// ── Rust → WebAssembly ──
let cevWasm = null;
function cevRust() {
    if (!cevWasm)
        cevWasm = fetch(ocgUrl("/cev/cev_rust.wasm"), { cache: "force-cache" }).then(r => { if (!r.ok)
            throw new Error("cev_rust.wasm no disponible"); return r.arrayBuffer(); })
            .then(b => WebAssembly.instantiate(b, {})).then(m => m.instance.exports);
    return cevWasm;
}
async function rustWith(bufs, extra, fn) {
    const x = await cevRust();
    const sizes = [...bufs.map(b => b.length), ...extra];
    const ptrs = sizes.map(n => x.cev_alloc(n));
    try {
        bufs.forEach((b, i) => new Uint8Array(x.memory.buffer, ptrs[i], b.length).set(b));
        return fn(x, ptrs);
    }
    finally {
        ptrs.forEach((p, i) => x.cev_free(p, sizes[i]));
    }
}
async function rustGcmOpen(ki, nonce, aad, ctTag) {
    return rustWith([ki, nonce, aad, ctTag], [ctTag.length], (x, p) => { const rc = x.cev_gcm_open(p[0], p[1], p[2], aad.length, p[3], ctTag.length, p[4]); new Uint8Array(x.memory.buffer, p[4], ctTag.length).fill(0); return rc >= 0; });
}
async function rustAnalysisBytes(ka, msg, n) {
    return rustWith([ka, msg], [n], (x, p) => { const rc = x.cev_analysis_bytes(p[0], p[1], msg.length, p[2], n); if (rc !== 0)
        throw new Error("Rust: " + rc); return hex(new Uint8Array(new Uint8Array(x.memory.buffer, p[2], n))); });
}
async function rustGeometry(n, q, dq) {
    return rustWith([], [39 * 8], (x, p) => { if (x.cev_geometry(n, q[0], q[1], q[2], dq[0], dq[1], dq[2], p[0]) !== 0)
        throw new Error("Rust geometry"); return new Float64Array(new Float64Array(x.memory.buffer, p[0], 39)); });
}
async function rustSpectrum(b) {
    return rustWith([b], [b.length * 8], (x, p) => { if (x.cev_spectrum(p[0], b.length, p[1]) !== 0)
        throw new Error("Rust spectrum"); return new Float64Array(new Float64Array(x.memory.buffer, p[1], b.length)); });
}
async function rustStats(b, lag) {
    return rustWith([b], [(5 + lag) * 8], (x, p) => { if (x.cev_stats(p[0], b.length, lag, p[1]) !== 0)
        throw new Error("Rust stats"); return new Float64Array(new Float64Array(x.memory.buffer, p[1], 5 + Math.min(lag, b.length >> 1))); });
}
async function webCryptoOpen(ki, nonce, aad, ctTag) {
    try {
        const k = await crypto.subtle.importKey("raw", ki, "AES-GCM", false, ["decrypt"]);
        const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 }, k, ctTag));
        pt.fill(0);
        return true;
    }
    catch (e) {
        return false;
    }
}
// Vectores oficiales NIST GCM (AES-256, caso 14) para comprobar los motores de esta ventana sin claves reales.
async function gcmKats() {
    const k = new Uint8Array(32), n = new Uint8Array(12), none = new Uint8Array(0);
    const ct = hexBytes("cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919");
    const bad = ct.slice();
    bad[0] ^= 1;
    const wc = (await webCryptoOpen(k, n, none, ct)) && !(await webCryptoOpen(k, n, none, bad));
    let rust = false;
    try {
        rust = (await rustGcmOpen(k, n, none, ct)) && !(await rustGcmOpen(k, n, none, bad));
    }
    catch (e) {
        rust = false;
    }
    return { wc, rust };
}
function passStrength(p) {
    const words = p.trim().split(/\s+/).filter(Boolean).length;
    let sc = 0;
    if (p.length >= 12)
        sc++;
    if (p.length >= 20)
        sc++;
    if (words >= 4)
        sc++;
    if (/[0-9]/.test(p) && /[A-Za-zÁ-ú]/.test(p))
        sc++;
    return { score: sc, label: ["muy débil", "débil", "aceptable", "buena", "fuerte"][sc] };
}
function maxRel(a, b) { let m = 0; for (let i = 0; i < Math.min(a.length, b.length); i++)
    m = Math.max(m, Math.abs(a[i] - b[i]) / Math.max(1, Math.abs(a[i]))); return a.length === b.length ? m : Infinity; }
const sci = (x) => x === 0 ? "0" : Math.abs(x) < 1e-3 || Math.abs(x) >= 1e5 ? x.toExponential(2) : x.toLocaleString("es", { maximumFractionDigits: 6 });
const geoFlat = (g) => [g.eta, ...g.J.flat(), ...g.g.flat(), g.detJ, g.detG, ...g.eig, g.kappa, g.ds2, ...g.u, ...g.v, g.angUV, g.angUW, g.angVW, g.laplace.x, g.laplace.y, g.laplace.z, g.laplace.r2];
// Barras de una serie (un tono; tooltip por barra; bandas opcionales), guía dataviz.
function cevBars(values, o) {
    var _a;
    const N = values.length, W = 640, H = 130;
    const stride = Math.max(1, Math.ceil(N / 512));
    const shown = [];
    for (let i = 0; i < N; i += stride)
        shown.push(i);
    const top = (_a = o.max) !== null && _a !== void 0 ? _a : Math.max(1e-12, ...values.map(Math.abs));
    const zero = o.symmetric ? H / 2 : H;
    const scale = (o.symmetric ? H / 2 - 4 : H - 6) / top;
    const bw = W / shown.length;
    return h("div", { className: "dvc-chart" }, h("svg", { viewBox: `0 0 ${W} ${H + 2}`, preserveAspectRatio: "none", role: "img", "aria-label": `Serie de ${N} valores` }, o.band != null ? [h("line", { key: "b1", x1: 0, x2: W, y1: zero - o.band * scale, y2: zero - o.band * scale, className: "cev-band" }), o.symmetric ? h("line", { key: "b2", x1: 0, x2: W, y1: zero + o.band * scale, y2: zero + o.band * scale, className: "cev-band" }) : null] : null, h("line", { x1: 0, x2: W, y1: zero, y2: zero, stroke: "rgba(255,255,255,.2)" }), shown.map((i, k) => {
        var _a;
        const v = values[i];
        const hh = Math.max(1, Math.abs(v) * scale);
        const y = v >= 0 ? zero - hh : zero;
        const on = i === o.sel;
        return h("rect", { key: i, x: k * bw + (bw > 4 ? 1 : 0), y, width: Math.max(0.6, bw - (bw > 4 ? 2 : 0)), height: hh, rx: bw > 6 ? 2 : 0, fill: on ? "#f0efec" : ((_a = o.hover) === null || _a === void 0 ? void 0 : _a.i) === i ? "#c3c2b7" : o.band != null && Math.abs(v) > o.band ? "#e9e9e9" : "rgba(195,194,183,.55)",
            onMouseEnter: () => o.setHover({ i, v }), onMouseLeave: () => o.setHover(null), onClick: () => { var _a; return (_a = o.onSel) === null || _a === void 0 ? void 0 : _a.call(o, i); } });
    })), h("div", { className: "dvc-chart-foot" }, o.hover ? h("span", null, h("b", null, o.label(o.hover.i)), " = " + sci(o.hover.v)) : h("span", null, N > shown.length ? `${shown.length} de ${N} (1 de cada ${stride})` : `${N} valores`), h("span", null, o.band != null ? `banda ±${sci(o.band)}` : `máx ${sci(top)}`)));
}
function cevMatrix(m, label) {
    return h("div", { className: "cev-mat" }, h("span", { className: "cev-mat-l" }, label), h("div", { className: "cev-mat-b" }, m.flat().map((x, i) => h("code", { key: i }, sci(Math.round(x * 1e6) / 1e6)))));
}
class CevStudio extends EocStudio {
    constructor(props) {
        super(props);
        this.state = { ...this.state, vault: null, vaultLoading: true, masterValue: "", rec: "", n: 256, pt: ["1", "1", "1"], dq: ["0.01", "-0.02", "0.005"], jj: 0, lag: 32, res: null, rust: null, keys: null, kp: { project: "hashcod", env: "production", name: "DATABASE_PASSWORD" },
            form: { project: "hashcod", env: "production", name: "", value: "" }, custodyOpen: false, pass1: "", pass2: "", kitFile: "", kitPass: "", removeConfirm: "", projectVars: null, kats: null, showVal: false, revealed: {}, tampered: {}, ver: null, verRust: null, demo: { m1: "ATTACK AT DAWN!!", m2: "DEFEND THE WALL!", amt: "PAY 100 USD", amt2: "PAY 900 USD" }, demoRes: null, hover2: null };
    }
    get ctool() { return this.props.tool; }
    toolIcon() { return CEV_COPY[this.ctool].icon; }
    componentDidMount() { super.componentDidMount(); void this.refreshVault(); if (this.ctool === "cipher")
        void this.runDemos(); }
    async cev(body) { return api("/api/cev", "POST", { masterValue: this.state.masterValue, ...body }); }
    async refreshVault() {
        var _a, _b, _c;
        try {
            const v = await this.cev({ action: "status" });
            const active = (v.records || []).filter((r) => r.status === "active");
            const rec = this.state.rec && (v.records || []).some((r) => r.id === this.state.rec) ? this.state.rec : (((_a = active[active.length - 1]) === null || _a === void 0 ? void 0 : _a.id) || ((_c = (_b = v.records) === null || _b === void 0 ? void 0 : _b[v.records.length - 1]) === null || _c === void 0 ? void 0 : _c.id) || "");
            this.setState({ vault: v, vaultLoading: false, rec }, () => { if (v.exists && !v.locked) {
                void this.compute(false);
                if (this.ctool === "cipher")
                    void this.loadProjectVars();
            } });
        }
        catch (e) {
            this.setState({ vaultLoading: false, error: (e === null || e === void 0 ? void 0 : e.message) || String(e) });
        }
    }
    // El selector de código (heredado de EOC) elige el código maestro; no dispara análisis.
    set(patch) { this.setState({ ...patch, saved: null }); }
    async createOrUnlock() {
        const src = this.state.src;
        if (!src)
            return;
        const v = this.state.vault;
        try {
            if (!(v === null || v === void 0 ? void 0 : v.exists)) {
                const r = await this.cev({ action: "init", masterValue: src.value, codeId: src.codeId, variant: src.variant, label: src.label, file: src.file });
                this.toast("ok", "Bóveda creada con " + (src.variant || src.label));
                this.setState({ vault: r });
            }
            else {
                this.setState({ masterValue: src.value }, async () => { const r = await this.cev({ action: "status" }); if (r.locked) {
                    this.setState({ masterValue: "" });
                    this.toast("err", r.lockError || "Código incorrecto");
                }
                else {
                    this.setState({ vault: r });
                    this.toast("ok", "Bóveda desbloqueada");
                } });
                return;
            }
            await this.refreshVault();
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || String(e));
        }
    }
    analysisReq() {
        const s = this.state;
        const num = (x) => Number(x);
        return { action: "analyze", tool: this.ctool, id: s.rec, n: Number(s.n), q: s.pt.map(num), dq: s.dq.map(num), j: Number(s.jj), maxLag: Number(s.lag) };
    }
    async compute(save) {
        const s = this.state, v = s.vault;
        if (!(v === null || v === void 0 ? void 0 : v.exists) || v.locked)
            return;
        const my = ++this.seq;
        try {
            if (!save) {
                if (this.ctool === "key") {
                    const k = await this.cev({ action: "keys", ...s.kp });
                    if (my === this.seq)
                        this.setState({ keys: k, error: "" });
                    return;
                }
                if (this.ctool === "verify") {
                    await this.runVerify();
                    return;
                }
                if (this.ctool === "cipher")
                    return;
                if (!s.rec)
                    return;
                const r = await this.cev(this.analysisReq());
                if (my !== this.seq)
                    return;
                this.setState({ res: r, error: "", rust: null }, () => void this.runRust(r));
                return;
            }
            this.setState({ busy: true });
            let saved;
            if (this.ctool === "cipher") {
                const f = s.form;
                const r = await this.cev({ action: "set", project: f.project, env: f.env, name: f.name, value: f.value });
                saved = { path: r.storePath, external: "" };
                this.setState({ vault: r, rec: r.record.id, form: { ...f, value: "" }, showVal: false });
                this.toast("ok", `${r.record.name} v${r.record.version} cifrada con AES-256-GCM`);
            }
            else {
                const r = await this.cev({ action: "report", tool: this.ctool, report: this.reportData() });
                saved = r.saved;
            }
            this.setState({ saved, busy: false });
            await this.props.app.refreshFiles();
            try {
                await revealSavedFile(saved.path, saved.external);
                if (this.ctool !== "cipher")
                    this.toast("ok", "Informe guardado · carpeta abierta con el archivo seleccionado");
            }
            catch (e) {
                this.toast("err", `Guardado en ${saved.external || saved.path}, pero no se pudo abrir la carpeta: ${(e === null || e === void 0 ? void 0 : e.message) || e}`);
            }
        }
        catch (e) {
            this.setState({ busy: false, error: (e === null || e === void 0 ? void 0 : e.message) || String(e) });
            if (save)
                this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async runRust(r) {
        try {
            const b = hexBytes(r.b);
            const t = performance.now();
            const out = { ms: 0 };
            if (r.geometry) {
                const g = await rustGeometry(b[r.j], this.state.pt.map(Number), this.state.dq.map(Number));
                out.geoErr = maxRel(geoFlat(r.geometry), g);
            }
            if (r.spectrum) {
                const p = await rustSpectrum(b);
                out.specErr = maxRel(r.spectrum.p, p);
            }
            if (r.stats) {
                const st = await rustStats(b, r.stats.r.length - 1);
                out.statErr = maxRel([r.stats.h, r.stats.hMax, r.stats.mean, r.stats.chi2, ...r.stats.r], st);
            }
            out.ms = performance.now() - t;
            this.setState({ rust: out });
        }
        catch (e) {
            this.setState({ rust: { error: (e === null || e === void 0 ? void 0 : e.message) || String(e) } });
        }
    }
    async runVerify() {
        this.setState({ ver: null, verRust: null });
        const v = await this.cev({ action: "verify" });
        const keys = await this.cev({ action: "keys" });
        // Rust (RustCrypto) ya verificó cada registro DENTRO del servidor (wazero): las claves no salen.
        const rows = v.records;
        const kats = await gcmKats();
        let mathRust = null;
        if (v.math) {
            try {
                const b = hexBytes(v.math.b);
                const p = await rustSpectrum(b);
                mathRust = { parseval: Math.abs(p.reduce((a, x) => a + x, 0) - b.length) };
            }
            catch (e) {
                mathRust = { error: (e === null || e === void 0 ? void 0 : e.message) || String(e) };
            }
        }
        this.setState({ ver: { ...v, records: undefined, keysUnique: keys.unique, keyCount: keys.count }, verRust: { rows, mathRust, kats } });
    }
    async loadProjectVars() { try {
        this.setState({ projectVars: await this.cev({ action: "projectvars" }) });
    }
    catch (e) { /* bóveda bloqueada */ } }
    async migrateVar(name) {
        const f = this.state.form;
        try {
            const r = await this.cev({ action: "migrate", name, project: f.project, env: f.env });
            this.setState({ vault: { ...this.state.vault, ...r }, projectVars: r.projectVars });
            this.toast("ok", `${name} cifrada en la bóveda y borrada de .ocg-variables.json`);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async custodyAction(body, okMsg, reveal) {
        try {
            const r = await this.cev(body);
            if (reveal && r.saved) {
                await this.props.app.refreshFiles();
                try {
                    await revealSavedFile(r.saved.path, r.saved.external);
                }
                catch (e) { /* carpeta no disponible */ }
            }
            this.setState({ pass1: "", pass2: "", kitPass: "", removeConfirm: "" });
            this.toast("ok", okMsg + (r.note ? " · " + r.note : ""));
            await this.refreshVault();
            return r;
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
            return null;
        }
    }
    reportData() {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s;
        const s = this.state, r = s.res;
        const rec = (((_a = s.vault) === null || _a === void 0 ? void 0 : _a.records) || []).find((x) => x.id === s.rec);
        const base = { generated: new Date().toISOString(), variable: rec ? { name: rec.name, project: rec.project, env: rec.env, version: rec.version, keyFp: rec.keyFp } : null };
        switch (this.ctool) {
            case "key": return { ...base, masterFp: (_b = s.keys) === null || _b === void 0 ? void 0 : _b.masterFp, unique: (_c = s.keys) === null || _c === void 0 ? void 0 : _c.unique, keys: (((_d = s.keys) === null || _d === void 0 ? void 0 : _d.keys) || []).map((k) => ({ name: k.name, project: k.project, env: k.env, version: k.version, infoCipher: k.infoCipher, infoAnalysis: k.infoAnalysis, fpCipher: k.fpCipher, fpAnalysis: k.fpAnalysis })), python: (_e = s.keys) === null || _e === void 0 ? void 0 : _e.python };
            case "basis": return { ...base, n: r === null || r === void 0 ? void 0 : r.n, q: r === null || r === void 0 ? void 0 : r.q, j: r === null || r === void 0 ? void 0 : r.j, b: (_f = r === null || r === void 0 ? void 0 : r.b) === null || _f === void 0 ? void 0 : _f.slice(0, 128), eta: (_h = (_g = r === null || r === void 0 ? void 0 : r.vectors) === null || _g === void 0 ? void 0 : _g.eta) === null || _h === void 0 ? void 0 : _h.slice(0, 64), u: (_k = (_j = r === null || r === void 0 ? void 0 : r.vectors) === null || _j === void 0 ? void 0 : _j.u) === null || _k === void 0 ? void 0 : _k.slice(0, 64), v: (_m = (_l = r === null || r === void 0 ? void 0 : r.vectors) === null || _l === void 0 ? void 0 : _l.v) === null || _m === void 0 ? void 0 : _m.slice(0, 64), python: r === null || r === void 0 ? void 0 : r.python, rust: s.rust };
            case "geometry": return { ...base, n: r === null || r === void 0 ? void 0 : r.n, q: r === null || r === void 0 ? void 0 : r.q, j: r === null || r === void 0 ? void 0 : r.j, geometry: r === null || r === void 0 ? void 0 : r.geometry, summary: { ...r === null || r === void 0 ? void 0 : r.summary, kappas: undefined }, python: r === null || r === void 0 ? void 0 : r.python, rust: s.rust };
            case "spectrum": return { ...base, n: r === null || r === void 0 ? void 0 : r.n, spectrum: { ...r === null || r === void 0 ? void 0 : r.spectrum, p: (_p = (_o = r === null || r === void 0 ? void 0 : r.spectrum) === null || _o === void 0 ? void 0 : _o.p) === null || _p === void 0 ? void 0 : _p.slice(0, 512) }, python: r === null || r === void 0 ? void 0 : r.python, rust: s.rust };
            case "statistics": return { ...base, n: r === null || r === void 0 ? void 0 : r.n, stats: r === null || r === void 0 ? void 0 : r.stats, nist: r === null || r === void 0 ? void 0 : r.nist, python: r === null || r === void 0 ? void 0 : r.python, rust: s.rust };
            case "verify": return { generated: base.generated, summary: s.ver, records: (((_q = s.verRust) === null || _q === void 0 ? void 0 : _q.rows) || []).map((x) => ({ name: x.name, project: x.project, env: x.env, version: x.version, status: x.status, goOpen: x.goOpen, rustOpen: x.rustOpen, aadOK: x.aadOK, rustB: x.rustB })), kats: (_r = s.verRust) === null || _r === void 0 ? void 0 : _r.kats, mathRust: (_s = s.verRust) === null || _s === void 0 ? void 0 : _s.mathRust };
        }
        return base;
    }
    async runDemos() {
        // Demostraciones de Boneh (02-stream, p. 34 y 41) con datos de ejemplo, nunca con la bóveda.
        const d = this.state.demo;
        const enc = (t) => te.encode(t);
        const L = Math.max(d.m1.length, d.m2.length, 1);
        const k = rnd(L);
        const pad = (u) => { const o = new Uint8Array(L); o.set(u.subarray(0, L)); return o; };
        const m1 = pad(enc(d.m1)), m2 = pad(enc(d.m2));
        const x = (a, b) => a.map((v, i) => v ^ b[i]);
        const c1 = x(m1, k), c2 = x(m2, k), c12 = x(c1, c2), m12 = x(m1, m2);
        const recovered = td.decode(x(c12, m1)).replace(/\0+$/, "");
        const a1 = enc(d.amt), a2 = enc(d.amt2);
        const LL = Math.max(a1.length, a2.length);
        const k2 = rnd(LL);
        const pa1 = new Uint8Array(LL), pa2 = new Uint8Array(LL);
        pa1.set(a1);
        pa2.set(a2);
        const otp = x(pa1, k2);
        const p = x(pa1, pa2);
        const forged = td.decode(x(x(otp, p), k2)).replace(/\0+$/, "");
        // Lo mismo contra AES-256-GCM (Web Crypto, clave de demostración): el cambio se detecta.
        const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        const iv = rnd(12);
        const gcmCt = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, pa1));
        const tam = gcmCt.slice();
        for (let i = 0; i < LL; i++)
            tam[i] ^= p[i];
        let gcmRes = "";
        try {
            gcmRes = td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, tam));
        }
        catch (e) {
            gcmRes = "⊥";
        }
        this.setState({ demoRes: { c1: hex(c1), c2: hex(c2), c12: hex(c12), m12: hex(m12), same: hex(c12) === hex(m12), recovered, otp: hex(otp), forged, gcm: gcmRes } });
    }
    // ── piezas de UI ──
    renderVaultBar() {
        const v = this.state.vault;
        if (this.state.vaultLoading)
            return h("div", { className: "cev-vault loading" }, h("span", { className: "vs-spin dark" }), "Cargando bóveda…");
        if (!(v === null || v === void 0 ? void 0 : v.exists))
            return h("div", { className: "cev-vault empty" }, ic("lock", "small-icon"), h("div", null, h("b", null, "Aún no hay bóveda CEV"), h("small", null, "Elige abajo el código criptográfico que será la clave maestra K_M (recomendado: 256 bits, p. ej. «AES-256 Key»). Se guardará una copia propia de solo lectura.")));
        const m = v.master, cu = v.custody || {};
        const files = cu.files || [];
        const copy = files.find((f) => f.role === "copia inmutable");
        const src = files.find((f) => f.role === "origen");
        const kits = (cu.recovery || []).filter((k) => k.exists);
        return h("div", { className: "cev-vault-wrap" }, h("div", { className: "cev-vault" + (v.locked ? " locked" : "") }, h("span", { className: "cev-vault-ico" }, ic(v.locked ? "lock" : "shield", "small-icon")), h("div", { style: { minWidth: 0, flex: 1 } }, h("b", null, v.locked ? "Bóveda bloqueada" : `Bóveda abierta${v.unlockedBy ? " · " + v.unlockedBy : ""}`), h("small", { className: "truncate" }, `${m.variant} ${m.label} · K_M ${m.fp} · ${m.bytes * 8} bits · ${v.storePath}`)), h("span", { className: "cev-chip" }, `${(v.records || []).filter((r) => r.status === "active").length} activas · ${(v.records || []).length} versiones`), h("span", { className: "cev-chip " + (v.auditOK ? "ok" : "bad") }, v.auditOK ? `Auditoría ✓ ${v.auditCount}` : `Auditoría alterada (#${v.auditAt})`)), h("div", { className: "cev-master" }, h("span", { className: "cev-master-l" }, ic("key", "small-icon"), "Maestro"), copy ? h("code", { className: "truncate", title: copy.path }, copy.path) : h("code", null, m.removed ? "quitado del disco (abre con DPAPI o con el kit)" : "sin copia"), copy ? h("span", { className: "cev-chip " + (copy.ok ? "ok" : "bad") }, copy.ok ? (copy.readOnly ? "íntegra · solo lectura" : "íntegra") : copy.state) : null, h("span", { className: "cev-chip " + (cu.dpapiSealed ? "ok" : cu.dpapiAvailable ? "bad" : "dim") }, cu.dpapiSealed ? "DPAPI ✓" : cu.dpapiAvailable ? "DPAPI pendiente" : "DPAPI: solo Windows"), h("span", { className: "cev-chip " + (kits.length ? "ok" : "bad") }, kits.length ? `Kit de recuperación ✓ ${kits.length}` : "Sin kit de recuperación"), h("div", { className: "cev-master-btns" }, (copy === null || copy === void 0 ? void 0 : copy.ok) ? h("button", { className: "vs-btn", onClick: () => void api("/api/reveal", "POST", { path: copy.path }).then(() => this.toast("ok", "Carpeta del maestro abierta"), (e) => this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir")) }, ic("folder", "small-icon"), "Abrir carpeta") : null, h("button", { className: "vs-btn" + (this.state.custodyOpen ? " on" : ""), onClick: () => this.setState({ custodyOpen: !this.state.custodyOpen }) }, ic("shield", "small-icon"), "Custodia"), !v.locked ? h("button", { className: "vs-btn", onClick: () => void this.custodyAction({ action: "lock" }, "Bóveda bloqueada").then(() => this.setState({ masterValue: "" })) }, ic("lock", "small-icon"), "Bloquear") : null)), src && !src.ok ? h("div", { className: "vs-warn" }, ic("info", "small-icon"), `El archivo de origen ${src.path} cambió (${src.state}). No pasa nada: la bóveda se abre con ${m.removed ? (cu.dpapiSealed ? "DPAPI o con el kit de recuperación" : "el kit de recuperación") : "la copia inmutable" + (cu.dpapiSealed ? " y con DPAPI" : "")}.`) : null, copy && !copy.ok && !v.locked ? h("div", { className: "vs-error" }, ic("info", "small-icon"), `La copia del maestro ${copy.path} ${copy.state}. Crea un kit de recuperación ahora.`) : null, this.state.custodyOpen || (v.locked && kits.length) ? this.renderCustody(v, kits) : null);
    }
    renderCustody(v, kits) {
        const s = this.state, cu = v.custody || {};
        const st = passStrength(s.pass1);
        const kitFiles = this.props.app.state.files.filter(f => !f.dir && f.path.startsWith("codes/cev/recovery/"));
        return h("div", { className: "cev-custody" }, h("div", { className: "cev-cust-row" }, h("b", null, "1 · DPAPI de Windows"), h("p", null, cu.dpapiAvailable ? (cu.dpapiSealed ? "K_M está sellada para tu usuario de Windows: la bóveda se abre sin el archivo maestro y no se puede abrir copiando store.json a otro usuario o equipo." : "Se sellará K_M con DPAPI la próxima vez que la bóveda esté abierta.") : "No disponible en este sistema (solo Windows). La custodia se hace con el kit de recuperación.")), v.locked ? h("div", { className: "cev-cust-row" }, h("b", null, "Desbloquear con un kit de recuperación"), h("div", { className: "cev-cust-form" }, h("select", { className: "cev-select", value: s.kitFile, onChange: (e) => this.setState({ kitFile: e.target.value }), "aria-label": "Kit de recuperación" }, h("option", { value: "" }, "Elige el kit (codes/cev/recovery/…)"), kitFiles.map(f => h("option", { key: f.path, value: f.path }, f.name))), h("input", { className: "cev-input", type: "password", placeholder: "frase de paso", value: s.kitPass, onChange: (e) => this.setState({ kitPass: e.target.value }), "aria-label": "Frase de paso" }), h("button", { className: "vs-btn primary", disabled: !s.kitFile || !s.kitPass, onClick: () => void this.custodyAction({ action: "recovery-unlock", file: s.kitFile, passphrase: s.kitPass }, "Bóveda desbloqueada con el kit") }, ic("lock", "small-icon"), "Desbloquear"))) :
            h("div", { className: "cev-cust-row" }, h("b", null, "2 · Kit de recuperación (Argon2id + AES-256-GCM)"), h("p", null, `K_M cifrada con una frase de paso (Argon2id, 64 MiB). Guárdalo FUERA del equipo y no guardes la frase junto a él. ${kits.length ? `Tienes ${kits.length} kit(s).` : "Aún no tienes ninguno."}`), h("div", { className: "cev-cust-form" }, h("input", { className: "cev-input", type: "password", placeholder: "frase de paso (≥ 12 caracteres, mejor 4+ palabras)", value: s.pass1, onChange: (e) => this.setState({ pass1: e.target.value }), "aria-label": "Frase de paso" }), h("input", { className: "cev-input", type: "password", placeholder: "repite la frase", value: s.pass2, onChange: (e) => this.setState({ pass2: e.target.value }), "aria-label": "Repetir frase" }), h("button", { className: "vs-btn primary", disabled: s.pass1.length < 12 || s.pass1 !== s.pass2, onClick: () => void this.custodyAction({ action: "recovery-create", passphrase: s.pass1 }, "Kit de recuperación creado · carpeta abierta", true) }, ic("folder", "small-icon"), "Crear kit y abrir carpeta")), s.pass1 ? h("div", { className: "cev-meter" }, h("span", { style: { transform: `scaleX(${(st.score + 1) / 5})` } }), h("small", null, `Frase ${st.label}${s.pass2 && s.pass1 !== s.pass2 ? " · no coinciden" : ""}`)) : null), !v.locked ? h("div", { className: "cev-cust-row" }, h("b", null, "3 · Quitar el código maestro del disco"), h("p", null, "Borra la copia inmutable y el archivo de origen si aún contiene este maestro. Después la bóveda se abre con DPAPI (Windows) o con el kit. Requiere un kit de recuperación. Las copias de tu carpeta de cr in no se tocan."), h("div", { className: "cev-cust-form" }, h("input", { className: "cev-input", placeholder: "escribe QUITAR para confirmar", value: s.removeConfirm, onChange: (e) => this.setState({ removeConfirm: e.target.value }), "aria-label": "Confirmación" }), h("button", { className: "vs-btn danger", disabled: s.removeConfirm !== "QUITAR" || !kits.length, title: kits.length ? "" : "Crea antes un kit de recuperación", onClick: () => void this.custodyAction({ action: "remove-master", confirm: "QUITAR" }, "Maestro quitado del disco") }, ic("x", "small-icon"), "Quitar del disco"))) : null);
    }
    renderRecordPicker(label = "Variable") {
        var _a;
        const recs = ((_a = this.state.vault) === null || _a === void 0 ? void 0 : _a.records) || [];
        if (!recs.length)
            return h("div", { className: "cev-empty" }, ic("info", "small-icon"), "Aún no hay variables. Créalas con ", h("b", null, "CEV-Cipher"), ".");
        return h("div", { className: "eoc-row" }, h("label", null, label), h("select", { className: "cev-select", value: this.state.rec, onChange: (e) => this.setState({ rec: e.target.value, res: null }, () => void this.compute(false)), "aria-label": label }, recs.map((r) => h("option", { key: r.id, value: r.id }, `${r.name} · ${r.project}/${r.env} · v${r.version}${r.status === "retired" ? " (retirada)" : ""}`))));
    }
    renderSample() {
        const s = this.state;
        return [this.renderRecordPicker(), h("div", { className: "eoc-row", key: "n" }, h("label", null, "Muestra B"), segmented(CEV_SIZES, String(s.n), v => this.setState({ n: Number(v), jj: Math.min(s.jj, Number(v) - 1) }, () => void this.compute(false))))];
    }
    renderPoint(withDq) {
        const s = this.state;
        const inp = (arr, i, lbl) => h("span", { className: "dvc-param", key: arr + i }, lbl, h("input", { className: "eoc-n", type: "number", step: "any", value: s[arr][i], onChange: (e) => { const a = s[arr].slice(); a[i] = e.target.value; this.setState({ [arr]: a }, () => this.schedule()); } }));
        return [h("div", { className: "eoc-row", key: "q" }, h("label", null, "Punto q"), inp("pt", 0, "u ="), inp("pt", 1, "v ="), inp("pt", 2, "w =")),
            withDq ? h("div", { className: "eoc-row", key: "dq" }, h("label", null, "Paso dq"), inp("dq", 0, "du ="), inp("dq", 1, "dv ="), inp("dq", 2, "dw =")) : null];
    }
    renderJ() {
        const s = this.state, r = s.res;
        if (!r)
            return null;
        const b = hexBytes(r.b);
        return h("div", { className: "dvc-formula-head" }, h("span", null, `Byte j = ${r.j} · n`, h("sub", null, "j"), " = ", h("b", null, String(b[r.j])), ` · η`, h("sub", null, "j"), " = 16·n/255 = ", h("b", null, (16 * b[r.j] / 255).toFixed(6))), h("span", { className: "dvc-nav" }, h("input", { type: "range", min: 0, max: r.n - 1, value: s.jj, onChange: (e) => this.setState({ jj: Number(e.target.value) }, () => this.schedule()), "aria-label": "Índice j" })));
    }
    renderEngines(r) {
        var _a, _b, _c;
        const py = r === null || r === void 0 ? void 0 : r.python, ru = this.state.rust;
        if (!r)
            return null;
        const pill = (ok, txt) => h("span", { className: ok === true ? "on" : ok === false ? "bad" : "" }, txt);
        const rustErr = ru ? ((_b = (_a = ru.geoErr) !== null && _a !== void 0 ? _a : ru.specErr) !== null && _b !== void 0 ? _b : ru.statErr) : null;
        return h("div", { className: "dvc-agree cev-agree" }, pill(true, "Go · referencia"), ru ? (ru.error ? pill(false, "Rust ✗ " + ru.error) : pill(rustErr <= 1e-9, `Rust WASM ${rustErr <= 1e-9 ? "✓" : "✗"} Δrel ${sci(rustErr)}`)) : pill(null, "Rust …"), py ? (py.available ? pill(py.verified, `Python ${py.version} ${py.verified ? "✓" : "✗"}${py.maxRel ? " Δrel " + sci(py.maxRel) : ""}`) : pill(null, "Python n/d")) : null, ((_c = py === null || py === void 0 ? void 0 : py.checked) === null || _c === void 0 ? void 0 : _c.length) ? h("small", null, py.checked.join(" · ")) : null);
    }
    renderKey() {
        var _a;
        const s = this.state, k = s.keys, v = s.vault;
        if (!(v === null || v === void 0 ? void 0 : v.exists) || v.locked)
            return null;
        const kp = s.kp;
        const setKp = (f, val) => this.setState({ kp: { ...kp, [f]: val } }, () => this.schedule());
        return [h("section", { className: "vs-step", key: "k1" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Jerarquía de claves (HKDF-SHA256, RFC 5869)"), h("div", { className: "cev-eqs" }, h("div", { className: "cev-eq" }, h("b", null, "K_M"), " = HKDF-SHA256(código maestro, sal_bóveda, \"CEV/1|master\", 32)", h("code", null, `huella ${(k === null || k === void 0 ? void 0 : k.masterFp) || v.master.fp}`)), h("div", { className: "cev-eq" }, h("b", null, "K_i"), " = HKDF-SHA256(K_M, s_i, info_i ‖ purpose=cipher, 32)", h("code", null, "cifra la variable i")), h("div", { className: "cev-eq" }, h("b", null, "K_A,i"), " = HKDF-SHA256(K_M, s_i, info_i ‖ purpose=analysis, 32)", h("code", null, "solo para análisis: nunca descifra"))), v.master.bytes < 32 ? h("div", { className: "vs-warn" }, ic("info", "small-icon"), `El código maestro aporta ${v.master.bytes * 8} bits: por debajo de los 256 recomendados. HKDF no añade entropía.`) : null),
            h("section", { className: "vs-step", key: "k2" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "info_i canónico", h("small", null, "proyecto · entorno · variable · versión · propósito")), h("div", { className: "eoc-row" }, ...["project", "env", "name"].map(f => h("input", { key: f, className: "cev-input", value: kp[f], placeholder: f, onChange: (e) => setKp(f, e.target.value), "aria-label": f }))), (k === null || k === void 0 ? void 0 : k.preview) ? h("pre", { className: "dvc-header" }, `cipher   : ${k.preview.cipher}\nanalysis : ${k.preview.analysis}`) : null),
            h("section", { className: "vs-step", key: "k3" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Separación de claves", h("small", null, k ? `${k.count} claves derivadas` : "")), k ? h("div", { className: "dvc-check " + (k.unique ? "ok" : "fail") }, h("span", { className: "dvc-check-ico" }, ic(k.unique ? "check" : "x", "small-icon")), h("div", { style: { flex: 1 } }, h("strong", null, k.unique ? "Todas las claves son distintas" : "Hay claves repetidas"), h("small", null, "Cada variable, versión y propósito usa su propia clave: comprometer una no expone las demás.")), h("span", { className: "dvc-check-val" }, h("b", null, String(k.count)), h("em", null, k.unique ? "Correcto" : "Irregular"))) : null, ((_a = k === null || k === void 0 ? void 0 : k.keys) === null || _a === void 0 ? void 0 : _a.length) ? h("div", { className: "cev-table-wrap" }, h("table", { className: "dvc-table cev-table" }, h("thead", null, h("tr", null, ["Variable", "v", "Sal s_i", "huella K_i", "huella K_A", "✓"].map(x => h("th", { key: x }, x)))), h("tbody", null, k.keys.map((x) => h("tr", { key: x.id }, h("td", null, `${x.name} · ${x.project}/${x.env}`), h("td", null, x.version), h("td", null, x.salt.slice(0, 12) + "…"), h("td", null, x.fpCipher), h("td", null, x.fpAnalysis), h("td", null, x.fpMatch ? "✓" : "✗")))))) : this.renderRecordPicker(), (k === null || k === void 0 ? void 0 : k.python) ? this.pyLine(k.python) : null)];
    }
    pyLine(py) {
        var _a, _b;
        return h("div", { className: "eoc-verify " + (py.verified ? "ok" : ((_a = py.mismatch) === null || _a === void 0 ? void 0 : _a.length) ? "bad" : "na") }, ic(py.verified ? "check" : "info", "small-icon"), py.verified ? h("span", null, h("b", null, `Verificado por Go y Python ${py.version}`), " · " + (py.checked || []).join(" · ")) : ((_b = py.mismatch) === null || _b === void 0 ? void 0 : _b.length) ? h("span", null, h("b", null, "Go y Python no coinciden"), " en " + py.mismatch.join(", ")) : h("span", null, h("b", null, "Calculado con Go"), " · " + (py.error || "")));
    }
    renderCipher() {
        var _a, _b;
        const s = this.state, v = s.vault;
        if (!(v === null || v === void 0 ? void 0 : v.exists) || v.locked)
            return null;
        const f = s.form;
        const setF = (k, val) => this.setState({ form: { ...f, [k]: val } });
        const d = s.demoRes, dm = s.demo;
        return [h("section", { className: "vs-step", key: "c1" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Nueva variable o nueva versión", h("small", null, "(C_i, T_i) = AES-256-GCM.Enc(K_i, N_i, M_i, A_i)")), h("div", { className: "cev-form" }, h("input", { className: "cev-input", value: f.project, placeholder: "proyecto", onChange: (e) => setF("project", e.target.value.toLowerCase()), "aria-label": "Proyecto" }), h("input", { className: "cev-input", value: f.env, placeholder: "entorno", onChange: (e) => setF("env", e.target.value.toLowerCase()), "aria-label": "Entorno" }), h("input", { className: "cev-input mono", value: f.name, placeholder: "NOMBRE_VARIABLE", onChange: (e) => setF("name", e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_")), "aria-label": "Nombre" }), h("div", { className: "cev-secret" }, h("input", { className: "cev-input mono", type: s.showVal ? "text" : "password", value: f.value, placeholder: "valor secreto", autoComplete: "off", spellCheck: false, onChange: (e) => setF("value", e.target.value), "aria-label": "Valor" }), h("button", { className: "vs-copy", onClick: () => this.setState({ showVal: !s.showVal }), "aria-label": s.showVal ? "Ocultar" : "Mostrar" }, ic(s.showVal ? "x" : "search", "small-icon")))), h("small", { className: "cev-hint" }, "Si la variable ya existe en ese proyecto y entorno, se rota: la versión anterior queda retirada y la nueva usa sal, clave y nonce nuevos.")),
            h("section", { className: "vs-step", key: "c2" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Variables cifradas", h("small", null, `${(v.records || []).length} registros`)), (v.records || []).length ? h("div", { className: "cev-vars" }, (v.records || []).slice().reverse().map((r) => h("div", { key: r.id, className: "cev-var " + r.status }, h("div", { className: "cev-var-top" }, h("span", { className: "cev-var-name" }, r.name), h("span", { className: "cev-chip" }, `${r.project}/${r.env}`), h("span", { className: "cev-chip" }, `v${r.version}`), r.status === "retired" ? h("span", { className: "cev-chip dim" }, "retirada") : null, h("div", { className: "cev-var-btns" }, h("button", { className: "vs-btn", onClick: () => void this.revealVar(r.id) }, ic(s.revealed[r.id] != null ? "x" : "search", "small-icon"), s.revealed[r.id] != null ? "Ocultar" : "Revelar"), r.status === "active" ? h("button", { className: "vs-btn", onClick: () => this.setState({ form: { project: r.project, env: r.env, name: r.name, value: "" } }) }, ic("refresh", "small-icon"), "Rotar") : null, h("button", { className: "vs-btn", title: "Altera 1 bit del texto cifrado (en memoria) e intenta descifrar", onClick: () => void this.tamper(r.id) }, ic("flask", "small-icon"), "Alterar 1 bit"), r.status === "active" ? h("button", { className: "vs-btn", onClick: () => void this.retire(r.id) }, ic("x", "small-icon"), "Retirar") : null)), s.revealed[r.id] != null ? h("div", { className: "vs-kv" }, h("span", null, "Valor (M_i)"), h("code", { className: "cev-plain" }, s.revealed[r.id])) : null, s.tampered[r.id] ? h("div", { className: "vs-kv cev-bot" }, h("span", null, `Bit ${s.tampered[r.id].bit} alterado`), h("code", null, s.tampered[r.id].result)) : null, h("div", { className: "cev-var-meta" }, h("span", null, "N_i ", h("code", null, r.nonce)), h("span", null, "T_i ", h("code", null, r.tag)), h("span", null, `C_i ${r.ctLen} B`), h("span", null, "huella K_i ", h("code", null, r.keyFp)), h("span", { className: "truncate", title: r.aad }, "A_i ", h("code", null, r.aad)))))) : h("div", { className: "cev-empty" }, ic("info", "small-icon"), "Aún no hay variables cifradas.")),
            ((_b = (_a = s.projectVars) === null || _a === void 0 ? void 0 : _a.vars) === null || _b === void 0 ? void 0 : _b.length) ? h("section", { className: "vs-step", key: "cpv" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "!"), "Variables de proyecto sin cifrar", h("small", null, ".ocg-variables.json (texto plano)")), h("div", { className: "vs-warn" }, ic("info", "small-icon"), "Estas variables (creadas con «Crear variable de proyecto» o ocg variables) están en claro en el disco. Cífralas en la bóveda: se moverán al proyecto y entorno del formulario de arriba y se borrarán del archivo en claro."), h("div", { className: "cev-vars" }, s.projectVars.vars.map((pv) => h("div", { key: pv.name, className: "cev-var" }, h("div", { className: "cev-var-top" }, h("span", { className: "cev-var-name" }, pv.name), h("span", { className: "cev-chip dim" }, pv.preview), h("span", { className: "cev-chip" }, `${pv.length} B`), h("div", { className: "cev-var-btns" }, h("button", { className: "vs-btn primary", onClick: () => void this.migrateVar(pv.name) }, ic("lock", "small-icon"), `Cifrar en ${s.form.project}/${s.form.env}`))))))) : null,
            h("section", { className: "vs-step", key: "c3" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Por qué no un XOR casero", h("small", null, "Dan Boneh · Stream Ciphers, p. 34 y 41")), h("div", { className: "cev-demo" }, h("div", { className: "cev-demo-col" }, h("b", null, "Ataque 1 · two-time pad"), h("small", null, "C₁ = M₁ ⊕ S, C₂ = M₂ ⊕ S  ⇒  C₁ ⊕ C₂ = M₁ ⊕ M₂"), h("input", { className: "cev-input mono", value: dm.m1, onChange: (e) => this.setState({ demo: { ...dm, m1: e.target.value } }, () => void this.runDemos()), "aria-label": "M1" }), h("input", { className: "cev-input mono", value: dm.m2, onChange: (e) => this.setState({ demo: { ...dm, m2: e.target.value } }, () => void this.runDemos()), "aria-label": "M2" }), d ? [h("code", { key: "a" }, "C₁⊕C₂ = " + d.c12.slice(0, 40)), h("code", { key: "b" }, "M₁⊕M₂ = " + d.m12.slice(0, 40)), h("p", { key: "c", className: d.same ? "cev-bad" : "" }, d.same ? `Idénticos: la clave desaparece. Quien conozca M₁ obtiene M₂ = «${d.recovered}».` : "")] : null), h("div", { className: "cev-demo-col" }, h("b", null, "Ataque 2 · sin integridad"), h("small", null, "(M ⊕ k) ⊕ p  descifra a  M ⊕ p, sin que nadie lo note"), h("input", { className: "cev-input mono", value: dm.amt, onChange: (e) => this.setState({ demo: { ...dm, amt: e.target.value } }, () => void this.runDemos()), "aria-label": "Mensaje" }), h("input", { className: "cev-input mono", value: dm.amt2, onChange: (e) => this.setState({ demo: { ...dm, amt2: e.target.value } }, () => void this.runDemos()), "aria-label": "Mensaje del atacante" }), d ? [h("p", { key: "x", className: "cev-bad" }, `XOR: el receptor lee «${d.forged}» y lo da por bueno.`), h("p", { key: "g", className: "cev-good" }, `AES-256-GCM: mismo cambio → ${d.gcm === "⊥" ? "⊥ (rechazado)" : d.gcm}.`)] : null)), h("small", { className: "cev-hint" }, "Por eso CEV usa cifrado autenticado (AES-256-GCM) con un nonce único por clave y nunca un XOR propio. Demostración con datos de ejemplo, no con la bóveda."))];
    }
    async revealVar(id) {
        if (this.state.revealed[id] != null) {
            const r = { ...this.state.revealed };
            delete r[id];
            this.setState({ revealed: r });
            return;
        }
        try {
            const r = await this.cev({ action: "reveal", id });
            this.setState({ revealed: { ...this.state.revealed, [id]: r.value } });
            await this.refreshVault();
            setTimeout(() => { const x = { ...this.state.revealed }; delete x[id]; this.setState({ revealed: x }); }, 20000);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async tamper(id) { const bit = Math.floor(Math.random() * 64); try {
        const r = await this.cev({ action: "tamper", id, bit });
        this.setState({ tampered: { ...this.state.tampered, [id]: r } });
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    async retire(id) { try {
        const r = await this.cev({ action: "retire", id });
        this.setState({ vault: { ...this.state.vault, ...r } });
        this.toast("ok", "Variable retirada");
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    renderBasis() {
        var _a;
        const s = this.state, r = s.res;
        if (!((_a = this.state.vault) === null || _a === void 0 ? void 0 : _a.exists) || this.state.vault.locked)
            return null;
        const rows = [h("section", { className: "vs-step", key: "b1" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Secuencia B y punto de evaluación", h("small", null, "B = HMAC_{K_A}(A‖N‖C‖T)")), ...this.renderSample(), ...this.renderPoint(false))];
        if (!(r === null || r === void 0 ? void 0 : r.vectors))
            return rows;
        const g = r.geometry, b = hexBytes(r.b), j = r.j, q = r.q;
        const vec = [];
        for (let i = 0; i < r.vectors.u.length; i++)
            vec.push(r.vectors.u[i][0], r.vectors.u[i][2], r.vectors.v[i][1], r.vectors.v[i][2]);
        rows.push(h("section", { className: "vs-step", key: "b2" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Construcción vectorial", h("small", null, `${r.n} vectores`)), h("div", { className: "dvc-formula" }, this.renderJ(), h("div", { className: "dvc-eq" }, h("span", { className: "dvc-lhs", style: { borderColor: "#f0efec" } }, "r_j"), "=", h("code", null, `(2u, 4v, 16w + η_j·u·v) = (${sci(2 * q[0])}, ${sci(4 * q[1])}, ${sci(16 * q[2] + g.eta * q[0] * q[1])})`)), h("div", { className: "dvc-eq" }, h("span", { className: "dvc-lhs", style: { borderColor: DVC_U } }, "û_j"), "=", h("span", { className: "dvc-frac" }, h("span", null, `(2, 0, η·v)`), h("span", null, "√(4 + η²v²)")), "=", h("code", null, `(${g.u.map((x) => fmt6(x)).join(", ")})`)), h("div", { className: "dvc-eq" }, h("span", { className: "dvc-lhs", style: { borderColor: DVC_V } }, "v̂_j"), "=", h("span", { className: "dvc-frac" }, h("span", null, `(0, 4, η·u)`), h("span", null, "√(16 + η²u²)")), "=", h("code", null, `(${g.v.map((x) => fmt6(x)).join(", ")})`)), h("div", { className: "dvc-eq" }, h("span", { className: "dvc-lhs", style: { borderColor: "#f0efec" } }, "ŵ_j"), "=", h("code", null, "(0, 0, 1)")), h("div", { className: "dvc-geo" }, h("span", null, "∠(û,v̂) = ", h("b", null, g.angUV.toFixed(3) + "°")), h("span", null, "∠(û,ŵ) = ", h("b", null, g.angUW.toFixed(3) + "°")), h("span", null, "∠(v̂,ŵ) = ", h("b", null, g.angVW.toFixed(3) + "°")), h("span", null, "No son ortogonales en general: son direcciones tangentes normalizadas."))), h("div", { className: "dvc-grid2" }, h(DvcSpace, { vectors: vec, values: Array.from(b), sel: j, onSel: (i) => this.setState({ jj: i }, () => this.schedule()) }), h("div", { className: "dvc-side" }, h("span", { className: "cev-sub" }, "η_j = 16·n_j/255 (escala a [0, 16] para no concentrar los vectores)"), cevBars(r.vectors.eta, { label: i => `η${sub(i)}`, sel: j, onSel: i => this.setState({ jj: i }, () => this.schedule()), hover: s.hover2, setHover: x => this.setState({ hover2: x }), max: 16 }), h("pre", { className: "dvc-header cev-b" }, "B = " + r.b.slice(0, 192) + (r.b.length > 192 ? "…" : "")))), this.renderEngines(r), r.python ? this.pyLine(r.python) : null));
        return rows;
    }
    renderGeometry() {
        var _a;
        const s = this.state, r = s.res;
        if (!((_a = this.state.vault) === null || _a === void 0 ? void 0 : _a.exists) || this.state.vault.locked)
            return null;
        const rows = [h("section", { className: "vs-step", key: "g1" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Transformación r_j(u,v,w) = (2u, 4v, 16w + η_j·u·v)"), ...this.renderSample(), ...this.renderPoint(true))];
        if (!(r === null || r === void 0 ? void 0 : r.geometry))
            return rows;
        const g = r.geometry, sm = r.summary;
        const lapRows = [["x", "Δ_g(2u) = Δx", 0], ["y", "Δ_g(4v) = Δy", 0], ["z", "Δ_g(16w + ηuv) = Δz", 0], ["r2", "Δ_g |r|²", 6]];
        rows.push(h("section", { className: "vs-step", key: "g2" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Jacobiano y tensor métrico"), h("div", { className: "dvc-formula" }, this.renderJ(), h("div", { className: "cev-mats" }, cevMatrix(g.J, "J_j"), cevMatrix(g.g, "g_j = J_jᵀ J_j")), h("div", { className: "dvc-geo" }, h("span", null, "det J = ", h("b", null, sci(g.detJ)), Math.abs(g.detJ - 128) < 1e-9 ? " ✓ = 128" : " ✗"), h("span", null, "det g = ", h("b", null, sci(g.detG)), " = 128²"), h("span", null, "λ(g) = ", h("b", null, g.eig.map((x) => sci(x)).join(", "))), h("span", null, "κ₂(J) = σmax/σmin = ", h("b", null, sci(g.kappa))), h("span", null, "ds² = dqᵀ g dq = ", h("b", null, sci(g.ds2)), ` · |J·dq|² = ${sci(g.jdq2)}`))), h("div", { className: "dvc-checks" }, lapRows.map(([k, l, want]) => {
            const val = g.laplace[k];
            const err = Math.abs(val - want);
            return h("div", { key: k, className: "dvc-check " + (err < 1e-5 ? "ok" : "fail") }, h("span", { className: "dvc-check-ico" }, ic(err < 1e-5 ? "check" : "x", "small-icon")), h("div", { style: { flex: 1 } }, h("strong", null, l), h("small", null, `Laplace-Beltrami: (1/√det g) Σ ∂_a(√det g · g^{ab} ∂_b f) · esperado ${want} (laplaciano euclídeo)`)), h("span", { className: "dvc-check-val" }, h("b", null, sci(val)), h("em", null, `error ${sci(err)}`)));
        })), h("div", { className: "eoc-tiles" }, h("div", { className: "eoc-tile" }, h("span", null, "κ₂ en la muestra"), h("strong", { className: "dvc-small" }, `${sci(sm.kappaMin)} – ${sci(sm.kappaMax)}`), h("small", null, `media ${sci(sm.kappaMean)}`)), h("div", { className: "eoc-tile" + (sm.detJMaxErr < 1e-9 ? " good" : " bad") }, h("span", null, "máx |det J − 128|"), h("strong", null, sci(sm.detJMaxErr)), h("small", null, "en todos los j")), h("div", { className: "eoc-tile" + (sm.laplaceMaxErr < 1e-5 ? " good" : " bad") }, h("span", null, "máx error Δ_g"), h("strong", null, sci(sm.laplaceMaxErr)), h("small", null, "diferencias centrales h = 10⁻³"))), h("span", { className: "cev-sub" }, "κ₂(J_j) por byte de la muestra: cuanto mayor, más sensible a errores de entrada o redondeo"), cevBars(sm.kappas, { label: i => `κ${sub(i)}`, sel: r.j, onSel: i => this.setState({ jj: i }, () => this.schedule()), hover: s.hover2, setHover: x => this.setState({ hover2: x }) }), this.renderEngines(r), r.python ? this.pyLine(r.python) : null));
        return rows;
    }
    renderSpectrum() {
        var _a;
        const s = this.state, r = s.res;
        if (!((_a = this.state.vault) === null || _a === void 0 ? void 0 : _a.exists) || this.state.vault.locked)
            return null;
        const rows = [h("section", { className: "vs-step", key: "s1" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "z_j = e^{2πi·n_j/256}  ·  Z_k = Σ z_j e^{−2πi jk/N}  ·  P_k = |Z_k|²/N"), ...this.renderSample())];
        if (!(r === null || r === void 0 ? void 0 : r.spectrum))
            return rows;
        const sp = r.spectrum, b = hexBytes(r.b);
        const pts = Array.from(b.subarray(0, 2048)).map((n, i) => { const a = 2 * Math.PI * n / 256; return h("circle", { key: i, cx: 60 + 50 * Math.cos(a), cy: 60 - 50 * Math.sin(a), r: 1.8, fill: "#f0efec", fillOpacity: 0.55 }); });
        rows.push(h("section", { className: "vs-step", key: "s2" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Espectro de potencia", h("small", null, `${sp.n} frecuencias`)), h("div", { className: "cev-spec" }, h("svg", { className: "cev-circle", viewBox: "0 0 120 120", role: "img", "aria-label": "Bytes como puntos del círculo unitario" }, h("circle", { cx: 60, cy: 60, r: 50, fill: "none", stroke: "rgba(255,255,255,.18)" }), h("line", { x1: 4, x2: 116, y1: 60, y2: 60, stroke: "rgba(255,255,255,.1)" }), h("line", { x1: 60, x2: 60, y1: 4, y2: 116, stroke: "rgba(255,255,255,.1)" }), pts), h("div", { style: { minWidth: 0, flex: 1 } }, cevBars(sp.p, { label: i => `P${sub(i)}`, band: sp.threshold, hover: s.hover2, setHover: x => this.setState({ hover2: x }) }))), h("div", { className: "eoc-tiles" }, h("div", { className: "eoc-tile" + (Math.abs(sp.sumP - sp.n) < 1e-6 * sp.n ? " good" : " bad") }, h("span", null, "Parseval Σ P_k"), h("strong", null, h(RollNum, { value: sp.sumP, digits: 4 })), h("small", null, `= N = ${sp.n} (|z_j| = 1)`)), h("div", { className: "eoc-tile" }, h("span", null, "Media P_k (k ≥ 1)"), h("strong", null, h(RollNum, { value: sp.meanP, digits: 3 })), h("small", null, "≈ 1 con fases independientes")), h("div", { className: "eoc-tile" + (sp.peaks ? " bad" : " good") }, h("span", null, "Pico máximo"), h("strong", null, h(RollNum, { value: sp.maxP, digits: 2 })), h("small", null, `k = ${sp.maxK} · umbral 95 % ${sp.threshold.toFixed(2)} · ${sp.peaks} pico(s)`))), h("p", { className: "vs-note eoc-note" }, ic("info", "small-icon"), "Un espectro aparentemente uniforme no demuestra que el generador sea criptográficamente seguro: solo descarta periodicidades evidentes."), this.renderEngines(r), r.python ? this.pyLine(r.python) : null));
        return rows;
    }
    renderStatistics() {
        var _a;
        const s = this.state, r = s.res;
        if (!((_a = this.state.vault) === null || _a === void 0 ? void 0 : _a.exists) || this.state.vault.locked)
            return null;
        const rows = [h("section", { className: "vs-step", key: "t1" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Distribución de la secuencia"), ...this.renderSample())];
        if (!(r === null || r === void 0 ? void 0 : r.stats))
            return rows;
        const st = r.stats, ni = r.nist;
        const max = Math.max(1, ...st.hist);
        rows.push(h("section", { className: "vs-step", key: "t2" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Teoría de la información y probabilidad", h("small", null, `N = ${st.n}`)), st.n <= 32 ? h("div", { className: "vs-warn" }, ic("info", "small-icon"), "Con solo 32 bytes la entropía empírica no puede superar 5 bits/símbolo aunque la fuente sea perfecta: usa 1 KB o 4 KB para pruebas estadísticas.") : null, h("div", { className: "eoc-tiles" }, h("div", { className: "eoc-tile" }, h("span", null, "Entropía de Shannon H"), h("strong", null, h(RollNum, { value: st.h, digits: 3 })), h("small", null, `bits/byte · máx. observable ${st.hMax.toFixed(2)}`)), h("div", { className: "eoc-tile" + (st.chi2Applicable ? (st.chi2 < 310.5 && st.chi2 > 205.4 ? " good" : " bad") : "") }, h("span", null, "χ² (255 g.l.)"), h("strong", null, h(RollNum, { value: st.chi2, digits: 1 })), h("small", null, st.chi2Applicable ? "intervalo 95 %: 205,4 – 310,5" : "orientativo: N < 1.280")), h("div", { className: "eoc-tile" + (ni.monobitP >= 0.01 ? " good" : " bad") }, h("span", null, "Frecuencia NIST"), h("strong", null, h(RollNum, { value: ni.monobitP, digits: 3 })), h("small", null, `p · unos ${(ni.onesRatio * 100).toFixed(1)} %`)), h("div", { className: "eoc-tile" + (ni.runsApplicable && ni.runsP >= 0.01 ? " good" : " bad") }, h("span", null, "Rachas NIST"), h("strong", null, ni.runsApplicable ? h(RollNum, { value: ni.runsP, digits: 3 }) : "—"), h("small", null, "p-valor (α = 0,01)")), h("div", { className: "eoc-tile" }, h("span", null, "Media de bytes"), h("strong", null, h(RollNum, { value: st.mean, digits: 2 })), h("small", null, "esperada 127,5")), h("div", { className: "eoc-tile" + (st.exceed <= Math.ceil(0.1 * st.rho.length) ? " good" : " bad") }, h("span", null, "Autocorrelación"), h("strong", null, `${st.exceed}/${st.rho.length}`), h("small", null, `retardos fuera de ±${st.band.toFixed(3)} (≈5 % esperado)`))), h("span", { className: "cev-sub" }, "ρ(ℓ) = R(ℓ)/R(0),  R(ℓ) = 1/(N−ℓ) Σ (n_j − n̄)(n_{j+ℓ} − n̄)  ·  banda 95 % = ±1,96/√N"), cevBars(st.rho, { label: i => `ρ(${i + 1})`, band: st.band, symmetric: true, hover: s.hover2, setHover: x => this.setState({ hover2: x }), max: Math.max(st.band * 2, ...st.rho.map(Math.abs)) }), h("div", { className: "eoc-hist" }, st.hist.map((c, i) => h("div", { key: i, className: "eoc-bar", title: `${i.toString(16).toUpperCase()}0–${i.toString(16).toUpperCase()}F: ${c}` }, h("span", { style: { transform: `scaleY(${c / max})` } }), h("i", null, i.toString(16).toUpperCase())))), this.renderEngines(r), r.python ? this.pyLine(r.python) : null));
        return rows;
    }
    renderVerify() {
        var _a, _b, _c, _d, _e;
        const s = this.state, v = s.ver, vr = s.verRust;
        if (!((_a = s.vault) === null || _a === void 0 ? void 0 : _a.exists) || s.vault.locked)
            return null;
        if (!v || !vr)
            return h("div", { className: "cev-vault loading" }, h("span", { className: "vs-spin dark" }), "Verificando la bóveda con Go, Rust (wazero), Web Crypto, Python y los vectores NIST…");
        const row = (ok, title, detail, val) => h("div", { className: "dvc-check " + (ok === null ? "warn" : ok ? "ok" : "fail"), key: title }, h("span", { className: "dvc-check-ico" }, ic(ok ? "check" : ok === null ? "info" : "x", "small-icon")), h("div", { style: { flex: 1, minWidth: 0 } }, h("strong", null, title), h("small", null, detail)), h("span", { className: "dvc-check-val" }, h("b", null, val), h("em", null, ok === null ? "Aviso" : ok ? "Correcto" : "Irregular")));
        const recs = vr.rows;
        const allTwo = recs.every((r) => r.goOpen && r.rustOpen && r.rustB);
        const kats = vr.kats || {};
        const cu = v.custody || {};
        const copy = (cu.files || []).find((f) => f.role === "copia inmutable");
        const kits = (cu.recovery || []).filter((k) => k.exists);
        const m = v.math, py = v.python;
        return [h("section", { className: "vs-step", key: "v1" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Integridad criptográfica", h("small", null, `${recs.length} registros`)), h("div", { className: "dvc-checks" }, row(true, "Clave maestra", "El código maestro reproduce la huella de K_M registrada.", v.masterFp), row(v.masterBytes >= 32 ? true : null, "Tamaño del código maestro", "Se recomiendan 256 bits; HKDF no añade entropía.", `${v.masterBytes * 8} bits`), row(recs.length ? allTwo : null, "AES-256-GCM en dos implementaciones independientes", "Cada registro se descifra y autentica con Go (crypto/cipher) y con Rust (RustCrypto aes-gcm) ejecutado dentro del servidor con wazero: las claves no salen del proceso.", recs.length ? `${recs.filter((r) => r.goOpen && r.rustOpen).length}/${recs.length}` : "—"), row(kats.wc && kats.rust, "Motores de esta ventana (vectores NIST)", "Web Crypto y Rust WebAssembly descifran el vector oficial GCM y rechazan su versión alterada, sin usar claves de la bóveda.", `${kats.wc ? "Web Crypto ✓" : "Web Crypto ✗"} · ${kats.rust ? "Rust ✓" : "Rust ✗"}`), row(copy ? copy.ok : (((_b = v.custody) === null || _b === void 0 ? void 0 : _b.removed) ? null : false), "Copia inmutable del maestro", "Copia propia de solo lectura en codes/cev/master/: regenerar el código del catálogo no bloquea la bóveda.", copy ? (copy.ok ? "íntegra" : copy.state) : "quitada del disco"), row(cu.dpapiAvailable ? cu.dpapiSealed : null, "Custodia DPAPI", cu.dpapiAvailable ? "K_M sellada para tu usuario de Windows." : "Solo en Windows; aquí se usa el kit de recuperación.", cu.dpapiAvailable ? (cu.dpapiSealed ? "sellada" : "pendiente") : "n/d"), row(kits.length > 0, "Kit de recuperación", "K_M cifrada con Argon2id(frase de paso): permite recuperar la bóveda si se pierde el maestro.", `${kits.length} kit(s)`), row(recs.every((r) => r.aadOK), "Metadatos autenticados (AAD)", "A_i coincide con proyecto, entorno, nombre y versión del registro.", `${recs.filter((r) => r.aadOK).length}/${recs.length}`), row(v.nonceReuse === 0, "Nonces únicos", "Ningún nonce se repite (Boneh p. 34: nunca reutilizar el flujo).", `${v.nonceReuse} repetidos`), row(v.keysUnique, "Separación de claves", "K_i y K_A distintas para cada variable, versión y propósito.", `${v.keyCount} claves`), row(recs.every((r) => r.rustB), "B = HMAC(K_A, A‖N‖C‖T)", "Go y Rust producen los mismos bytes de análisis.", `${recs.filter((r) => r.rustB).length}/${recs.length}`), row(v.auditOK, "Auditoría encadenada", "Cada entrada incluye el hash de la anterior: borrar o editar una rompe la cadena.", `${v.auditCount} entradas`)), recs.length ? h("div", { className: "cev-table-wrap" }, h("table", { className: "dvc-table cev-table" }, h("thead", null, h("tr", null, ["Variable", "v", "Go", "Rust (servidor)", "AAD", "B (Go = Rust)"].map(x => h("th", { key: x }, x)))), h("tbody", null, recs.map((r) => h("tr", { key: r.id }, h("td", null, `${r.name} · ${r.project}/${r.env}`), h("td", null, r.version), ...[r.goOpen, r.rustOpen, r.aadOK, r.rustB].map((x, i) => h("td", { key: i, className: x ? "" : "cev-bad" }, x ? "✓" : "✗"))))))) : null),
            m ? h("section", { className: "vs-step", key: "v2" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Consistencia matemática", h("small", null, `sobre ${m.record}, N = 256`)), h("div", { className: "dvc-checks" }, row(m.detJMaxErr < 1e-9, "det J_j = 128", "El jacobiano es no singular para todo j.", sci(m.detJMaxErr)), row(m.laplaceMaxErr < 1e-5, "Laplace-Beltrami", "Δ_g de las funciones coordenadas = 0 y de |r|² = 6.", sci(m.laplaceMaxErr)), row(m.parsevalErr < 1e-8 && ((_d = (_c = vr.mathRust) === null || _c === void 0 ? void 0 : _c.parseval) !== null && _d !== void 0 ? _d : 1) < 1e-8, "Identidad de Parseval (Go y Rust)", "Σ_k P_k = N.", `${sci(m.parsevalErr)} · ${((_e = vr.mathRust) === null || _e === void 0 ? void 0 : _e.parseval) != null ? sci(vr.mathRust.parseval) : "—"}`), row(m.h <= m.hMax + 1e-12, "Cota de entropía", "H ≤ log₂ min(256, N).", `${m.h.toFixed(3)} ≤ ${m.hMax.toFixed(3)}`), py ? row(py.available ? py.verified : null, "Verificador Python", py.available ? (py.checked || []).join(" · ") : (py.error || ""), py.available ? `Δrel ${sci(py.maxRel || 0)}` : "n/d") : null)) : null,
            h("section", { className: "vs-step", key: "v3" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Seguridad computacional"), h("div", { className: "cev-proof" }, h("code", null, "Adv_𝒜^IND-CPA(λ) ≤ negl(λ)"), h("p", null, "La confidencialidad e integridad de CEV se apoyan en la seguridad de AES-256-GCM, HMAC-SHA256 y HKDF-SHA256 (primitivas estándar), no en la complejidad de vectores, espectros o gráficos. Esta verificación comprueba configuración e integridad (claves separadas, nonces únicos, autenticación, auditoría); no es una demostración formal de seguridad."), h("small", null, "Las claves derivadas nunca salen del proceso local: la segunda implementación (Rust/RustCrypto) se ejecuta dentro del servidor con wazero y sus búferes se borran tras cada comprobación. K_M permanece en memoria solo mientras la bóveda está abierta (botón «Bloquear»).")))];
    }
    render() {
        var _a;
        const c = CEV_COPY[this.ctool], s = this.state, v = s.vault;
        const needMaster = !(v === null || v === void 0 ? void 0 : v.exists) || v.locked;
        const body = this.ctool === "key" ? this.renderKey() : this.ctool === "cipher" ? this.renderCipher() : this.ctool === "basis" ? this.renderBasis() : this.ctool === "geometry" ? this.renderGeometry() : this.ctool === "spectrum" ? this.renderSpectrum() : this.ctool === "statistics" ? this.renderStatistics() : this.renderVerify();
        const canSave = !needMaster && !s.busy && (this.ctool === "cipher" ? !!(s.form.name && s.form.value && s.form.project && s.form.env) : this.ctool === "key" ? !!s.keys : this.ctool === "verify" ? !!s.ver : !!s.res);
        const action = this.ctool === "cipher" ? "Cifrar, guardar y abrir carpeta" : "Guardar informe y abrir carpeta";
        return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !s.busy)
                this.close(); } }, h("section", { className: "vs-dialog eoc-dialog dvc-dialog" + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "cev-title" }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic(c.icon)), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "cev-title" }, h("span", { className: "eoc-tag" }, "CEV"), c.title), h("p", null, h("b", null, c.math), " · " + c.goal)), outboxBtn(this, "CEV", "CEV"), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))), h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · núcleo"), h("span", { className: "eoc-engine on" }, "Rust · WASM"), h("span", { className: "eoc-engine" + ((v === null || v === void 0 ? void 0 : v.python) ? (v.python.available ? " on" : " off") : "") }, ((_a = v === null || v === void 0 ? void 0 : v.python) === null || _a === void 0 ? void 0 : _a.available) ? `Python ${v.python.version}` : "Python"), h("span", { className: "eoc-engine on" }, "TypeScript · Web Crypto")), h("div", { className: "vs-body" }, this.renderVaultBar(), needMaster && !s.vaultLoading ? [this.renderSource(), s.src ? h("div", { className: "cev-unlock", key: "u" }, h("button", { className: "vs-btn primary", onClick: () => void this.createOrUnlock() }, ic((v === null || v === void 0 ? void 0 : v.exists) ? "lock" : "plus", "small-icon"), (v === null || v === void 0 ? void 0 : v.exists) ? "Desbloquear la bóveda con este código" : "Crear la bóveda con este código maestro")) : null] : null, body, s.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.error) : null, this.renderSaved()), h("footer", { className: "vs-foot" }, h("div", { className: "vs-action" }, h("span", { className: "vs-action-note" }, needMaster ? "Primero crea o desbloquea la bóveda." : this.ctool === "cipher" ? "Cifra la variable en cev/store.json y la muestra en el Explorador." : "Guarda un informe .coffee (sin valores ni claves) en codes/cev/ y lo muestra en el Explorador."), h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !canSave, onClick: () => void this.compute(true) }, s.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), s.busy ? "Guardando…" : action)))), s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
    }
}
