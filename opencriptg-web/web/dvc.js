"use strict";
// ─── Menú DVC: Dynamic Vector Construction ───────────────────────────────────────────────
// û(n) = (a,0,n)/√(a²+n²) · v̂(n) = (0,b,n)/√(b²+n²) · ŵ = (0,0,1)   (canónico: a = 2, b = 4)
// Motores: Go (servidor, referencia) · Python (servidor, verificador) · Rust → WebAssembly ·
// C → WebAssembly · TypeScript (esta ventana). Todos usan solo ×, +, ÷ y √ IEEE-754 sin FMA, así
// que deben coincidir bit a bit; el Vector Consistency Analyzer lo comprueba.
// Diseño: Cult UI (lightboard, rolling-number, halo-segmented, code-block, border-beam-card) y
// animate-ui (Dialog/Tabs), adaptados sin dependencias. Gráficas según la guía dataviz: una serie
// = un tono; û/v̂ con color validado (#3987e5 / #d95926, CVD ΔE ≥ 26) + forma distinta + leyenda.
const DVC_COPY = {
    construct: { title: "Dynamic vector construction by basis", desc: "Convierte cada fragmento nᵢ del código en los vectores û(nᵢ), v̂(nᵢ), ŵ: secuencia dinámica, geometría 3D y estructura verificable (Merkle).", icon: "layers", action: "Guardar construcción vectorial" },
    analysis: { title: "Cryptographic Basis Analysis & Mapping", desc: "Mapea el código a una secuencia numérica, elige la base adecuada, detecta irregularidades de la transformación y comprueba su consistencia.", icon: "chart", action: "Guardar análisis de base" },
    fingerprint: { title: "Vector Fingerprint Protocol", desc: "Identificador reproducible DVC-FP/1 de la representación vectorial y sus metadatos, respaldado por SHA-256 y raíz de Merkle.", icon: "hash", action: "Guardar huella vectorial" },
    consistency: { title: "Vector Consistency Analyzer", desc: "Ejecuta los cinco motores (Go, Python, Rust, C, TypeScript), compara bit a bit y detecta errores de precisión, versiones incompatibles o transformaciones inconsistentes.", icon: "shield", action: "Guardar informe de consistencia" },
};
const DVC_SEGS = [["byte", "Bytes · 8 b"], ["nibble", "Nibbles · 4 b"], ["word16", "16 bits"], ["word32", "32 bits"]];
const DVC_U = "#3987e5", DVC_V = "#d95926";
// ── Motores en el navegador ──
function dvcTS(values, a, b) {
    const out = new Float64Array(values.length * 4);
    for (let i = 0; i < values.length; i++) {
        const n = values[i];
        const ra = Math.sqrt(a * a + n * n), rb = Math.sqrt(b * b + n * n);
        out[4 * i] = a / ra;
        out[4 * i + 1] = n / ra;
        out[4 * i + 2] = b / rb;
        out[4 * i + 3] = n / rb;
    }
    return out;
}
const wasmCache = {};
function loadWasm(name) {
    if (!wasmCache[name])
        wasmCache[name] = fetch(ocgUrl(`/dvc/${name}.wasm`), { cache: "force-cache" }).then(r => { if (!r.ok)
            throw new Error(`${name}.wasm no disponible (HTTP ${r.status})`); return r.arrayBuffer(); })
            .then(buf => WebAssembly.instantiate(buf, {})).then(m => m.instance.exports);
    return wasmCache[name];
}
async function dvcRust(values, a, b, single) {
    const x = await loadWasm("dvc_rust");
    const n = values.length;
    const pIn = x.dvc_alloc(n), pOut = x.dvc_alloc(4 * n);
    try {
        new Float64Array(x.memory.buffer, pIn, n).set(values);
        const rc = x.dvc_compute(pIn, n, a, b, single ? 1 : 0, pOut);
        if (rc !== 0)
            throw new Error(`Rust devolvió el código de error ${rc}`);
        return new Float64Array(new Float64Array(x.memory.buffer, pOut, 4 * n));
    }
    finally {
        x.dvc_free(pIn, n);
        x.dvc_free(pOut, 4 * n);
    }
}
async function dvcC(values, a, b, single) {
    const x = await loadWasm("dvc_c");
    const n = values.length;
    if (n > x.dvc_max())
        throw new Error("demasiados valores para el motor C");
    new Float64Array(x.memory.buffer, x.dvc_in(), n).set(values);
    const rc = x.dvc_compute(n, a, b, single ? 1 : 0);
    if (rc !== 0)
        throw new Error(`C devolvió el código de error ${rc}`);
    return new Float64Array(new Float64Array(x.memory.buffer, x.dvc_out(), 4 * n));
}
// ── Protocolo DVC-FP/1 en TypeScript (debe dar los mismos bytes que Go y Python) ──
const dvcQ = (x) => x < 0 ? -Math.floor(-x * 1e12 + 0.5) : Math.floor(x * 1e12 + 0.5);
const dvcM = (x) => Math.floor(x * 1e6 + 0.5);
async function sha256(u) { return new Uint8Array(await crypto.subtle.digest("SHA-256", u)); }
function b32(u) { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, val = 0, s = ""; for (const x of u) {
    val = (val << 8) | x;
    bits += 8;
    while (bits >= 5) {
        s += A[(val >>> (bits - 5)) & 31];
        bits -= 5;
    }
} if (bits)
    s += A[(val << (5 - bits)) & 31]; return s; }
async function dvcFingerprint(src, seg, a, b, values, vec) {
    const hd = te.encode(`DVC-FP/1\nseg=${seg}\na=${dvcM(a)}\nb=${dvcM(b)}\ncount=${values.length}\nsrc=${hex(await sha256(src))}\n`);
    const recs = new Uint8Array(44 * values.length);
    const dv = new DataView(recs.buffer);
    for (let i = 0; i < values.length; i++) {
        const o = 44 * i;
        dv.setUint32(o, i);
        dv.setBigUint64(o + 4, BigInt(values[i]));
        for (let k = 0; k < 4; k++)
            dv.setBigInt64(o + 12 + 8 * k, BigInt(dvcQ(vec[4 * i + k])));
    }
    const sum = await sha256(concat([hd, recs]));
    const ex = new Uint8Array(8 * vec.length);
    const ev = new DataView(ex.buffer);
    vec.forEach((x, i) => ev.setFloat64(8 * i, x));
    const exact = hex(await sha256(concat([te.encode("DVC-EXACT/1"), ex])));
    let level = await Promise.all(values.map((_, i) => sha256(concat([new Uint8Array([0]), recs.subarray(44 * i, 44 * i + 44)]))));
    while (level.length > 1) {
        const next = [];
        for (let i = 0; i < level.length; i += 2)
            next.push(i + 1 === level.length ? Promise.resolve(level[i]) : sha256(concat([new Uint8Array([1]), level[i], level[i + 1]])));
        level = await Promise.all(next);
    }
    const id = "DVC1-" + (b32(sum.subarray(0, 15)).match(/.{1,4}/g) || []).join("-");
    return { id, sha256: hex(sum), exact, merkle: hex(level[0] || await sha256(new Uint8Array(0))) };
}
function hexBytes(h) { const u = new Uint8Array(h.length / 2); for (let i = 0; i < u.length; i++)
    u[i] = parseInt(h.substr(2 * i, 2), 16); return u; }
