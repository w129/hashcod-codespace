"use strict";
// ─── Menú EOC: Change in code logic · Transact with Bits · Conversion to a matrix-based schema ───
// Motor matemático en Go (internal/eoc), verificación independiente en Python (ocg_eoc.py) e
// interfaz React. Diseño adaptado (sin npm/Tailwind, offline) de:
//  · Cult UI  lightboard (celdas apagado/tenue/brillante → rejilla de bits y mapa de la matriz),
//             rolling-number (muelle mass .8 / stiffness 75 / damping 15), halo-segmented (pastilla
//             deslizante, stiffness 420 / damping 34), code-block, border-beam-card — https://cult-ui.com (MIT)
//  · animate-ui Dialog y Tabs (misma entrada en perspectiva que el menú Archivo) — https://animate-ui.com (MIT)
const EOC_COPY = {
    logic: { title: "Change in code logic", desc: "Descompone las matemáticas del código (entropía, pruebas NIST) y lo reestructura con HKDF-SHA256 en una versión lista para usar.", icon: "flask", action: "Reestructurar y guardar" },
    bits: { title: "Transact with Bits", desc: "Mueve, rota, invierte y combina los bits del código; cada cambio se ve al instante y se puede deshacer matemáticamente.", icon: "code", action: "Guardar bits transformados" },
    matrix: { title: "Conversion to a matrix-based schema", desc: "Ordena los bytes del código en una matriz (filas, espiral, zigzag…) y calcula su determinante y rango en GF(257).", icon: "grid", action: "Guardar esquema matricial" },
};
const BIT_OPS = [
    { op: "rotl", label: "ROTL", needsN: true, hint: "Rotación circular a la izquierda" }, { op: "rotr", label: "ROTR", needsN: true, hint: "Rotación circular a la derecha" },
    { op: "shl", label: "SHL", needsN: true, hint: "Desplazamiento a la izquierda (pierde bits)" }, { op: "shr", label: "SHR", needsN: true, hint: "Desplazamiento a la derecha (pierde bits)" },
    { op: "not", label: "NOT", hint: "Invierte todos los bits" }, { op: "xor", label: "XOR", hint: "XOR con una máscara hexadecimal repetida" },
    { op: "reverse", label: "Invertir orden", hint: "El último bit pasa a ser el primero" }, { op: "swapnibbles", label: "Swap nibbles", hint: "Intercambia las mitades de cada byte" },
    { op: "bswap", label: "Byte swap", hint: "Invierte el orden de los bytes" }, { op: "interleave", label: "Barajar", hint: "Barajado perfecto: intercala las dos mitades" },
    { op: "deinterleave", label: "Desbarajar", hint: "Inversa del barajado perfecto" },
];
const ORDERS = [["row", "Filas"], ["column", "Columnas"], ["snake", "Serpiente"], ["spiral", "Espiral"], ["zigzag", "Zigzag"]];
// RollingNumber (Cult UI) → muelle amortiguado con requestAnimationFrame.
class RollNum extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { shown: 0 };
        this.raf = 0;
        this.v = 0;
        this.vel = 0;
    }
    componentDidMount() { this.go(); }
    componentDidUpdate(prev) { if (prev.value !== this.props.value)
        this.go(); }
    componentWillUnmount() { cancelAnimationFrame(this.raf); }
    go() {
        cancelAnimationFrame(this.raf);
        const target = Number(this.props.value) || 0;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            this.v = target;
            this.setState({ shown: target });
            return;
        }
        let last = performance.now();
        const tick = (now) => {
            const dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            const f = -75 * (this.v - target) - 15 * this.vel;
            this.vel += (f / 0.8) * dt;
            this.v += this.vel * dt;
            if (Math.abs(this.v - target) < 1e-4 * Math.max(1, Math.abs(target)) && Math.abs(this.vel) < 1e-3) {
                this.v = target;
                this.vel = 0;
                this.setState({ shown: target });
                return;
            }
            this.setState({ shown: this.v });
            this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
    }
    render() { var _a; const d = (_a = this.props.digits) !== null && _a !== void 0 ? _a : 0; return h("span", { className: "eoc-num" }, (this.props.format || ((x) => x.toLocaleString("es", { minimumFractionDigits: d, maximumFractionDigits: d })))(this.state.shown)); }
}
function segmented(items, value, onChange, disabled = false) {
    const idx = Math.max(0, items.findIndex(x => x[0] === value));
    return h("div", { className: "eoc-seg", role: "radiogroup", style: { gridTemplateColumns: `repeat(${items.length},1fr)` } }, h("span", { className: "eoc-seg-thumb", "aria-hidden": "true", style: { width: `calc((100% - 6px) / ${items.length})`, transform: `translateX(${idx * 100}%)` } }), items.map(([v, l]) => h("button", { key: v, role: "radio", "aria-checked": v === value, className: "eoc-seg-btn" + (v === value ? " on" : ""), disabled, onClick: () => onChange(v) }, l)));
}
function hexToBits(hx, max) {
    const out = [];
    for (let i = 0; i < hx.length && out.length < max; i += 2) {
        const b = parseInt(hx.slice(i, i + 2), 16);
        for (let k = 7; k >= 0 && out.length < max; k--)
            out.push((b >> k) & 1);
    }
    return out;
}
class EocStudio extends React.Component {
    constructor(props) {
        super(props);
        this.state = { closing: false, srcMode: "explorer", q: "", fq: "", src: null, srcErr: "", loadingSrc: false,
            profile: "split", length: 32, encoding: "hex", salt: "", ops: [], opN: 1, mask: "a5", order: "spiral", cols: 0, pad: "pkcs7", transform: "none", showNums: false,
            preview: null, busy: false, error: "", saved: null, toast: null, exporting: false, hover: null };
        this.timer = 0;
        this.toastTimer = 0;
        this.seq = 0;
        this.onKey = (e) => { if (e.key === "Escape" && !this.state.busy) {
            e.preventDefault();
            this.close();
        } };
    }
    componentDidMount() { window.addEventListener("keydown", this.onKey); }
    componentWillUnmount() { window.removeEventListener("keydown", this.onKey); clearTimeout(this.timer); clearTimeout(this.toastTimer); }
    get tool() { return this.props.tool; }
    toolIcon() { var _a; return ((_a = EOC_COPY[this.tool]) === null || _a === void 0 ? void 0 : _a.icon) || "code"; }
    close() { if (this.state.closing)
        return; this.setState({ closing: true }); setTimeout(() => this.props.onClose(), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 190); }
    toast(kind, text) { text = ocgMsg(text); clearTimeout(this.toastTimer); this.setState({ toast: { kind, text, id: Date.now() } }); this.toastTimer = window.setTimeout(() => this.setState({ toast: null }), 3600); }
    set(patch) { this.setState({ ...patch, saved: null }, () => this.schedule()); }
    schedule() { clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.compute(false), 140); }
    request(save) {
        const s = this.state, src = s.src;
        return { tool: this.tool, value: src.value, codeId: src.codeId, label: src.label, sourceFile: src.file, profile: s.profile, length: s.length, encoding: s.encoding, salt: s.salt, ops: s.ops, order: s.order, cols: Number(s.cols) || 0, pad: s.pad, transform: s.transform, save };
    }
    async compute(save) {
        if (!this.state.src)
            return;
        const my = ++this.seq;
        if (save)
            this.setState({ busy: true });
        try {
            const r = await api("/api/eoc", "POST", this.request(save));
            if (my !== this.seq && !save)
                return;
            const patch = { preview: r, error: "", busy: false };
            if (r.logic && !this.state.salt)
                patch.salt = r.logic.salt;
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
            this.setState(patch);
        }
        catch (e) {
            this.setState({ error: (e === null || e === void 0 ? void 0 : e.message) || String(e), busy: false });
            if (save)
                this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async pickFile(path) {
        this.setState({ loadingSrc: true, srcErr: "" });
        try {
            const r = await api("/api/read?path=" + encodeURIComponent(path));
            const info = parseCoffeeCode(String(r.text));
            const value = info.fields.value || info.fields.backendName;
            if (!value) {
                this.setState({ loadingSrc: false, srcErr: "Este archivo no contiene un valor de código (es una plantilla ejecutable)." });
                return;
            }
            const name = path.split("/").pop() || path;
            this.set({ loadingSrc: false, src: { value, codeId: info.fields.id || info.fields.codeId || name.replace(/\.coffee$/, ""), label: info.fields.name || name, file: path, variant: info.fields.variant || "" }, salt: "", ops: [] });
        }
        catch (e) {
            this.setState({ loadingSrc: false, srcErr: (e === null || e === void 0 ? void 0 : e.message) || "No se pudo leer" });
        }
    }
    async pickCatalog(it) {
        const gen = window.OCG_GEN;
        if (!gen)
            return;
        this.setState({ loadingSrc: true, srcErr: "", q: "" });
        const value = String(await gen.generate(it.id, 32, {}));
        this.set({ loadingSrc: false, src: { value, codeId: it.id, label: it.label, file: "", variant: it.variant }, salt: "", ops: [] });
    }
    addOp(op) {
        var _a;
        const s = this.state;
        const o = { op };
        if ((_a = BIT_OPS.find(x => x.op === op)) === null || _a === void 0 ? void 0 : _a.needsN)
            o.n = Math.max(1, Math.min(4096, Number(s.opN) || 1));
        if (op === "xor") {
            if (!/^([0-9a-fA-F]{2})+$/.test(s.mask)) {
                this.toast("err", "Máscara XOR en hexadecimal (p. ej. a5, ff00)");
                return;
            }
            o.mask = s.mask.toLowerCase();
        }
        this.set({ ops: [...s.ops, o].slice(0, 64) });
    }
    flipBit(i) {
        const ops = this.state.ops.slice();
        const last = ops[ops.length - 1];
        if (last && last.op === "flip" && last.index === i)
            ops.pop();
        else
            ops.push({ op: "flip", index: i });
        this.set({ ops });
    }
    async exportSaved(mode) {
        const sv = this.state.saved;
        if (!sv)
            return;
        this.setState({ exporting: true });
        try {
            const r = await api("/api/export", "POST", { path: sv.path, name: sv.path.split("/").pop(), mode });
            if (!r.cancelled) {
                this.setState({ saved: { ...sv, exported: r.saved } });
                this.toast("ok", mode === "saveas" ? "Archivo guardado" : "Guardado en Descargas");
            }
        }
        catch (e) {
            if (mode === "saveas" && /solo está disponible en Windows/.test((e === null || e === void 0 ? void 0 : e.message) || "")) {
                this.setState({ exporting: false });
                return this.exportSaved("downloads");
            }
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo guardar");
        }
        this.setState({ exporting: false });
    }
    // ── piezas de UI ──
    renderSource() {
        const s = this.state;
        const app = this.props.app;
        const files = app.state.files.filter(f => !f.dir && f.path.endsWith(".coffee") && f.path.startsWith("codes/") && !f.path.startsWith("codes/names/"));
        const fq = s.fq.trim().toLowerCase();
        const shown = (fq ? files.filter(f => f.path.toLowerCase().includes(fq)) : files).slice(0, 80);
        const all = app.hcIndex();
        const q = s.q.trim().toLowerCase();
        const hits = q ? all.filter(x => x.hay.includes(q)).slice(0, 30) : [];
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "1"), "Código generado", h("small", null, s.srcMode === "explorer" ? `${files.length} en el Explorador` : `${all.length.toLocaleString("es")} en el catálogo`)), segmented([["explorer", "Del Explorador"], ["catalog", "Generar del catálogo"]], s.srcMode, v => this.setState({ srcMode: v })), s.srcMode === "explorer" ? h("div", { className: "eoc-src" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.fq, placeholder: "Filtrar códigos guardados…", "aria-label": "Filtrar códigos", onChange: (e) => this.setState({ fq: e.target.value }) })), h("div", { className: "eoc-filelist" }, shown.length ? shown.map(f => {
            var _a;
            return h("button", { key: f.path, className: "eoc-file" + (((_a = s.src) === null || _a === void 0 ? void 0 : _a.file) === f.path ? " on" : ""), onClick: () => void this.pickFile(f.path), title: f.path }, fileBadge(f.name), h("span", { className: "truncate", style: { flex: 1 } }, f.name), h("small", { className: "truncate" }, f.path.split("/").slice(1, -1).join("/")));
        }) :
            h("div", { className: "vs-noresult" }, files.length ? "Sin coincidencias" : "Aún no hay códigos guardados: genera uno con «Generar del catálogo» o desde el panel derecho.")))
            : h("div", { className: "eoc-src" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar entre los 10.100 códigos…", "aria-label": "Buscar código", onChange: (e) => this.setState({ q: e.target.value }), onKeyDown: (e) => { if (e.key === "Enter" && hits[0])
                    void this.pickCatalog(hits[0]); } })), q ? h("div", { className: "vs-results" }, hits.length ? hits.map(x => h("button", { key: x.id, className: "vs-result", onClick: () => void this.pickCatalog(x) }, h("span", { className: "vs-variant" }, x.variant), h("span", { className: "truncate", style: { flex: 1 } }, x.label), h("small", { className: "truncate" }, x.catLabel))) : h("div", { className: "vs-noresult" }, "Sin resultados"))
                : h("div", { className: "vs-chips" }, QUICK_CODES.concat(["sha256", "hc10000_code_00042"]).map(id => all.find(x => x.id === id)).filter(Boolean).map((x) => h("button", { key: x.id, className: "vs-chip", onClick: () => void this.pickCatalog(x) }, x.label)))), s.srcErr ? h("div", { className: "vs-error" }, ic("info", "small-icon"), s.srcErr) : null, s.src ? h("div", { className: "vs-code-card" }, h("span", { className: "vs-beam", "aria-hidden": "true" }), h("div", { className: "vs-code-icon" }, ic(this.toolIcon())), h("div", { style: { minWidth: 0, flex: 1 } }, h("div", { className: "vs-code-top" }, s.src.variant ? h("span", { className: "vs-variant" }, s.src.variant) : null, h("span", { className: "vs-cat truncate" }, s.src.file || "Generado ahora (en memoria)")), h("strong", { className: "truncate" }, s.src.label), h("code", { className: "eoc-val truncate", title: s.src.value }, s.src.value.split("\n")[0])), s.loadingSrc ? h("span", { className: "vs-spin dark" }) : h("span", { className: "vs-ready" }, ic("check", "small-icon"), "Origen")) : null);
    }
    renderAnalysis(a, title = "Matemáticas del código") {
        var _a, _b;
        if (!a)
            return null;
        const max = Math.max(1, ...a.histogram);
        const tile = (label, value, sub, good) => h("div", { className: "eoc-tile" + (good === true ? " good" : good === false ? " bad" : "") }, h("span", null, label), h("strong", null, value), h("small", null, sub));
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), title, h("small", null, `${a.encoding}${((_a = a.fields) === null || _a === void 0 ? void 0 : _a.length) ? " · " + a.fields.length + " campos" : ""}`)), h("div", { className: "eoc-tiles" }, tile("Tamaño", h(RollNum, { value: a.bits }), `bits · ${a.bytes} bytes`), tile("Entropía de Shannon", h(RollNum, { value: a.entropyPerByte, digits: 3 }), `bits/byte (máx. observable ${a.entropyMaxObs.toFixed(2)})`), tile("Frecuencia (NIST)", h(RollNum, { value: a.monobitP, digits: 3 }), `p · unos ${(a.onesRatio * 100).toFixed(1)} %`, a.bits >= 100 ? a.monobitP >= 0.01 : null), tile("Rachas (NIST)", a.runsApplicable ? h(RollNum, { value: a.runsP, digits: 3 }) : "—", a.runsApplicable ? `p · ${a.runs} rachas (esp. ${Math.round(a.runsExpected)})` : "no aplicable (sesgo de bits)", a.bits >= 100 ? (a.runsApplicable && a.runsP >= 0.01) : null), tile("Racha más larga", h(RollNum, { value: a.longestRun }), "bits iguales seguidos"), tile("Correlación serial", h(RollNum, { value: a.serialCorr, digits: 3 }), "≈ 0 si los bytes son independientes")), h("div", { className: "eoc-hist", "aria-label": "Histograma por nibble alto" }, a.histogram.map((c, i) => h("div", { key: i, className: "eoc-bar", title: `${i.toString(16).toUpperCase()}0–${i.toString(16).toUpperCase()}F: ${c}` }, h("span", { style: { transform: `scaleY(${c / max})` } }), h("i", null, i.toString(16).toUpperCase())))), h("p", { className: "eoc-verdict" }, ic(a.verdict.startsWith("Compatible") ? "check" : "info", "small-icon"), a.verdict, ((_b = a.notes) === null || _b === void 0 ? void 0 : _b.length) ? h("small", null, " · " + a.notes.join(" ")) : null));
    }
    renderLogic(p) {
        const s = this.state;
        const L = p === null || p === void 0 ? void 0 : p.logic;
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Reestructuración"), h("div", { className: "eoc-row" }, h("label", null, "Perfil"), segmented([["condition", "Condicionar"], ["split", "Dividir"], ["expand", "Expandir"]], s.profile, v => this.set({ profile: v }))), s.profile === "expand" ? h("div", { className: "eoc-row" }, h("label", null, "Longitud"), segmented([["16", "128 b"], ["32", "256 b"], ["48", "384 b"], ["64", "512 b"]], String(s.length), v => this.set({ length: Number(v) }))) : null, h("div", { className: "eoc-row" }, h("label", null, "Codificación"), segmented([["hex", "Hex"], ["base64", "Base64"], ["base64url", "Base64url"]], s.encoding, v => this.set({ encoding: v }))), L ? h("div", { className: "eoc-steps" }, L.steps.map((st, i) => h("div", { className: "eoc-stepline", key: i, style: { animationDelay: i * 60 + "ms" } }, h("span", { className: "eoc-dot" }), h("div", { style: { minWidth: 0, flex: 1 } }, h("strong", null, st.title), h("code", { className: "eoc-formula" }, st.formula), h("code", { className: "eoc-out truncate", title: st.value }, st.value))))) : null, L ? h("div", { className: "eoc-compare" }, h("div", null, h("span", null, "Antes"), h("strong", null, `${L.before.entropyPerByte.toFixed(3)} b/B`), h("small", null, `${L.before.bytes} bytes · ${L.before.verdict.split(" (")[0]}`)), ic("right", "eoc-arrow"), h("div", null, h("span", null, "Después"), h("strong", null, `${L.after.entropyPerByte.toFixed(3)} b/B`), h("small", null, `${L.after.bytes} bytes · seguridad efectiva ≤ ${L.effectiveBits} bits`))) : null, (L === null || L === void 0 ? void 0 : L.parts) ? h("div", { className: "eoc-parts" }, Object.entries(L.parts).map(([k, v]) => h("div", { key: k, className: "vs-kv" }, h("span", null, { encKey: "Clave de cifrado", macKey: "Clave MAC", nonce: "Nonce" }[k] || k), h("code", { className: "truncate", title: v }, v)))) : L ? h("div", { className: "vs-kv eoc-solo" }, h("span", null, "Código mejorado"), h("code", { className: "truncate", title: L.value }, L.value)) : null, L ? h("p", { className: "vs-note eoc-note" }, ic("info", "small-icon"), L.note, " ", h("button", { className: "eoc-link", onClick: () => this.set({ salt: "" }) }, "Nueva sal aleatoria")) : null);
    }
    renderBits(p) {
        const s = this.state;
        const a = p === null || p === void 0 ? void 0 : p.analysis;
        const br = p === null || p === void 0 ? void 0 : p.bits;
        const MAXB = 512;
        const before = a ? hexToBits(a.hex, MAXB) : [];
        const after = br ? hexToBits(br.out, MAXB) : before;
        const cols = before.length > 256 ? 32 : 16;
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Bits", h("small", null, a && a.bits > MAXB ? `mostrando ${MAXB} de ${a.bits} bits` : a ? `${a.bits} bits · pulsa un bit para invertirlo` : "")), h("div", { className: "eoc-ops" }, h("div", { className: "eoc-opgroup" }, h("label", null, "n"), h("input", { type: "number", min: 1, max: 4096, value: s.opN, onChange: (e) => this.setState({ opN: e.target.value }), className: "eoc-n", "aria-label": "Número de posiciones" }), BIT_OPS.slice(0, 4).map(o => h("button", { key: o.op, className: "eoc-op", title: o.hint, onClick: () => this.addOp(o.op) }, o.label))), h("div", { className: "eoc-opgroup" }, h("label", null, "máscara"), h("input", { value: s.mask, onChange: (e) => this.setState({ mask: e.target.value.trim() }), className: "eoc-mask", spellCheck: false, "aria-label": "Máscara XOR hexadecimal" }), h("button", { className: "eoc-op", title: "XOR con la máscara", onClick: () => this.addOp("xor") }, "XOR")), h("div", { className: "eoc-opgroup" }, BIT_OPS.filter(o => !o.needsN && o.op !== "xor").map(o => h("button", { key: o.op, className: "eoc-op", title: o.hint, onClick: () => this.addOp(o.op) }, o.label)))), s.ops.length ? h("div", { className: "eoc-chain" }, s.ops.map((o, i) => h("span", { key: i, className: "eoc-chip" }, `${i + 1}. ${o.op}${o.n ? " " + o.n : ""}${o.mask ? " " + o.mask : ""}${o.op === "flip" ? " #" + o.index : ""}`, h("button", { "aria-label": "Quitar", onClick: () => this.set({ ops: s.ops.filter((_, j) => j !== i) }) }, "×"))), h("button", { className: "eoc-link", onClick: () => this.set({ ops: [] }) }, "Limpiar")) : null, before.length ? h("div", { className: "eoc-board", style: { gridTemplateColumns: `repeat(${cols}, 1fr)` }, role: "grid", "aria-label": "Rejilla de bits" }, after.map((v, i) => h("button", { key: i, className: "eoc-cell" + (v ? " on" : "") + (v !== before[i] ? " changed" : ""), title: `bit ${i} · byte ${i >> 3}: ${before[i]} → ${v}`, onClick: () => this.flipBit(i), "aria-label": `bit ${i}: ${v}` }))) : null, br ? h("div", { className: "eoc-tiles three" }, h("div", { className: "eoc-tile" }, h("span", null, "Distancia de Hamming"), h("strong", null, h(RollNum, { value: br.hamming })), h("small", null, "bits distintos del original")), h("div", { className: "eoc-tile" + (s.ops.length ? (br.avalanche > 40 && br.avalanche < 60 ? " good" : "") : "") }, h("span", null, "Efecto avalancha"), h("strong", null, h(RollNum, { value: br.avalanche, digits: 2 }), "%"), h("small", null, "ideal ≈ 50 % en una mezcla criptográfica")), h("div", { className: "eoc-tile" + (br.reversible ? " good" : " bad") }, h("span", null, "Reversible"), h("strong", null, br.reversible ? "Sí" : "No"), h("small", null, br.reversible ? `inversa: ${(br.inverse || []).map((o) => o.op + (o.n ? " " + o.n : "")).join(" → ") || "identidad"}` : "SHL/SHR descartan bits"))) : null, (p === null || p === void 0 ? void 0 : p.value) ? h("div", { className: "vs-kv eoc-solo" }, h("span", null, "Resultado"), h("code", { className: "truncate", title: p.value }, p.value)) : null);
    }
    renderMatrix(p) {
        const s = this.state;
        const m = p === null || p === void 0 ? void 0 : p.matrix;
        const hv = s.hover;
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Esquema matricial", h("small", null, m ? `${m.rows}×${m.cols} · ${m.rows * m.cols - m.padding} bytes + ${m.padding} de relleno` : "")), h("div", { className: "eoc-row" }, h("label", null, "Orden"), segmented(ORDERS, s.order, v => this.set({ order: v }))), h("div", { className: "eoc-row" }, h("label", null, "Transformar"), segmented([["none", "Ninguna"], ["transpose", "Transponer"], ["rot90", "Rotar 90°"]], s.transform, v => this.set({ transform: v }))), h("div", { className: "eoc-row" }, h("label", null, "Relleno"), segmented([["pkcs7", "PKCS#7"], ["zero", "Ceros"]], s.pad, v => this.set({ pad: v })), h("label", { style: { marginLeft: "12px" } }, "Columnas"), h("input", { type: "number", min: 0, max: 128, value: s.cols, className: "eoc-n", title: "0 = cuadrada automática", "aria-label": "Columnas (0 = automática)", onChange: (e) => this.set({ cols: e.target.value }) }), h("label", { className: "vs-switch", style: { marginLeft: "auto" } }, h("input", { type: "checkbox", checked: s.showNums, onChange: (e) => this.setState({ showNums: e.target.checked }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Valores")), m ? h("div", { className: "eoc-matrix-wrap" }, h("div", { className: "eoc-matrix" + (s.showNums ? " nums" : ""), style: { gridTemplateColumns: `repeat(${m.cols}, minmax(0, 1fr))`, maxWidth: `${m.cols * 46 + 20}px` }, onMouseLeave: () => this.setState({ hover: null }) }, m.matrix.flatMap((row, r) => row.map((v, c) => h("span", { key: r + "_" + c, className: "eoc-mcell", style: { background: `rgb(${v},${v},${v})`, color: v > 140 ? "#000" : "#fff", animationDelay: Math.min(600, (r + c) * 12) + "ms" }, onMouseEnter: () => this.setState({ hover: { r, c, v } }) }, s.showNums ? v.toString(16).padStart(2, "0") : null)))), h("div", { className: "eoc-hover" }, hv ? `[${hv.r}, ${hv.c}] = ${hv.v} (0x${hv.v.toString(16).padStart(2, "0")})` : "Pasa el cursor por la matriz")) : null, m ? h("div", { className: "eoc-tiles three" }, h("div", { className: "eoc-tile" + (m.square ? (m.invertible ? " good" : " bad") : "") }, h("span", null, "det (mod 257)"), h("strong", null, m.square ? h(RollNum, { value: m.det257 }) : "—"), h("small", null, m.square ? (m.invertible ? "invertible en GF(257)" : "singular") : "solo matrices cuadradas")), h("div", { className: "eoc-tile" }, h("span", null, "Rango (mod 257)"), h("strong", null, h(RollNum, { value: m.rank257 })), h("small", null, `de ${Math.min(m.rows, m.cols)} posible`)), h("div", { className: "eoc-tile" + (m.roundTrip ? " good" : " bad") }, h("span", null, "Ida y vuelta"), h("strong", null, m.roundTrip ? "Exacta" : "Falla"), h("small", null, "leer la matriz devuelve el código"))) : null);
    }
    renderVerification(p) {
        var _a, _b;
        const v = p === null || p === void 0 ? void 0 : p.verification;
        if (!v)
            return null;
        const cls = v.verified ? "ok" : ((_a = v.mismatch) === null || _a === void 0 ? void 0 : _a.length) ? "bad" : "na";
        return h("div", { className: "eoc-verify " + cls }, ic(v.verified ? "check" : "info", "small-icon"), v.verified ? h("span", null, h("b", null, `Verificado por Go y Python ${v.python}`), ` · ${v.checked.join(", ")}`) : ((_b = v.mismatch) === null || _b === void 0 ? void 0 : _b.length) ? h("span", null, h("b", null, "Go y Python no coinciden"), " en " + v.mismatch.join(", ")) : h("span", null, h("b", null, "Calculado con Go"), " · " + (v.error || "sin verificación cruzada")));
    }
    renderSaved() {
        const sv = this.state.saved;
        if (!sv)
            return null;
        return h("div", { className: "vs-result-card" }, h("div", { className: "vs-result-top" }, fileBadge(sv.path), h("div", { style: { minWidth: 0, flex: 1 } }, h("span", { className: "vs-result-title" }, ic("check", "small-icon"), "Guardado"), h("strong", { className: "truncate", title: sv.path }, sv.path.split("/").pop())), h("div", { className: "vs-result-btns" }, h("button", { className: "vs-btn", onClick: () => void api("/api/reveal", "POST", { path: sv.path }).then(() => this.toast("ok", "Carpeta abierta"), (e) => this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir la carpeta")) }, ic("folder", "small-icon"), "Abrir carpeta"), h("button", { className: "vs-btn", onClick: () => { this.props.onClose(); this.props.app.openViewer(sv.path); } }, ic("branch", "small-icon"), "Visualizar"), h("button", { className: "vs-btn", disabled: this.state.exporting, onClick: () => void this.exportSaved("saveas") }, ic("folder", "small-icon"), "Guardar como…"), h("button", { className: "vs-btn primary", disabled: this.state.exporting, onClick: () => void this.exportSaved("downloads") }, ic("save", "small-icon"), "Descargar"))), h("div", { className: "vs-kv" }, h("span", null, "Espacio de trabajo"), h("code", { className: "truncate" }, sv.path)), sv.external ? h("div", { className: "vs-kv" }, h("span", null, "Carpeta (cr in)"), h("code", { className: "truncate", title: sv.external }, sv.external)) : null, sv.exported ? h("div", { className: "vs-kv saved" }, h("span", null, "Descargado en"), h("code", { className: "truncate", title: sv.exported }, sv.exported), h("button", { className: "vs-copy", "aria-label": "Mostrar en el Explorador", onClick: () => void api("/api/reveal-export", "POST", { path: sv.exported }).catch((e) => this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error")) }, ic("folder", "small-icon"))) : null);
    }
    render() {
        const c = EOC_COPY[this.tool], s = this.state, p = s.preview;
        const py = p === null || p === void 0 ? void 0 : p.python;
        return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !s.busy)
                this.close(); } }, h("section", { className: "vs-dialog eoc-dialog" + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "eoc-title" }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic(c.icon)), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "eoc-title" }, h("span", { className: "eoc-tag" }, "EOC"), c.title), h("p", null, c.desc)), outboxBtn(this, "EOC", "EOC"), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))), h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · motor"), h("span", { className: "eoc-engine" + (py ? (py.available ? " on" : " off") : "") }, py ? (py.available ? `Python ${py.version} · verificador` : "Python · no detectado") : "Python · …"), h("span", { className: "eoc-engine on" }, "TypeScript · interfaz")), h("div", { className: "vs-body" }, this.renderSource(), s.src && p ? this.renderAnalysis(p.analysis) : null, s.src && p ? (this.tool === "logic" ? this.renderLogic(p) : this.tool === "bits" ? this.renderBits(p) : this.renderMatrix(p)) : null, s.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.error) : null, s.src && p ? this.renderVerification(p) : null, this.renderSaved()), h("footer", { className: "vs-foot" }, h("div", { className: "vs-action" }, h("span", { className: "vs-action-note" }, s.src ? "Guarda el .coffee en codes/eoc/ (y en tu carpeta de cr in) y lo muestra en el Explorador." : "Elige un código para empezar."), h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !s.src || !p || s.busy || (this.tool === "bits" && !s.ops.length), onClick: () => void this.compute(true) }, s.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), s.busy ? "Guardando…" : "Guardar y abrir carpeta")))), s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
    }
}
