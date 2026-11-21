"use strict";
// In Attack Done — cifrador por bloques E, D entre componentes de dos códigos generados.
// PT Block (n bits, componente del código A) → E, D (clave k bits) → CT Block (componente del código B), y de vuelta.
// Diagrama y estados inspirados en Watermelon UI / Beautiful UI (flujo con haz animado), adaptados a los tokens .vs-*.
const IAD_TABS = [["ed", "E · D"], ["calc", "Cálculo"], ["attack", "Ataque"]];
const IAD_PLABEL = "OpencriptG/IAD/P/v1";
function iadHexToBytes(hx) { const o = new Uint8Array(hx.length >> 1); for (let i = 0; i < o.length; i++)
    o[i] = parseInt(hx.substr(2 * i, 2), 16); return o; }
function iadBytesToHex(b) { return Array.from(b, x => x.toString(16).padStart(2, "0")).join(""); }
function iadXor(a, b) { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++)
    o[i] = a[i] ^ b[i]; return o; }
function iadGroup(hx) { return (hx.match(/.{1,8}/g) || []).join(" "); }
function iadPow2(e) { return "2^" + e; }
function iadYears(sec) {
    const y = sec / 31557600;
    if (!isFinite(y))
        return "∞";
    if (y < 1)
        return sec < 1 ? `${(sec * 1000).toFixed(1)} ms` : sec < 3600 ? `${sec.toFixed(0)} s` : `${(sec / 3600).toFixed(1)} h`;
    const e = Math.floor(Math.log10(y));
    return e < 4 ? `${y.toFixed(0)} años` : `10^${e} años`;
}
// Web Crypto: P(x) = AES-256 de un bloque (CBC con IV 0 y un solo bloque ≡ ECB).
let iadPKey = null;
async function iadP(x) {
    if (!iadPKey)
        iadPKey = crypto.subtle.digest("SHA-256", new TextEncoder().encode(IAD_PLABEL)).then(k => crypto.subtle.importKey("raw", k, { name: "AES-CBC" }, false, ["encrypt"]));
    const ct = await crypto.subtle.encrypt({ name: "AES-CBC", iv: new Uint8Array(16) }, await iadPKey, x);
    return new Uint8Array(ct).slice(0, 16);
}
class IadStudio extends EocStudio {
    constructor(props) {
        super(props);
        this.vtimer = 0;
        this.vseq = 0;
        this.state = { ...this.state, slot: "a", srcA: null, srcB: null, offA: 0, offB: 0, blocks: 1, seed: "", probe: "", samples: 64, walshBit: 0, pairs: 2,
            tab: (props.tool || "ed"), dir: "E", selBlock: 0, verification: null, verifying: false, web: null };
    }
    toolIcon() { return "shield"; }
    componentWillUnmount() { super.componentWillUnmount(); clearTimeout(this.vtimer); }
    set(patch) {
        const p = { ...patch };
        const s = this.state;
        if (p.src) { // el selector heredado carga en la ranura activa (A o B)
            if (s.slot === "a") {
                p.srcA = p.src;
                p.offA = 0;
                p.slot = s.srcB ? "a" : "b";
            }
            else {
                p.srcB = p.src;
                p.offB = 0;
            }
            p.src = null;
            p.seed = "";
            p.selBlock = 0;
        }
        delete p.salt;
        delete p.ops;
        this.setState({ ...p, saved: null, verification: null, web: null }, () => this.schedule());
    }
    body(action) {
        const s = this.state;
        const src = (x) => ({ value: x.value, codeId: x.codeId, variant: x.variant, label: x.label, file: x.file });
        return { action, a: src(s.srcA), b: src(s.srcB), offA: Number(s.offA) || 0, offB: Number(s.offB) || 0, blocks: s.blocks, seed: s.seed, probe: /^[0-9a-fA-F]{32}$/.test(s.probe) ? s.probe : "", samples: s.samples, walshBit: Number(s.walshBit) || 0, pairs: s.pairs };
    }
    async compute(save) {
        const s = this.state;
        if (!s.srcA || !s.srcB)
            return;
        const my = ++this.seq;
        if (save)
            this.setState({ busy: true });
        try {
            const r = await api("/api/iad", "POST", this.body(save ? "save" : "run"));
            if (my !== this.seq && !save)
                return;
            const patch = { preview: r, error: "", busy: false };
            if (r.seed)
                patch.seed = r.seed;
            if (!s.probe && r.transport)
                patch.probe = r.transport.probeIn;
            if (save && r.saved) {
                patch.saved = r.saved;
                patch.verification = r.verification;
                await this.props.app.refreshFiles();
                try {
                    await revealSavedFile(r.saved.path, r.saved.external);
                    this.toast("ok", "Guardado · carpeta abierta con el archivo seleccionado");
                }
                catch (e) {
                    this.toast("err", `Guardado en ${r.saved.external || r.saved.path}, pero no se pudo abrir la carpeta: ${(e === null || e === void 0 ? void 0 : e.message) || e}`);
                }
            }
            this.setState(patch, () => { if (r.transport && !save) {
                void this.webCheck(r);
                clearTimeout(this.vtimer);
                this.vtimer = window.setTimeout(() => void this.verify(), 700);
            } });
        }
        catch (e) {
            this.setState({ error: (e === null || e === void 0 ? void 0 : e.message) || String(e), busy: false });
            if (save)
                this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async verify() {
        var _a, _b, _c;
        if (!((_a = this.state.preview) === null || _a === void 0 ? void 0 : _a.transport) || !((_c = (_b = this.state.preview) === null || _b === void 0 ? void 0 : _b.python) === null || _c === void 0 ? void 0 : _c.available))
            return;
        const my = ++this.vseq;
        this.setState({ verifying: true });
        try {
            const r = await api("/api/iad", "POST", this.body("verify"));
            if (my === this.vseq)
                this.setState({ verification: r.verification, verifying: false });
        }
        catch (e) {
            if (my === this.vseq)
                this.setState({ verification: { available: true, verified: false, error: (e === null || e === void 0 ? void 0 : e.message) || String(e) }, verifying: false });
        }
    }
    // Tercer motor: Web Crypto recalcula K2_i = P(A_i ⊕ K1_i) ⊕ B_i y E(x) de prueba.
    async webCheck(r) {
        try {
            const t = r.transport;
            let ok = true;
            for (const b of t.blocks) {
                const k2 = iadXor(await iadP(iadXor(iadHexToBytes(b.a), iadHexToBytes(b.k1))), iadHexToBytes(b.b));
                ok = ok && iadBytesToHex(k2) === b.k2;
            }
            const b0 = t.blocks[0];
            const pe = iadXor(await iadP(iadXor(iadHexToBytes(t.probeIn), iadHexToBytes(b0.k1))), iadHexToBytes(b0.k2));
            ok = ok && iadBytesToHex(pe) === t.probeE;
            if (this.state.preview === r)
                this.setState({ web: { ok } });
        }
        catch (e) {
            this.setState({ web: { ok: false, error: (e === null || e === void 0 ? void 0 : e.message) || String(e) } });
        }
    }
    // ── piezas ──
    renderCard(which) {
        var _a, _b;
        const s = this.state, x = which === "a" ? s.srcA : s.srcB, p = s.preview, b0 = (_b = (_a = p === null || p === void 0 ? void 0 : p.transport) === null || _a === void 0 ? void 0 : _a.blocks) === null || _b === void 0 ? void 0 : _b[s.selBlock];
        const comp = b0 ? (which === "a" ? b0.a : b0.b) : "";
        return h("button", { className: "iad-block " + which + (s.slot === which ? " slot" : "") + (x ? "" : " empty"), onClick: () => this.setState({ slot: which }), "aria-label": `Elegir código ${which.toUpperCase()}` }, h("span", { className: "iad-block-top" }, h("b", null, which === "a" ? "PT Block" : "CT Block"), h("small", null, "n = 128 bits")), x ? h("strong", { className: "truncate" }, (x.variant ? x.variant + " · " : "") + x.label) : h("strong", null, which === "a" ? "Código A" : "Código B"), h("code", { className: "iad-hex" }, comp ? iadGroup(comp) : x ? "…" : "Pulsa aquí y elige un código abajo"), h("span", { className: "iad-block-foot" }, x ? `componente ${which === "a" ? "A" : "B"}_${s.selBlock} · byte ${(Number(which === "a" ? s.offA : s.offB) || 0) + 16 * s.selBlock}` : s.slot === which ? "← cargando aquí" : ""));
    }
    renderDiagram() {
        var _a;
        const s = this.state, t = (_a = s.preview) === null || _a === void 0 ? void 0 : _a.transport;
        const ok = t === null || t === void 0 ? void 0 : t.allOK;
        return h("section", { className: "iad-diagram" + (t ? " live" : "") }, this.renderCard("a"), h("div", { className: "iad-mid" }, h("button", { className: "iad-arrow e" + (s.dir === "E" ? " on" : ""), onClick: () => this.setState({ dir: "E" }), "aria-label": "Dirección E: A → B" }, h("i", { "aria-hidden": "true" }), h("span", null, "E(A) = B")), h("div", { className: "iad-box" + (ok ? " ok" : "") }, h("span", { className: "iad-ed" }, "E, D"), h("small", null, ok ? "Even–Mansour · AES-256" : "cifrador por bloques")), h("button", { className: "iad-arrow d" + (s.dir === "D" ? " on" : ""), onClick: () => this.setState({ dir: "D" }), "aria-label": "Dirección D: B → A" }, h("i", { "aria-hidden": "true" }), h("span", null, "D(B) = A")), h("div", { className: "iad-key" }, h("span", { className: "iad-key-stem", "aria-hidden": "true" }), h("span", { className: "iad-key-box" }, ic("key", "small-icon"), "Key"), h("small", null, "k = 256 bits / bloque"))), this.renderCard("b"));
    }
    renderComponents(p) {
        var _a, _b;
        const s = this.state;
        const la = ((_a = p === null || p === void 0 ? void 0 : p.srcA) === null || _a === void 0 ? void 0 : _a.bytes) || 0, lb = ((_b = p === null || p === void 0 ? void 0 : p.srcB) === null || _b === void 0 ? void 0 : _b.bytes) || 0;
        const maxBlocks = Math.max(1, Math.min(4, Math.floor(la / 16), Math.floor(lb / 16)));
        const strip = (hx, off, label) => {
            const cells = (hx.match(/../g) || []).slice(0, 128);
            return h("div", { className: "iad-strip" }, h("span", { className: "iad-strip-l" }, label), h("div", { className: "iad-cells" }, cells.map((v, i) => {
                const inC = i >= off && i < off + 16 * s.blocks;
                const blk = inC ? Math.floor((i - off) / 16) : -1;
                return h("span", { key: i, className: "iad-cell" + (inC ? " on" : "") + (blk === s.selBlock ? " sel" : ""), title: `byte ${i}` }, v);
            })));
        };
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Componentes", h("small", null, `A: ${la} bytes · B: ${lb} bytes`)), h("div", { className: "eoc-row" }, h("label", null, "Bloques"), segmented([["1", "1 · 128 b"], ["2", "2 · 256 b"], ["3", "3 · 384 b"], ["4", "4 · 512 b"]].filter(([v]) => Number(v) <= maxBlocks), String(s.blocks), v => this.set({ blocks: Number(v), selBlock: 0 }))), h("div", { className: "eoc-row" }, h("label", null, "Desde A"), h("input", { type: "number", min: 0, max: Math.max(0, la - 16 * s.blocks), value: s.offA, className: "eoc-n", "aria-label": "Byte inicial en A", onChange: (e) => this.set({ offA: e.target.value }) }), h("label", { style: { marginLeft: "10px" } }, "Desde B"), h("input", { type: "number", min: 0, max: Math.max(0, lb - 16 * s.blocks), value: s.offB, className: "eoc-n", "aria-label": "Byte inicial en B", onChange: (e) => this.set({ offB: e.target.value }) })), (p === null || p === void 0 ? void 0 : p.hexA) ? strip(p.hexA, Number(s.offA) || 0, "A") : null, (p === null || p === void 0 ? void 0 : p.hexB) ? strip(p.hexB, Number(s.offB) || 0, "B") : null);
    }
    renderED(t) {
        const s = this.state;
        const b = t.blocks[s.selBlock] || t.blocks[0];
        const chainE = b.steps;
        const chainD = b.stepsD;
        return h("div", null, h("div", { className: "iad-table", role: "table" }, h("div", { className: "iad-tr head", role: "row" }, ["i", "K1_i (secreta)", "K2_i = P(A⊕K1)⊕B", "E(A)=B", "D(B)=A", "d_H(A,B)"].map(x => h("span", { key: x, role: "columnheader" }, x))), t.blocks.map((r) => h("button", { key: r.i, className: "iad-tr" + (r.i === s.selBlock ? " on" : ""), role: "row", onClick: () => this.setState({ selBlock: r.i }) }, h("span", null, r.i), h("code", { className: "truncate", title: r.k1 }, r.k1), h("code", { className: "truncate", title: r.k2 }, r.k2), h("span", { className: r.okE ? "ok" : "bad" }, r.okE ? "✓" : "✗"), h("span", { className: r.okD ? "ok" : "bad" }, r.okD ? "✓" : "✗"), h("span", null, r.ham)))), h("div", { className: "iad-chain" }, (s.dir === "E" ? chainE : chainD).map((st, i) => h("div", { key: s.dir + i, className: "iad-link", style: { animationDelay: i * 70 + "ms" } }, h("span", { className: "eoc-dot" }), h("div", { style: { minWidth: 0, flex: 1 } }, h("strong", null, st.label), st.hex ? h("code", { className: "eoc-out truncate", title: st.hex }, iadGroup(st.hex)) : h("small", null, "calculado en el motor"))))), h("div", { className: "eoc-tiles three" }, h("div", { className: "eoc-tile" + (t.allOK ? " good" : " bad") }, h("span", null, "Transporte"), h("strong", null, t.allOK ? "A ⇄ B" : "Falla"), h("small", null, `${t.blocks.length} bloque(s) · E y D exactos`)), h("div", { className: "eoc-tile" }, h("span", null, "Hamming A↔B"), h("strong", null, h(RollNum, { value: t.ham })), h("small", null, `de ${t.blocks.length * 128} bits · z = ${t.hamZ.toFixed(2)}`)), h("div", { className: "eoc-tile" }, h("span", null, "Correlación de bits"), h("strong", null, h(RollNum, { value: t.corr, digits: 3 })), h("small", null, "≈ 0 si A y B son independientes"))), h("div", { className: "iad-probe" }, h("label", null, "Prueba x"), h("input", { value: s.probe, spellCheck: false, maxLength: 32, className: "iad-probe-in" + (s.probe && !/^[0-9a-fA-F]{32}$/.test(s.probe) ? " bad" : ""), "aria-label": "Bloque de prueba (32 hex)",
            onChange: (e) => { const v = e.target.value.trim(); this.set({ probe: v }); } }), h("div", { className: "vs-kv" }, h("span", null, "E(x)"), h("code", { className: "truncate" }, iadGroup(t.probeE))), h("div", { className: "vs-kv" }, h("span", null, "D(x)"), h("code", { className: "truncate" }, iadGroup(t.probeD))), h("p", { className: "pi-hint" }, ic(t.probeRoundTrip ? "check" : "info", "small-icon"), t.probeRoundTrip ? "D(E(x)) = x y E(D(x)) = x: E y D son permutaciones inversas del espacio de 2^128 bloques." : "Ida y vuelta fallida")), h("p", { className: "vs-note eoc-note" }, ic("info", "small-icon"), "La clave transporta A → B: K1 es aleatoria y K2 = P(A ⊕ K1) ⊕ B. ", h("button", { className: "eoc-link", onClick: () => this.set({ seed: "" }) }, "Nueva clave")));
    }
    renderCalc(c) {
        const s = this.state;
        const z = (c.sacChi2 - c.sacDof) / Math.sqrt(2 * c.sacDof);
        const heat = (v) => { const d = Math.max(-1, Math.min(1, (v - 0.5) / 0.08)); const a = Math.abs(d); return d >= 0 ? `rgba(57,135,229,${0.12 + 0.85 * a})` : `rgba(217,89,38,${0.12 + 0.85 * a})`; };
        const wmax = Math.max(1, ...c.walsh.map((v) => Math.abs(v)));
        const hmax = Math.max(1, ...c.ddtHist);
        const tile = (label, value, sub, good) => h("div", { className: "eoc-tile" + (good === true ? " good" : good === false ? " bad" : "") }, h("span", null, label), h("strong", null, value), h("small", null, sub));
        return h("div", null, h("div", { className: "iad-sub" }, h("strong", null, "Jacobiano booleano"), h("code", null, "J_ij = Pr[ ∂_i E_j(x) = 1 ],  ∂_i E(x) = E(x) ⊕ E(x ⊕ e_i)")), h("div", { className: "iad-heatwrap" }, h("div", { className: "iad-heat", role: "img", "aria-label": "Matriz SAC 128×128 promediada en 32×32" }, c.sacGrid.flatMap((row, i) => row.map((v, j) => h("span", { key: i + "_" + j, style: { background: heat(v) }, title: `bits de entrada ${4 * i}–${4 * i + 3} → salida ${4 * j}–${4 * j + 3}: ${v.toFixed(3)}` })))), h("div", { className: "iad-legend" }, h("span", { className: "o" }, "< 0,5"), h("span", { className: "n" }, "0,5 ideal"), h("span", { className: "b" }, "> 0,5"))), h("div", { className: "eoc-tiles" }, tile("SAC media", h(RollNum, { value: c.sacMean, digits: 4 }), `ideal 0,5 · ${c.samples} muestras`, Math.abs(c.sacMean - 0.5) < 0.01), tile("Desviación máx.", h(RollNum, { value: c.sacMaxDev, digits: 3 }), `|J_ij − ½| · avalancha ${c.avalMin.toFixed(3)}–${c.avalMax.toFixed(3)}`), tile("χ² del SAC", h(RollNum, { value: c.sacChi2, digits: 1 }), `gl ${c.sacDof} · z = ${z.toFixed(2)}`, Math.abs(z) < 3), tile("No linealidad", `${c.nlMin}–${c.nlMax}`, `media ${c.nlMean.toFixed(1)} · cota bent ${c.nlBent}`), tile("Parseval", c.parseval ? "Σ W² = 2¹⁶" : "Falla", "en los 128 bits de salida", c.parseval), tile("Uniformidad δ", h(RollNum, { value: c.delta }), `Pr máx. de diferencial ${c.deltaP.toFixed(4)}`)), h("div", { className: "iad-sub" }, h("strong", null, "Espectro de Walsh–Hadamard"), h("code", null, "W_f(a) = Σ_u (−1)^{f(u) ⊕ a·u}"), h("label", { className: "iad-bitpick" }, "bit de salida", h("input", { type: "number", min: 0, max: 127, value: s.walshBit, className: "eoc-n", "aria-label": "Bit de salida", onChange: (e) => this.set({ walshBit: e.target.value }) }))), h("div", { className: "iad-walsh", role: "img", "aria-label": "Espectro de Walsh" }, c.walsh.map((v, i) => h("span", { key: i, className: v >= 0 ? "p" : "n", style: { height: `${(Math.abs(v) / wmax) * 50}%` }, title: `W(${i}) = ${v}` }))), h("div", { className: "iad-sub" }, h("strong", null, "Distribución de diferencias (DDT)"), h("code", null, "#{u : g(u) ⊕ g(u ⊕ Δ) = ∇}")), h("div", { className: "iad-ddt" }, c.ddtHist.map((n, i) => h("div", { key: i, className: "iad-ddt-col" }, h("span", { style: { height: `${Math.max(2, (Math.log1p(n) / Math.log1p(hmax)) * 100)}%` }, title: `${n} entradas valen ${2 * i}` }), h("i", null, 2 * i)))), h("p", { className: "vs-note eoc-note" }, ic(c.whiteningInvariant ? "check" : "info", "small-icon"), c.whiteningInvariant ? "Comprobado: ∂_i E = ∂_i P. Las claves de blanqueo K1, K2 no cambian las derivadas; la difusión la aporta solo P (AES-256)." : "La invariancia del blanqueo no se cumplió."));
    }
    renderAttack(at) {
        const s = this.state;
        const rate = at.trials / Math.max(at.elapsedMs / 1000, 1e-6);
        const maxL = Math.log10(65536);
        return h("div", null, h("div", { className: "eoc-row" }, h("label", null, "Pares conocidos"), segmented([["1", "1 par"], ["2", "2 pares"], ["3", "3 pares"], ["4", "4 pares"]], String(s.pairs), v => this.set({ pairs: Number(v) }))), h("div", { className: "iad-known" }, at.known.map((k, i) => h("code", { key: i }, `(x${i}, y${i}) = ${k}`))), h("div", { className: "iad-attack-hero" + (at.unique ? " won" : "") }, h("span", { className: "vs-beam", "aria-hidden": "true" }), h("div", null, h("span", null, "Claves consistentes"), h("strong", null, at.candidates.toLocaleString("es")), h("small", null, `de ${at.trials.toLocaleString("es")} probadas en ${at.elapsedMs.toFixed(1)} ms`)), h("div", null, h("span", null, "Clave real"), h("strong", { className: "mono" }, at.trueKey), h("small", null, at.unique ? "recuperada sin ambigüedad: attack done" : at.found ? "está entre los candidatos" : "no encontrada"))), at.sample.length ? h("div", { className: "iad-known" }, at.sample.map((k) => h("code", { key: k, className: k === at.trueKey ? "hit" : "" }, k))) : null, h("div", { className: "iad-sub" }, h("strong", null, "Candidatos según pares conocidos"), h("code", null, "E[#] = 1 + (2¹⁶ − 1) · 2^(−16(D−1))")), h("div", { className: "iad-bars" }, at.byPairs.map((n, i) => h("div", { key: i, className: "iad-barrow" + (i + 1 === s.pairs ? " on" : "") }, h("span", null, `${i + 1} par${i ? "es" : ""}`), h("div", { className: "iad-bartrack" }, h("i", { style: { width: `${Math.max(1.5, (Math.log10(n) / maxL) * 100)}%` } }), h("b", { style: { left: `${Math.min(100, (Math.log10(at.expected[i]) / maxL) * 100)}%` }, title: `esperado ${at.expected[i]}` })), h("code", null, n.toLocaleString("es"))))), h("div", { className: "iad-scale" }, h("div", { className: "iad-tr head" }, h("span", null, "Escenario"), h("span", null, "Trabajo"), h("span", null, `Tiempo a ${Math.round(rate / 1e6)} M claves/s`)), [["Juguete n = 16 (este ataque)", iadPow2(16), iadYears(65536 / rate)], ["Real n = 128 · ataque de Daemen / slide", iadPow2(64), iadYears(Math.pow(2, 64) / rate)], ["Real · búsqueda exhaustiva de K1", iadPow2(128), iadYears(Math.pow(2, 128) / rate)]]
            .map(([a, b, c]) => h("div", { key: a, className: "iad-tr" }, h("span", null, a), h("code", null, b), h("span", null, c)))), h("p", { className: "vs-note eoc-note" }, ic("info", "small-icon"), "Con un solo par (A, B) las 2¹⁶ claves son consistentes: conocer A y B no revela K1. En el sistema real de 128 bits eso son 2¹²⁸ claves igualmente posibles."));
    }
    renderVerify() {
        var _a;
        const s = this.state, p = s.preview, v = s.verification, py = p === null || p === void 0 ? void 0 : p.python, web = s.web;
        const pyTxt = !py ? "Python · …" : !py.available ? "Python · no detectado" : s.verifying ? "Python · verificando…" : v ? (v.verified ? `Python ${py.version} · coincide (${v.checked.length})` : `Python · difiere${((_a = v.mismatch) === null || _a === void 0 ? void 0 : _a.length) ? ": " + v.mismatch.join(", ") : v.error ? ": " + v.error : ""}`) : `Python ${py.version} · en espera`;
        return h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · motor"), h("span", { className: "eoc-engine" + ((py === null || py === void 0 ? void 0 : py.available) ? (v ? (v.verified ? " on" : " off") : "") : py ? " off" : "") }, pyTxt), h("span", { className: "eoc-engine" + (web ? (web.ok ? " on" : " off") : "") }, web ? (web.ok ? "Web Crypto · AES coincide" : "Web Crypto · difiere") : "Web Crypto · …"));
    }
    render() {
        const s = this.state, p = s.preview;
        const t = p === null || p === void 0 ? void 0 : p.transport;
        const why = !s.srcA || !s.srcB ? "Elige el código A y el código B." : (p === null || p === void 0 ? void 0 : p.error) ? p.error : "Guarda la clave y el análisis en codes/iad/ (y en tu carpeta de cr in) y lo muestra en el Explorador.";
        return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !s.busy)
                this.close(); } }, h("section", { className: "vs-dialog eoc-dialog iad-dialog" + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "iad-title" }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic("shield")), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "iad-title" }, h("span", { className: "eoc-tag" }, "IAD"), "In Attack Done"), h("p", null, "Cifrador por bloques entre dos códigos: E lleva un componente de A a uno de B y D lo devuelve. Con cálculo de derivadas booleanas, Walsh–Hadamard y un ataque real de texto conocido.")), outboxBtn(this, "In Attack Done", "In Attack Done"), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))), this.renderVerify(), h("div", { className: "vs-body" }, this.renderDiagram(), h("div", { className: "iad-slot" }, segmented([["a", s.srcA ? "Cambiar A" : "Cargar en A"], ["b", s.srcB ? "Cambiar B" : "Cargar en B"]], s.slot, v => this.setState({ slot: v }))), this.renderSource(), s.srcA && s.srcB && p ? this.renderComponents(p) : null, (p === null || p === void 0 ? void 0 : p.error) ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), p.error) : null, t ? h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), IAD_TABS.find(x => x[0] === s.tab)[1], h("small", null, s.tab === "ed" ? `bloque ${s.selBlock} · ${t.elapsedMs} ms` : s.tab === "calc" ? `E_0 · ${p.calculus.elapsedMs} ms` : "Even–Mansour de 16 bits")), segmented(IAD_TABS, s.tab, v => this.setState({ tab: v })), s.tab === "ed" ? this.renderED(t) : s.tab === "calc" ? this.renderCalc(p.calculus) : this.renderAttack(p.attack)) : null, s.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.error) : null, this.renderSaved()), h("footer", { className: "vs-foot" }, h("div", { className: "vs-action" }, h("span", { className: "vs-action-note" }, why), h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !t || s.busy, onClick: () => void this.compute(true) }, s.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), s.busy ? "Guardando…" : "Guardar y abrir carpeta")))), s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
    }
}