function ulpDiff(x, y) { const b = new DataView(new ArrayBuffer(16)); b.setFloat64(0, x); b.setFloat64(8, y); const d = b.getBigInt64(0) - b.getBigInt64(8); return d < BigInt(0) ? -d : d; }
function compareVec(ref, v) {
    let maxAbs = 0, maxUlp = BigInt(0), same = 0, first = -1;
    for (let i = 0; i < ref.length; i++) {
        const d = Math.abs(ref[i] - v[i]);
        if (d > maxAbs)
            maxAbs = d;
        const u = ulpDiff(ref[i], v[i]);
        if (u > maxUlp)
            maxUlp = u;
        if (u === BigInt(0))
            same++;
        else if (first < 0)
            first = i;
    }
    return { maxAbs, maxUlp: Number(maxUlp), identical: same === ref.length, firstDiff: first };
}
const fmt6 = (x) => (Math.round(x * 1e6) / 1e6).toLocaleString("es", { minimumFractionDigits: 6, maximumFractionDigits: 6 });
// ── Vista 3D (canvas, proyección en perspectiva, arrastrar para girar) ──
class DvcSpace extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { tip: null };
        this.cv = null;
        this.yaw = -0.7;
        this.pitch = 0.42;
        this.drag = null;
        this.raf = 0;
        this.auto = true;
        this.pts = [];
        this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        this.loop = () => { if (this.auto && !this.reduced && !document.hidden)
            this.yaw += 0.0035; this.paint(); this.raf = requestAnimationFrame(this.loop); };
        this.paint = () => {
            const c = this.cv;
            if (!c)
                return;
            const r = c.getBoundingClientRect();
            if (!r.width)
                return;
            const dpr = Math.min(2, window.devicePixelRatio || 1), W = r.width, H = r.height;
            if (c.width !== Math.round(W * dpr)) {
                c.width = Math.round(W * dpr);
                c.height = Math.round(H * dpr);
            }
            const g = c.getContext("2d");
            if (!g)
                return;
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
            g.clearRect(0, 0, W, H);
            const P = (x, y, z) => this.proj(x, y, z, W, H);
            const line = (pts, col, w = 1) => { g.beginPath(); pts.forEach((p, i) => { const q = P(p[0], p[1], p[2]); i ? g.lineTo(q.X, q.Y) : g.moveTo(q.X, q.Y); }); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
            // Esfera unidad (círculos máximos) y ejes
            const circ = (f) => line(Array.from({ length: 73 }, (_, i) => f(i / 72 * 2 * Math.PI)), "rgba(255,255,255,0.07)");
            circ(t => [Math.cos(t), Math.sin(t), 0]);
            circ(t => [Math.cos(t), 0, Math.sin(t)]);
            circ(t => [0, Math.cos(t), Math.sin(t)]);
            // Cuarto de círculo donde viven û (plano xz) y v̂ (plano yz)
            line(Array.from({ length: 31 }, (_, i) => { const t = i / 30 * Math.PI / 2; return [Math.cos(t), 0, Math.sin(t)]; }), "rgba(57,135,229,0.35)", 1.5);
            line(Array.from({ length: 31 }, (_, i) => { const t = i / 30 * Math.PI / 2; return [0, Math.cos(t), Math.sin(t)]; }), "rgba(217,89,38,0.35)", 1.5);
            const axis = (v, label) => { line([[0, 0, 0], v], "rgba(255,255,255,0.28)"); const q = P(v[0] * 1.08, v[1] * 1.08, v[2] * 1.08); g.fillStyle = "#8d9096"; g.font = "11px Cascadia Code, Consolas, monospace"; g.fillText(label, q.X - 3, q.Y + 4); };
            axis([1.15, 0, 0], "x");
            axis([0, 1.15, 0], "y");
            axis([0, 0, 1.15], "z");
            const vec = this.props.vectors || [];
            const N = vec.length / 4;
            const sel = this.props.sel;
            const big = N <= 256;
            this.pts = [];
            const stride = Math.max(1, Math.ceil(N / 2048));
            for (let i = 0; i < N; i += stride) {
                const u = P(vec[4 * i], 0, vec[4 * i + 1]), v = P(0, vec[4 * i + 2], vec[4 * i + 3]);
                this.pts.push({ i, X: u.X, Y: u.Y, k: "u" }, { i, X: v.X, Y: v.Y, k: "v" });
                const ru = big ? 4 : 2.2;
                g.fillStyle = DVC_U;
                g.beginPath();
                g.arc(u.X, u.Y, ru, 0, 7);
                g.fill();
                g.fillStyle = DVC_V;
                g.fillRect(v.X - ru, v.Y - ru, 2 * ru, 2 * ru);
            }
            if (sel != null && sel < N) {
                const arrow = (x, y, z, col, label) => {
                    const o = P(0, 0, 0), q = P(x, y, z);
                    g.strokeStyle = col;
                    g.lineWidth = 2.2;
                    g.beginPath();
                    g.moveTo(o.X, o.Y);
                    g.lineTo(q.X, q.Y);
                    g.stroke();
                    const ang = Math.atan2(q.Y - o.Y, q.X - o.X);
                    g.fillStyle = col;
                    g.beginPath();
                    g.moveTo(q.X, q.Y);
                    g.lineTo(q.X - 9 * Math.cos(ang - 0.4), q.Y - 9 * Math.sin(ang - 0.4));
                    g.lineTo(q.X - 9 * Math.cos(ang + 0.4), q.Y - 9 * Math.sin(ang + 0.4));
                    g.fill();
                    g.font = "600 12px Inter, Segoe UI, sans-serif";
                    g.fillStyle = "#f0efec";
                    g.fillText(label, q.X + 6, q.Y - 6);
                };
                arrow(0, 0, 1, "#f0efec", "ŵ");
                arrow(vec[4 * sel], 0, vec[4 * sel + 1], DVC_U, `û(n${sub(sel + 1)})`);
                arrow(0, vec[4 * sel + 2], vec[4 * sel + 3], DVC_V, `v̂(n${sub(sel + 1)})`);
                // Ring de superficie (2px) alrededor de los puntos seleccionados
                const u = P(vec[4 * sel], 0, vec[4 * sel + 1]);
                g.strokeStyle = "#07080a";
                g.lineWidth = 2;
                g.beginPath();
                g.arc(u.X, u.Y, 6, 0, 7);
                g.stroke();
            }
        };
        this.onDown = (e) => { this.drag = { x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch }; this.auto = false; };
        this.onMove = (e) => {
            if (this.drag) {
                this.yaw = this.drag.yaw + (e.clientX - this.drag.x) * 0.01;
                this.pitch = Math.max(-1.3, Math.min(1.3, this.drag.pitch + (e.clientY - this.drag.y) * 0.01));
                this.paint();
                return;
            }
            const r = this.cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
            let best = null, bd = 144;
            for (const p of this.pts) {
                const d = (p.X - mx) ** 2 + (p.Y - my) ** 2;
                if (d < bd) {
                    bd = d;
                    best = p;
                }
            }
            this.setState({ tip: best ? { ...best, mx, my } : null });
        };
        this.onUp = () => { this.drag = null; };
    }
    componentDidMount() { this.loop(); window.addEventListener("resize", this.paint); }
    componentDidUpdate() { this.paint(); }
    componentWillUnmount() { cancelAnimationFrame(this.raf); window.removeEventListener("resize", this.paint); }
    proj(x, y, z, W, H) {
        // Ejes de pantalla: X → derecha, Z (ŵ) → arriba, Y → profundidad.
        const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
        const x1 = x * cy - y * sy, y1 = x * sy + y * cy;
        const z2 = z * cp - y1 * sp, d = y1 * cp + z * sp;
        const s = Math.min(W, H) * 0.36, f = 3.2 / (3.2 + d);
        return { X: W / 2 + x1 * s * f, Y: H * 0.58 - z2 * s * f, d };
    }
    render() {
        const tip = this.state.tip;
        const vec = this.props.vectors;
        const vals = this.props.values || [];
        return h("div", { className: "dvc-space" }, h("canvas", { ref: (el) => { this.cv = el; }, role: "img", "aria-label": "Representación 3D de los vectores û y v̂ sobre la esfera unidad",
            onMouseDown: this.onDown, onMouseMove: this.onMove, onMouseUp: this.onUp, onMouseLeave: () => { this.onUp(); this.setState({ tip: null }); }, onClick: () => { var _a, _b; if (tip)
                (_b = (_a = this.props).onSel) === null || _b === void 0 ? void 0 : _b.call(_a, tip.i); }, onDoubleClick: () => { this.auto = true; } }), h("div", { className: "dvc-legend" }, h("span", null, h("i", { className: "dot", style: { background: DVC_U } }), "û(nᵢ) · plano xz"), h("span", null, h("i", { className: "sq", style: { background: DVC_V } }), "v̂(nᵢ) · plano yz"), h("span", null, h("i", { className: "ar" }), "ŵ = (0,0,1)")), h("small", { className: "dvc-hint" }, "Arrastra para girar · doble clic: giro automático · clic en un punto para seleccionarlo"), tip && vec ? h("div", { className: "dvc-tip", style: { left: Math.min(tip.mx + 14, 9999) + "px", top: tip.my + 14 + "px" } }, h("b", null, `${tip.k === "u" ? "û" : "v̂"}(n${sub(tip.i + 1)}) · n = ${vals[tip.i]}`), h("code", null, tip.k === "u" ? `(${fmt6(vec[4 * tip.i])}, 0, ${fmt6(vec[4 * tip.i + 1])})` : `(0, ${fmt6(vec[4 * tip.i + 2])}, ${fmt6(vec[4 * tip.i + 3])})`)) : null);
    }
}
function sub(n) { return String(n).split("").map(d => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]).join(""); }
// ── Gráfica de la secuencia (una serie, un tono; tooltip por barra) ──
function dvcSeries(p, metric, sel, onSel, hover, setHover) {
    const vals = p.values;
    const vec = p.vectors;
    const N = Math.min(vals.length, 256);
    const get = (i) => metric === "n" ? vals[i] : metric === "det" ? vec[4 * i] * vec[4 * i + 2] : Math.atan2(vec[4 * i], vec[4 * i + 1]) * 180 / Math.PI;
    const ys = Array.from({ length: N }, (_, i) => get(i));
    const max = Math.max(1e-12, ...ys);
    const W = 640, H = 120, bw = W / N;
    const unit = metric === "n" ? "" : metric === "det" ? "" : "°";
    return h("div", { className: "dvc-chart" }, h("svg", { viewBox: `0 0 ${W} ${H + 4}`, preserveAspectRatio: "none", role: "img", "aria-label": `Secuencia de ${N} valores` }, h("line", { x1: 0, x2: W, y1: H, y2: H, stroke: "rgba(255,255,255,.18)", strokeWidth: 1 }), ys.map((y, i) => {
        const hh = Math.max(1, (y / max) * (H - 6));
        const on = i === sel;
        return h("rect", { key: i, x: i * bw + (bw > 4 ? 1 : 0), y: H - hh, width: Math.max(0.6, bw - (bw > 4 ? 2 : 0)), height: hh, rx: bw > 6 ? 2 : 0,
            fill: on ? "#f0efec" : (hover === null || hover === void 0 ? void 0 : hover.i) === i ? "#c3c2b7" : "rgba(195,194,183,.55)", onMouseEnter: () => setHover({ i, y }), onMouseLeave: () => setHover(null), onClick: () => onSel(i) });
    })), h("div", { className: "dvc-chart-foot" }, hover ? h("span", null, h("b", null, `n${sub(hover.i + 1)}`), ` = ${metric === "n" ? hover.y : fmt6(hover.y) + unit}`) : h("span", null, vals.length > 256 ? `primeros 256 de ${vals.length} valores` : `${vals.length} valores`), h("span", null, `máx ${metric === "n" ? max : fmt6(max) + unit}`)));
}
class DvcStudio extends EocStudio {
    constructor(props) {
        super(props);
        this.state = { ...this.state, seg: "byte", basis: "canonical", ca: "2", cb: "4", sel: 0, metric: "n", chartHover: null, fpTab: "gen", tsfp: null, engines: null, running: false, single: false, verifyFile: "", verifyRes: null, cmpA: "", cmpB: "", cmpRes: null };
    }
    get dtool() { return this.props.tool; }
    toolIcon() { return DVC_COPY[this.dtool].icon; }
    request(save) {
        const s = this.state, src = s.src;
        return { tool: this.dtool, value: src.value, codeId: src.codeId, label: src.label, sourceFile: src.file, seg: s.seg, basis: s.basis, a: Number(s.ca), b: Number(s.cb), save, report: save && this.dtool === "consistency" && s.engines ? this.reportJSON() : undefined };
    }
    async compute(save) {
        if (!this.state.src)
            return;
        const my = ++this.seq;
        if (save)
            this.setState({ busy: true });
        try {
            const r = await api("/api/dvc", "POST", this.request(save));
            if (my !== this.seq && !save)
                return;
            const patch = { preview: r, error: "", busy: false, sel: Math.min(this.state.sel, r.values.length - 1) };
            if (save && r.saved) {
                patch.saved = r.saved;
                await this.props.app.refreshFiles();
                try {
                    await revealSavedFile(r.saved.path, r.saved.external);
                    this.toast("ok", "Guardado · carpeta abierta con el archivo seleccionado");
                }
                catch (e) {
                    this.toast("err", `Guardado en ${r.saved.external || r.saved.path}, pero no se pudo abrir la carpeta: ${(e === null || e === void 0 ? void 0 : e.message) || e}`);
                }
            }
            this.setState(patch, () => { if (!save) {
                if (this.dtool === "fingerprint")
                    void this.tsFingerprint();
                if (this.dtool === "consistency")
                    void this.runEngines();
            } });
        }
        catch (e) {
            this.setState({ error: (e === null || e === void 0 ? void 0 : e.message) || String(e), busy: false });
            if (save)
                this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async tsFingerprint() {
        const p = this.state.preview;
        if (!p)
            return;
        const fp = await dvcFingerprint(hexBytes(p.src), this.state.seg, p.a, p.b, p.values, dvcTS(p.values, p.a, p.b));
        this.setState({ tsfp: fp });
    }
    async runEngines() {
        const p = this.state.preview;
        if (!p || this.state.running)
            return;
        this.setState({ running: true });
        const src = hexBytes(p.src), ref = p.vectors, single = this.state.single;
        const rows = [{ engine: "Go", lang: "Go", runtime: "Servidor local · referencia", ms: p.goMicros / 1000, id: p.fingerprint.id, exact: p.fingerprint.exact, merkle: p.fingerprint.merkle, maxAbs: 0, maxUlp: 0, identical: true, status: "ref" }];
        const py = p.python;
        rows.push(py.available ? { engine: "Python", lang: "Python " + py.version, runtime: "Servidor local · verificador", ms: null, id: py.id, exact: py.exact, merkle: py.merkle, identical: py.exact === p.fingerprint.exact, maxAbs: null, maxUlp: null, status: py.verified ? "ok" : "fail", note: py.mismatch }
            : { engine: "Python", lang: "Python", runtime: "No instalado", status: "na", note: py.error });
        const run = async (engine, lang, runtime, f) => {
            try {
                const t = performance.now();
                let v = await f();
                const ms = performance.now() - t;
                // Repetición: el mismo motor dos veces debe dar los mismos bits (determinismo).
                const v2 = await f();
                const det = compareVec(v, v2).identical;
                const c = compareVec(ref, v);
                const fp = await dvcFingerprint(src, this.state.seg, p.a, p.b, p.values, v);
                // Clasificación: idéntico · error de precisión (< 10⁻¹² o compatible con float32) · inconsistente.
                const precision = fp.id === p.fingerprint.id || c.maxAbs < 1e-5;
                const status = c.identical && det ? "ok" : !det ? "fail" : precision ? "warn" : "fail";
                const note = !det ? "no determinista: dos ejecuciones del mismo motor dieron bits distintos"
                    : c.identical ? "" : fp.id === p.fingerprint.id ? `error de precisión por debajo de 10⁻¹² (${c.maxUlp} ulp); la huella DVC-FP/1 coincide, la exacta no`
                        : c.maxAbs < 1e-5 ? `error de precisión: Δmáx ${c.maxAbs.toExponential(2)} (${c.maxUlp} ulp), típico de precisión simple (float32); huellas distintas`
                            : `transformación inconsistente: difiere desde la componente ${c.firstDiff} (Δmáx ${c.maxAbs.toExponential(2)})`;
                rows.push({ engine, lang, runtime, ms, ...fp, ...c, deterministic: det, status, note });
            }
            catch (e) {
                rows.push({ engine, lang, runtime, status: "fail", note: (e === null || e === void 0 ? void 0 : e.message) || String(e) });
            }
        };
        await run("Rust", "Rust → WebAssembly", single ? "Ventana · f32 forzado" : "Ventana · WebAssembly", () => dvcRust(p.values, p.a, p.b, single));
        await run("C", "C99 → WebAssembly", single ? "Ventana · float forzado" : "Ventana · WebAssembly", () => dvcC(p.values, p.a, p.b, single));
        await run("TypeScript", "TypeScript → JS", "Ventana · motor JS", () => dvcTS(p.values, p.a, p.b));
        this.setState({ engines: rows, running: false });
    }
    reportJSON() {
        return (this.state.engines || []).map((r) => { var _a, _b; return ({ engine: r.engine, lang: r.lang, runtime: r.runtime, status: r.status, fingerprint: r.id || null, exact: r.exact || null, maxAbs: (_a = r.maxAbs) !== null && _a !== void 0 ? _a : null, maxUlp: (_b = r.maxUlp) !== null && _b !== void 0 ? _b : null, identical: !!r.identical, note: r.note || "" }); });
    }
    async readDvcFile(path) { const r = await api("/api/read?path=" + encodeURIComponent(path)); return parseCoffeeCode(String(r.text)).fields; }
    async verifyFingerprint() {
        const path = this.state.verifyFile;
        if (!path)
            return;
        this.setState({ verifyRes: { loading: true } });
        try {
            const f = await this.readDvcFile(path);
            const rawNum = async () => { const t = String((await api("/api/read?path=" + encodeURIComponent(path))).text); const g = (k) => { const m = new RegExp("^\\s{2}" + k + ":\\s*([0-9.eE+-]+)\\s*$", "m").exec(t); return m ? Number(m[1]) : NaN; }; return { a: g("a"), b: g("b") }; };
            if (!f.source || !f.fingerprint)
                throw new Error("El archivo no es un registro DVC (falta source o fingerprint).");
            const ab = await rawNum();
            const r = await api("/api/dvc", "POST", { tool: "fingerprint", value: f.source, codeId: f.id || "", label: f.name || "", seg: f.seg, basis: "custom", a: ab.a, b: ab.b, save: false });
            const rows = [["Protocolo", f.protocol || "?", r.fingerprint.protocol], ["Huella DVC-FP/1", f.fingerprint, r.fingerprint.id], ["Huella exacta", f.fingerprintExact, r.fingerprint.exact], ["Raíz de Merkle", f.merkleRoot, r.fingerprint.merkle], ["SHA-256 de la entrada", f.srcHash, r.fingerprint.srcHash]].map(([k, a, b]) => ({ k, saved: a, now: b, ok: a === b }));
            const proto = rows[0].ok;
            const all = rows.every(x => x.ok);
            this.setState({ verifyRes: { rows, verdict: all ? "Íntegro: la huella se reproduce exactamente" : !proto ? "Versión de protocolo incompatible" : rows[4].ok ? "La representación vectorial NO coincide con la registrada" : "Los datos de entrada cambiaron", ok: all, python: r.python } });
        }
        catch (e) {
            this.setState({ verifyRes: { error: (e === null || e === void 0 ? void 0 : e.message) || String(e) } });
        }
    }
    async compareRuns() {
        const { cmpA, cmpB } = this.state;
        if (!cmpA || !cmpB)
            return;
        this.setState({ cmpRes: { loading: true } });
        try {
            const [A, B] = await Promise.all([this.readDvcFile(cmpA), this.readDvcFile(cmpB)]);
            const rows = [["protocol", "Protocolo"], ["engineVersion", "Versión del motor"], ["srcHash", "Entrada (SHA-256)"], ["seg", "Segmentación"], ["basisMode", "Modo de base"], ["fingerprint", "Huella DVC-FP/1"], ["fingerprintExact", "Huella exacta"], ["merkleRoot", "Raíz de Merkle"]]
                .map(([k, l]) => { var _a, _b, _c, _d; return ({ k, l, a: (_a = A[k]) !== null && _a !== void 0 ? _a : "—", b: (_b = B[k]) !== null && _b !== void 0 ? _b : "—", ok: ((_c = A[k]) !== null && _c !== void 0 ? _c : "") === ((_d = B[k]) !== null && _d !== void 0 ? _d : "") }); });
            const eq = (k) => rows.find(r => r.k === k).ok;
            let verdict, cls;
            if (!eq("protocol") || !eq("engineVersion")) {
                verdict = "Versiones incompatibles: las ejecuciones usan protocolos o motores distintos";
                cls = "fail";
            }
            else if (!eq("srcHash")) {
                verdict = "Datos de entrada distintos: no son la misma ejecución";
                cls = "warn";
            }
            else if (!eq("seg") || !eq("basisMode")) {
                verdict = "Transformación inconsistente: misma entrada con parámetros distintos";
                cls = "fail";
            }
            else if (eq("fingerprint") && eq("fingerprintExact") && !eq("merkleRoot")) {
                verdict = "Integridad comprometida: la raíz de Merkle no corresponde a los vectores (registro alterado)";
                cls = "fail";
            }
            else if (eq("fingerprint") && !eq("fingerprintExact")) {
                verdict = "Error de precisión: los vectores difieren por debajo de 10⁻¹² (redondeo distinto)";
                cls = "warn";
            }
            else if (!eq("fingerprint")) {
                verdict = "Resultados inconsistentes con los mismos parámetros (cálculo alterado o base personalizada distinta)";
                cls = "fail";
            }
            else {
                verdict = "Consistentes: misma entrada, mismos parámetros y vectores idénticos bit a bit";
                cls = "ok";
            }
            this.setState({ cmpRes: { rows, verdict, cls } });
        }
        catch (e) {
            this.setState({ cmpRes: { error: (e === null || e === void 0 ? void 0 : e.message) || String(e) } });
        }
    }
    // ── piezas de UI ──
    renderControls(p) {
        const s = this.state;
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Secuencia y base", h("small", null, p ? `${p.values.length} valores nᵢ${p.padding ? ` · ${p.padding} B de relleno` : ""} · a = ${p.a} · b = ${p.b}` : "")), h("div", { className: "eoc-row" }, h("label", null, "Fragmentos nᵢ"), segmented(DVC_SEGS, s.seg, v => this.set({ seg: v }))), h("div", { className: "eoc-row" }, h("label", null, "Base"), segmented([["canonical", "Canónica (2, 4)"], ["adaptive", "Adaptativa"], ["custom", "Personalizada"]], s.basis, v => this.set({ basis: v }))), s.basis === "custom" ? h("div", { className: "eoc-row" }, h("label", null, "Parámetros"), h("span", { className: "dvc-param" }, "a =", h("input", { className: "eoc-n", type: "number", min: 0.000001, step: "any", value: s.ca, onChange: (e) => this.set({ ca: e.target.value }) })), h("span", { className: "dvc-param" }, "b =", h("input", { className: "eoc-n", type: "number", min: 0.000001, step: "any", value: s.cb, onChange: (e) => this.set({ cb: e.target.value }) }))) : null);
    }
    renderFormula(p) {
        const i = this.state.sel, n = p.values[i], v = p.vectors, a = p.a, b = p.b;
        const frac = (num, den) => h("span", { className: "dvc-frac" }, h("span", null, num), h("span", null, den));
        const row = (lhs, col, num, den, res) => h("div", { className: "dvc-eq" }, h("span", { className: "dvc-lhs", style: { borderColor: col } }, lhs), "=", frac(num, den), "=", h("code", null, res));
        return h("div", { className: "dvc-formula" }, h("div", { className: "dvc-formula-head" }, h("span", null, `Vector seleccionado n${sub(i + 1)} = `, h("b", null, String(n))), h("span", { className: "dvc-nav" }, h("button", { className: "eoc-op", onClick: () => this.setState({ sel: Math.max(0, i - 1) }), "aria-label": "Anterior" }, "‹"), h("input", { type: "range", min: 0, max: p.values.length - 1, value: i, onChange: (e) => this.setState({ sel: Number(e.target.value) }), "aria-label": "Índice i" }), h("button", { className: "eoc-op", onClick: () => this.setState({ sel: Math.min(p.values.length - 1, i + 1) }), "aria-label": "Siguiente" }, "›"))), row(`û(n${sub(i + 1)})`, DVC_U, `(${a}, 0, ${n})`, `√(${a}² + ${n}²)`, `(${fmt6(v[4 * i])}, 0, ${fmt6(v[4 * i + 1])})`), row(`v̂(n${sub(i + 1)})`, DVC_V, `(0, ${b}, ${n})`, `√(${b}² + ${n}²)`, `(0, ${fmt6(v[4 * i + 2])}, ${fmt6(v[4 * i + 3])})`), h("div", { className: "dvc-eq" }, h("span", { className: "dvc-lhs", style: { borderColor: "#f0efec" } }, "ŵ"), "=", h("code", null, "(0, 0, 1)")), h("div", { className: "dvc-geo" }, h("span", null, "û·v̂ = ", h("b", null, fmt6(v[4 * i + 1] * v[4 * i + 3]))), h("span", null, "∠(û, v̂) = ", h("b", null, (Math.acos(Math.min(1, v[4 * i + 1] * v[4 * i + 3])) * 180 / Math.PI).toFixed(3) + "°")), h("span", null, "det[û v̂ ŵ] = ", h("b", null, fmt6(v[4 * i] * v[4 * i + 2]))), h("span", null, "n = a·u_z/u_x = ", h("b", null, (a * v[4 * i + 1] / v[4 * i]).toFixed(9)))));
    }
    renderTable(p) {
        const N = Math.min(p.values.length, 200), v = p.vectors;
        return h("details", { className: "dvc-table-wrap" }, h("summary", null, `Tabla de vectores (${N}${p.values.length > N ? " de " + p.values.length : ""})`), h("div", { className: "dvc-table-scroll" }, h("table", { className: "dvc-table" }, h("thead", null, h("tr", null, ["i", "nᵢ", "û_x", "û_z", "v̂_y", "v̂_z", "det", "∠(û,ŵ)"].map(x => h("th", { key: x }, x)))), h("tbody", null, Array.from({ length: N }, (_, i) => h("tr", { key: i, className: i === this.state.sel ? "on" : "", onClick: () => this.setState({ sel: i }) }, h("td", null, i + 1), h("td", null, p.values[i]), h("td", null, fmt6(v[4 * i])), h("td", null, fmt6(v[4 * i + 1])), h("td", null, fmt6(v[4 * i + 2])), h("td", null, fmt6(v[4 * i + 3])), h("td", null, fmt6(v[4 * i] * v[4 * i + 2])), h("td", null, (Math.atan2(v[4 * i], v[4 * i + 1]) * 180 / Math.PI).toFixed(2) + "°")))))));
    }
    renderConstruct(p) {
        const s = this.state;
        const an = p.analysis;
        return [h("section", { className: "vs-step", key: "c3" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Construcción vectorial", h("small", null, `Merkle ${p.fingerprint.merkle.slice(0, 16)}…`)), this.renderFormula(p), h("div", { className: "dvc-grid2" }, h(DvcSpace, { vectors: p.vectors, values: p.values, sel: s.sel, onSel: (i) => this.setState({ sel: i }) }), h("div", { className: "dvc-side" }, segmented([["n", "nᵢ"], ["det", "det"], ["angle", "∠(û,ŵ)"]], s.metric, v => this.setState({ metric: v, chartHover: null })), dvcSeries(p, s.metric, s.sel, i => this.setState({ sel: i }), s.chartHover, x => this.setState({ chartHover: x })), h("div", { className: "eoc-tiles three" }, h("div", { className: "eoc-tile" }, h("span", null, "∠(û, v̂) medio"), h("strong", null, h(RollNum, { value: an.angleUVMean, digits: 2 }), "°"), h("small", null, "apertura media entre bases")), h("div", { className: "eoc-tile" }, h("span", null, "det mínimo"), h("strong", null, h(RollNum, { value: an.detMin, digits: 4 })), h("small", null, "volumen de [û v̂ ŵ]")), h("div", { className: "eoc-tile" }, h("span", null, "Centroide"), h("strong", { className: "dvc-small" }, an.centroid.map((x) => x.toFixed(3)).join(", ")), h("small", null, "dirección media normalizada"))))), this.renderTable(p))];
    }
    renderAnalysisTool(p) {
        const an = p.analysis;
        const s = this.state;
        const segBytes = { byte: 1, nibble: 0.5, word16: 2, word32: 4 };
        const w = segBytes[s.seg];
        const srcHex = p.src;
        const frag = (i) => s.seg === "nibble" ? srcHex[i] : srcHex.substr(i * 2 * w, 2 * w).padEnd(2 * w, "0");
        const icon = (st) => st === "ok" ? "check" : st === "warn" ? "info" : "x";
        const label = { ok: "Correcto", warn: "Advertencia", fail: "Irregular" };
        return [h("section", { className: "vs-step", key: "a3" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Mapeo código → secuencia", h("small", null, `${p.encoding} · ${srcHex.length / 2} bytes`)), h("div", { className: "dvc-map" }, Array.from({ length: Math.min(24, p.values.length) }, (_, i) => h("div", { key: i, className: "dvc-map-cell", style: { animationDelay: i * 25 + "ms" } }, h("code", null, frag(i)), h("i", null, "↓"), h("b", null, p.values[i]), h("small", null, `n${sub(i + 1)}`))), p.values.length > 24 ? h("div", { className: "dvc-map-cell more" }, `+${p.values.length - 24}`) : null), h("div", { className: "eoc-tiles" }, h("div", { className: "eoc-tile" }, h("span", null, "Rango"), h("strong", { className: "dvc-small" }, `${an.min} – ${an.max}`), h("small", null, `mediana ${an.median}`)), h("div", { className: "eoc-tile" }, h("span", null, "Valores distintos"), h("strong", null, h(RollNum, { value: an.distinct })), h("small", null, `de ${an.count}`)), h("div", { className: "eoc-tile" }, h("span", null, "Colapso hacia ŵ"), h("strong", null, h(RollNum, { value: an.collapseShare * 100, digits: 1 }), "%"), h("small", null, "vectores con ∠(û,ŵ) < 1°")))),
            h("section", { className: "vs-step", key: "a4" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Irregularidades y consistencia", h("small", null, an.verdict)), h("div", { className: "dvc-checks" }, an.checks.map((c) => h("div", { key: c.id, className: "dvc-check " + c.status }, h("span", { className: "dvc-check-ico" }, ic(icon(c.status), "small-icon")), h("div", { style: { minWidth: 0, flex: 1 } }, h("strong", null, c.label), h("small", null, c.detail)), h("span", { className: "dvc-check-val" }, h("b", null, c.value), h("em", null, label[c.status]))))), an.suggest === "adaptive" ? h("div", { className: "dvc-suggest" }, ic("spark", "small-icon"), h("span", null, h("b", null, "Base sugerida: adaptativa. "), `Con a = ${p.a} y valores hasta ${an.max}, el ${(an.collapseShare * 100).toFixed(0)} % de los vectores colapsa hacia ŵ. La base adaptativa escala a y b a la mediana de la secuencia.`), h("button", { className: "vs-btn primary", onClick: () => this.set({ basis: "adaptive" }) }, "Aplicar")) : null)];
    }
    renderFingerprint(p) {
        const s = this.state, fp = p.fingerprint, ts = s.tsfp, py = p.python;
        const tabs = segmented([["gen", "Generar huella"], ["verify", "Verificar registro"]], s.fpTab, v => this.setState({ fpTab: v }));
        if (s.fpTab === "verify") {
            const files = this.props.app.state.files.filter(f => !f.dir && f.path.startsWith("codes/dvc/"));
            const vr = s.verifyRes;
            return [h("section", { className: "vs-step", key: "f3" }, tabs, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Registro guardado", h("small", null, `${files.length} en codes/dvc/`)), h("div", { className: "dvc-pick" }, h("select", { value: s.verifyFile, onChange: (e) => this.setState({ verifyFile: e.target.value, verifyRes: null }), "aria-label": "Registro DVC" }, h("option", { value: "" }, files.length ? "Elige un registro .coffee de DVC" : "Aún no hay registros DVC guardados"), files.map(f => h("option", { key: f.path, value: f.path }, f.path.replace("codes/dvc/", "")))), h("button", { className: "vs-btn primary", disabled: !s.verifyFile, onClick: () => void this.verifyFingerprint() }, ic("shield", "small-icon"), "Verificar")), (vr === null || vr === void 0 ? void 0 : vr.error) ? h("div", { className: "vs-error" }, ic("info", "small-icon"), vr.error) : null, (vr === null || vr === void 0 ? void 0 : vr.rows) ? h("div", { className: "dvc-verify-box " + (vr.ok ? "ok" : "fail") }, h("div", { className: "dvc-verify-head" }, ic(vr.ok ? "check" : "x", "small-icon"), h("b", null, vr.verdict)), vr.rows.map((r) => h("div", { key: r.k, className: "vs-kv" }, h("span", null, r.k), h("code", { className: "truncate", title: `guardado: ${r.saved}\nahora: ${r.now}` }, r.ok ? r.now : `${r.saved} ≠ ${r.now}`), h("span", { className: "dvc-mini " + (r.ok ? "ok" : "fail") }, r.ok ? "✓ igual" : "✗ distinto")))) : null)];
        }
        const agree = (x) => x ? (x.id === fp.id && x.exact === fp.exact && x.merkle === fp.merkle) : null;
        return [h("section", { className: "vs-step", key: "f3" }, tabs, h("div", { className: "dvc-fp-card" }, h("span", { className: "vs-beam", "aria-hidden": "true" }), dvcSeal(fp.sha256, p.vectors), h("div", { style: { minWidth: 0, flex: 1 } }, h("span", { className: "dvc-fp-label" }, fp.protocol + " · identificador reproducible"), h("div", { className: "dvc-fp-id" }, fp.id), h("div", { className: "dvc-agree" }, h("span", { className: "on" }, "Go ✓"), h("span", { className: py.verified ? "on" : py.available ? "bad" : "" }, py.available ? `Python ${py.verified ? "✓" : "✗"}` : "Python n/d"), h("span", { className: agree(ts) ? "on" : ts ? "bad" : "" }, ts ? `TypeScript ${agree(ts) ? "✓" : "✗"}` : "TypeScript …"))), h("button", { className: "vs-copy", "aria-label": "Copiar huella", onClick: () => this.copyText(fp.id) }, ic(this.state.copied === "fp" ? "check" : "copy", "small-icon")))),
            h("section", { className: "vs-step", key: "f4" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Metadatos verificables"), h("div", { className: "eoc-parts" }, [["SHA-256 (huella completa)", fp.sha256], ["Huella exacta (bits IEEE-754)", fp.exact], ["Raíz de Merkle", fp.merkle], ["SHA-256 de la entrada", fp.srcHash]].map(([k, v]) => h("div", { key: k, className: "vs-kv" }, h("span", null, k), h("code", { className: "truncate", title: v }, v)))), h("pre", { className: "dvc-header" }, fp.header + "registro_i = u32(i) ‖ u64(nᵢ) ‖ i64(Q(û_x)) ‖ i64(Q(û_z)) ‖ i64(Q(v̂_y)) ‖ i64(Q(v̂_z))   ·   Q(x) = ⌊x·10¹² + ½⌋"))];
    }
    copyText(t) { var _a; (_a = navigator.clipboard) === null || _a === void 0 ? void 0 : _a.writeText(t).then(() => { this.setState({ copied: "fp" }); setTimeout(() => this.setState({ copied: "" }), 1400); }, () => this.toast("err", "No se pudo copiar")); }
    renderConsistency(p) {
        const s = this.state;
        const rows = s.engines || [];
        const files = this.props.app.state.files.filter(f => !f.dir && f.path.startsWith("codes/dvc/"));
        const st = { ok: "Idéntico", ref: "Referencia", warn: "Precisión", fail: "Inconsistente", na: "No disponible" };
        const okCount = rows.filter((r) => r.status === "ok" || r.status === "ref").length, total = rows.filter((r) => r.status !== "na").length;
        const cr = s.cmpRes;
        return [h("section", { className: "vs-step", key: "k3" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Cinco motores, cinco lenguajes", h("small", null, rows.length ? `${okCount}/${total} idénticos bit a bit` : "ejecutando…")), h("div", { className: "eoc-row" }, h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: s.single, onChange: (e) => this.setState({ single: e.target.checked }, () => void this.runEngines()) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Simular error de precisión (float32 en Rust y C)"), h("button", { className: "vs-btn", style: { marginLeft: "auto" }, disabled: s.running, onClick: () => void this.runEngines() }, s.running ? h("span", { className: "vs-spin dark" }) : ic("refresh", "small-icon"), "Repetir ejecución")), h("div", { className: "dvc-engines" }, rows.map((r) => h("div", { key: r.engine, className: "dvc-engine " + r.status }, h("div", { className: "dvc-engine-name" }, h("b", null, r.engine), h("small", null, r.lang), h("small", null, r.runtime)), h("div", { className: "dvc-engine-fp" }, h("code", { className: "truncate", title: r.id || "" }, r.id || "—"), h("small", null, r.maxUlp != null ? `Δmáx ${r.maxAbs.toExponential(1)} · ${r.maxUlp} ulp${r.deterministic === false ? " · NO determinista" : ""}` : r.note || "")), h("div", { className: "dvc-engine-ms" }, r.ms != null ? `${r.ms < 1 ? r.ms.toFixed(3) : r.ms.toFixed(1)} ms` : ""), h("span", { className: "dvc-status " + r.status }, ic(r.status === "ok" || r.status === "ref" ? "check" : r.status === "na" ? "info" : r.status === "warn" ? "info" : "x", "small-icon"), st[r.status])))), rows.some((r) => r.note && r.status !== "ok") ? h("div", { className: "dvc-notes" }, rows.filter((r) => r.note && r.status !== "ok").map((r) => h("p", { key: r.engine }, h("b", null, r.engine + ": "), r.note))) : null),
            h("section", { className: "vs-step", key: "k4" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Comparar ejecuciones guardadas", h("small", null, `${files.length} registros en codes/dvc/`)), h("div", { className: "dvc-pick two" }, ["cmpA", "cmpB"].map((k, j) => h("select", { key: k, value: s[k], onChange: (e) => this.setState({ [k]: e.target.value, cmpRes: null }), "aria-label": j ? "Ejecución B" : "Ejecución A" }, h("option", { value: "" }, j ? "Ejecución B" : "Ejecución A"), files.map(f => h("option", { key: f.path, value: f.path }, f.path.replace("codes/dvc/", ""))))), h("button", { className: "vs-btn primary", disabled: !s.cmpA || !s.cmpB, onClick: () => void this.compareRuns() }, "Comparar")), (cr === null || cr === void 0 ? void 0 : cr.error) ? h("div", { className: "vs-error" }, ic("info", "small-icon"), cr.error) : null, (cr === null || cr === void 0 ? void 0 : cr.rows) ? h("div", { className: "dvc-verify-box " + cr.cls }, h("div", { className: "dvc-verify-head" }, ic(cr.cls === "ok" ? "check" : cr.cls === "warn" ? "info" : "x", "small-icon"), h("b", null, cr.verdict)), cr.rows.map((r) => h("div", { key: r.k, className: "vs-kv" }, h("span", null, r.l), h("code", { className: "truncate", title: `A: ${r.a}\nB: ${r.b}` }, r.ok ? String(r.a) : `${r.a} ≠ ${r.b}`), h("span", { className: "dvc-mini " + (r.ok ? "ok" : "fail") }, r.ok ? "✓" : "✗")))) : null)];
    }
    renderVerification(p) {
        const py = p === null || p === void 0 ? void 0 : p.python;
        if (!py)
            return null;
        return h("div", { className: "eoc-verify " + (py.verified ? "ok" : py.mismatch ? "bad" : "na") }, ic(py.verified ? "check" : "info", "small-icon"), py.verified ? h("span", null, h("b", null, `Verificado por Go y Python ${py.version}`), " · huella, huella exacta (bit a bit) y raíz de Merkle") : py.mismatch ? h("span", null, h("b", null, "Go y Python no coinciden"), " en " + py.mismatch) : h("span", null, h("b", null, "Calculado con Go"), " · " + (py.error || "sin verificación cruzada")));
    }
    render() {
        const c = DVC_COPY[this.dtool], s = this.state, p = s.preview;
        const py = p === null || p === void 0 ? void 0 : p.python;
        const body = !s.src || !p ? null : this.dtool === "construct" ? this.renderConstruct(p) : this.dtool === "analysis" ? this.renderAnalysisTool(p) : this.dtool === "fingerprint" ? this.renderFingerprint(p) : this.renderConsistency(p);
        return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !s.busy)
                this.close(); } }, h("section", { className: "vs-dialog eoc-dialog dvc-dialog" + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "dvc-title" }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic(c.icon)), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "dvc-title" }, h("span", { className: "eoc-tag" }, "DVC"), c.title), h("p", null, c.desc)), outboxBtn(this, "DVC", "DVC"), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))), h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · referencia"), h("span", { className: "eoc-engine" + (py ? (py.available ? " on" : " off") : "") }, py ? (py.available ? `Python ${py.version}` : "Python · no detectado") : "Python · …"), h("span", { className: "eoc-engine on" }, "Rust · WASM"), h("span", { className: "eoc-engine on" }, "C · WASM"), h("span", { className: "eoc-engine on" }, "TypeScript")), h("div", { className: "vs-body" }, this.renderSource(), s.src ? this.renderControls(p) : null, body, s.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.error) : null, s.src && p && this.dtool !== "consistency" ? this.renderVerification(p) : null, this.renderSaved()), h("footer", { className: "vs-foot" }, h("div", { className: "vs-action" }, h("span", { className: "vs-action-note" }, s.src ? "Guarda el .coffee en codes/dvc/ (y en tu carpeta de cr in) y lo muestra en el Explorador." : "Elige un código para empezar."), h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !s.src || !p || s.busy || (this.dtool === "consistency" && (!s.engines || s.running)), onClick: () => void this.compute(true) }, s.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), s.busy ? "Guardando…" : "Guardar y abrir carpeta")))), s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
    }
}
// Sello visual de la huella: 32 radios cuya longitud viene del SHA-256 y cuyo ángulo de apertura
// sigue ∠(û,ŵ) de los primeros vectores. Determinista: misma huella → mismo sello.
function dvcSeal(sha, vec) {
    const R = 30, cx = 34, cy = 34;
    const spokes = [];
    for (let i = 0; i < 32; i++) {
        const byte = parseInt(sha.substr(i * 2, 2), 16);
        const t = (i / 32) * 2 * Math.PI - Math.PI / 2;
        const k = vec.length >= 4 * (i + 1) ? Math.atan2(vec[4 * i], vec[4 * i + 1]) / (Math.PI / 2) : 0.5;
        const r = 8 + (byte / 255) * (R - 8);
        spokes.push(h("line", { key: i, x1: cx + 6 * Math.cos(t), y1: cy + 6 * Math.sin(t), x2: cx + r * Math.cos(t), y2: cy + r * Math.sin(t), stroke: i % 2 ? DVC_V : DVC_U, strokeOpacity: 0.45 + 0.55 * k, strokeWidth: 2, strokeLinecap: "round" }));
    }
    return h("svg", { className: "dvc-seal", viewBox: "0 0 68 68", role: "img", "aria-label": "Sello visual de la huella" }, h("circle", { cx, cy, r: R + 2, fill: "none", stroke: "rgba(255,255,255,.12)" }), spokes, h("circle", { cx, cy, r: 4, fill: "#f0efec" }));
}
