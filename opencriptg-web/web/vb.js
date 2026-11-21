"use strict";
// Vertical breakdown — un código se descompone en 20 partes (key expansion), cada parte recibe una
// variable (k_i·x^(20−i)), juntas forman P(x), que se evalúa con rondas R(k_i, y) = y·m + k_i (m → c)
// y se deriva. Diagrama de rondas inspirado en Watermelon UI / Beautiful UI (pulso que recorre la cadena),
// adaptado a los tokens .vs-*.
const VB_SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹", VB_SUB = "₀₁₂₃₄₅₆₇₈₉";
function vbSup(n) { return String(n).split("").map(d => VB_SUP[+d]).join(""); }
function vbSub(n) { return String(n).split("").map(d => VB_SUB[+d]).join(""); }
function vbShort(s, n = 14) { return s.length > n ? s.slice(0, 6) + "…" + s.slice(-4) : s; }
function vbSym(sym) { return sym.replace(/k_(\d+)/g, (_, d) => "k" + vbSub(+d)); }
const VB_PRIME = "57896044618658097711785492504343953926634992332820282019728792003956564819949";
class VbStudio extends EocStudio {
    constructor(props) {
        super(props);
        this.state = { ...this.state, m: "", order: 1, encoding: "hex", numeric: false, selRound: 20, tsCheck: null };
    }
    toolIcon() { return "layers"; }
    set(patch) {
        const p = { ...patch };
        if (p.src) {
            p.m = "";
            p.selRound = 20;
        }
        delete p.salt;
        delete p.ops;
        this.setState({ ...p, saved: null, tsCheck: null }, () => this.schedule());
    }
    async compute(save) {
        const s = this.state, src = s.src;
        if (!src)
            return;
        const my = ++this.seq;
        if (save)
            this.setState({ busy: true });
        try {
            const r = await api("/api/vb", "POST", { action: save ? "save" : "run", value: src.value, codeId: src.codeId, variant: src.variant, label: src.label, file: src.file, m: s.m.trim(), order: s.order, encoding: s.encoding });
            if (my !== this.seq && !save)
                return;
            const patch = { preview: r, error: "", busy: false };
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
            this.setState(patch, () => { if (r.result)
                this.tsVerify(r.result); });
        }
        catch (e) {
            this.setState({ error: (e === null || e === void 0 ? void 0 : e.message) || String(e), busy: false });
            if (save)
                this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    // Tercer motor: TypeScript con BigInt recalcula P(m) y P^(n)(m) por suma directa de potencias.
    tsVerify(r) {
        try {
            const p = BigInt(VB_PRIME), m = BigInt("0x" + r.m), Z = BigInt(0), O = BigInt(1);
            const pow = (b, e) => { let x = O, y = b % p, k = e; while (k > 0) {
                if (k & 1)
                    x = x * y % p;
                y = y * y % p;
                k >>= 1;
            } return x; };
            const ev = (terms) => terms.reduce((acc, t) => (acc + BigInt(t.coef) * pow(m, t.exp)) % p, Z);
            const hx = (x) => x.toString(16).padStart(64, "0");
            this.setState({ tsCheck: { ok: hx(ev(r.expr)) === r.c && hx(ev(r.deriv)) === r.cd } });
        }
        catch (e) {
            this.setState({ tsCheck: { ok: false, error: (e === null || e === void 0 ? void 0 : e.message) || String(e) } });
        }
    }
    renderExpr(terms, name) {
        const s = this.state;
        return h("div", { className: "vb-expr", role: "math", "aria-label": name }, h("span", { className: "vb-fn" }, name, " = "), terms.map((t, i) => h("span", { key: i, className: "vb-term" + (t.sym.indexOf("k_") >= 0 && +t.sym.replace(/.*k_(\d+).*/, "$1") === s.selRound ? " on" : "") }, i ? h("i", null, " + ") : null, s.numeric ? (t.coef === "1" && t.exp > 0 ? "" : h("b", { title: t.coef }, vbShort(t.coef))) : (t.sym === "1" && t.exp > 0 ? "" : h("b", null, vbSym(t.sym))), t.exp > 0 ? ((s.numeric ? t.coef !== "1" : t.sym !== "1") ? "·" : "") + "x" + (t.exp > 1 ? vbSup(t.exp) : "") : "")));
    }
    renderDiagram(r) {
        const s = this.state;
        return h("section", { className: "vb-diagram", "aria-label": "Algoritmo: key expansion y rondas" }, h("div", { className: "vb-key" }, h("span", null, "key k"), h("code", { className: "truncate", title: s.src.value }, s.src.label)), h("div", { className: "vb-expansion" }, h("span", null, "key expansion"), h("small", null, `${r.bytes} bytes → 20 partes`)), h("div", { className: "vb-track" }, h("div", { className: "vb-row ks" }, h("span", { className: "vb-io" }), r.parts.map((p) => h("button", { key: p.i, className: "vb-k" + (s.selRound === p.i ? " on" : ""), onClick: () => this.setState({ selRound: p.i }), title: `k${p.i} = ${p.value} (bytes ${p.off}–${p.off + p.len - 1})` }, "k" + vbSub(p.i))), h("span", { className: "vb-io" })), h("div", { className: "vb-row arrows", "aria-hidden": "true" }, h("span", { className: "vb-io" }), r.parts.map((p) => h("span", { key: p.i, className: "vb-down" })), h("span", { className: "vb-io" })), h("div", { className: "vb-row rounds" }, h("span", { className: "vb-io m" }, "m"), r.rounds.map((x) => h("button", { key: x.i, className: "vb-r" + (s.selRound === x.i ? " on" : ""), style: { animationDelay: x.i * 90 + "ms" }, onClick: () => this.setState({ selRound: x.i }), "aria-label": `Ronda ${x.i}` }, h("span", null, "R(k" + vbSub(x.i) + ", ·)"))), h("span", { className: "vb-io c" }, "c"))));
    }
    renderShort(sh) {
        const pct = Math.min(100, (sh.have / sh.need) * 100);
        return h("section", { className: "vb-short", role: "alert" }, h("div", { className: "vb-short-top" }, ic("info"), h("strong", null, "No alcanza para 20 partes")), h("p", null, sh.message), h("div", { className: "vb-meter", "aria-label": `${sh.have} de ${sh.need} bytes` }, h("i", { style: { width: pct + "%" } }), h("span", null, `${sh.have} / ${sh.need} bytes`)), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Usa «Generar del catálogo» y elige, por ejemplo, SHA-256 o AES-256 (32 bytes) o un token largo."));
    }
    render() {
        var _a, _b;
        const s = this.state, p = s.preview, r = p === null || p === void 0 ? void 0 : p.result, v = p === null || p === void 0 ? void 0 : p.verification;
        const round = (_a = r === null || r === void 0 ? void 0 : r.rounds) === null || _a === void 0 ? void 0 : _a[s.selRound - 1];
        const part = (_b = r === null || r === void 0 ? void 0 : r.parts) === null || _b === void 0 ? void 0 : _b[s.selRound - 1];
        const ordName = ["", "P′", "P″", "P‴"][s.order];
        const tile = (label, ok, sub) => h("div", { className: "eoc-tile" + (ok ? " good" : " bad") }, h("span", null, label), h("strong", null, ok ? "✓" : "✗"), h("small", null, sub));
        const why = !s.src ? "Elige un código para empezar." : (p === null || p === void 0 ? void 0 : p.short) ? "El código no alcanza para 20 partes." : "Guarda las 20 partes, la expresión, su derivada y los codes en codes/vb/ y lo muestra en el Explorador.";
        return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !s.busy)
                this.close(); } }, h("section", { className: "vs-dialog eoc-dialog vb-dialog" + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "vb-title" }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic("layers")), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "vb-title" }, h("span", { className: "eoc-tag" }, "VB"), "Vertical breakdown"), h("p", null, "Descompone un código en 20 partes, añade a cada una su variable, las junta en una expresión algebraica convertida en code criptográfico y saca su derivada.")), outboxBtn(this, "Vertical breakdown", "Vertical breakdown"), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))), h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · motor (big.Int)"), h("span", { className: "eoc-engine" + (v ? (v.available ? (v.verified ? " on" : " off") : " off") : "") }, (p === null || p === void 0 ? void 0 : p.short) ? "Python · no aplica" : v ? (v.available ? (v.verified ? `Python ${v.version} · coincide (${v.checked.length})` : "Python · difiere: " + (v.mismatch || []).join(", ")) : "Python · no detectado") : "Python · …"), h("span", { className: "eoc-engine" + (s.tsCheck ? (s.tsCheck.ok ? " on" : " off") : "") }, (p === null || p === void 0 ? void 0 : p.short) ? "TypeScript BigInt · no aplica" : s.tsCheck ? (s.tsCheck.ok ? "TypeScript BigInt · coincide" : "TypeScript BigInt · difiere") : "TypeScript BigInt · …")), h("div", { className: "vs-body" }, this.renderSource(), s.src && (p === null || p === void 0 ? void 0 : p.short) ? this.renderShort(p.short) : null, r ? this.renderDiagram(r) : null, r && round ? h("div", { className: "vb-roundinfo" }, h("div", null, h("span", null, `Ronda ${round.i}`), h("code", null, `y${vbSub(round.i)} = y${vbSub(round.i - 1)}·m + k${vbSub(round.i)}`)), h("div", { className: "vs-kv" }, h("span", null, `k${vbSub(round.i)}`), h("code", { className: "truncate", title: part.value }, `${part.value}  ·  bytes ${part.off}–${part.off + part.len - 1} (${part.hex})`)), h("div", { className: "vs-kv" }, h("span", null, `y${vbSub(round.i)}`), h("code", { className: "truncate", title: round.y }, round.y)), h("div", { className: "vs-kv" }, h("span", null, `${ordName} parcial`), h("code", { className: "truncate", title: round.dy }, round.dy))) : null, r ? h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Las 20 partes con su variable", h("small", null, `${r.parts[0].len}–${r.parts[19].len} bytes por parte`)), h("div", { className: "vb-parts" }, r.parts.map((x) => h("button", { key: x.i, className: "vb-part" + (s.selRound === x.i ? " on" : ""), onClick: () => this.setState({ selRound: x.i }) }, h("span", { className: "vb-part-k" }, "k" + vbSub(x.i)), h("code", { className: "truncate", title: x.hex }, x.hex), h("strong", { className: "truncate", title: x.value }, vbShort(x.value, 12)), h("em", null, "k" + vbSub(x.i) + (x.exp === 0 ? "" : "·x" + (x.exp > 1 ? vbSup(x.exp) : ""))))))) : null, r ? h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Expresión → code criptográfico", h("small", null, "en GF(2²⁵⁵ − 19)")), h("div", { className: "eoc-row" }, h("label", null, "Mostrar"), segmented([["sym", "Variables"], ["num", "Números"]], s.numeric ? "num" : "sym", vv => this.setState({ numeric: vv === "num" }))), this.renderExpr(r.expr, "P(x)"), h("div", { className: "eoc-row" }, h("label", null, "m"), h("input", { className: "pi-name", value: s.m, spellCheck: false, placeholder: p.mDefault ? "derivado del código: SHA-256(\"OpencriptG/VB/m\" ‖ código) mod p" : "", "aria-label": "Punto de evaluación m", onChange: (e) => this.set({ m: e.target.value }) }), h("button", { className: "eoc-op", onClick: () => { const b = new Uint8Array(32); crypto.getRandomValues(b); this.set({ m: "0x" + Array.from(b, x => x.toString(16).padStart(2, "0")).join("") }); } }, "Aleatorio"), s.m ? h("button", { className: "eoc-op", onClick: () => this.set({ m: "" }) }, "Del código") : null), h("div", { className: "eoc-row" }, h("label", null, "Codificación"), segmented([["hex", "Hex"], ["base64", "Base64"], ["base64url", "Base64url"]], s.encoding, vv => this.set({ encoding: vv }))), h("div", { className: "pi-value vb-code" }, h("span", { className: "vs-beam", "aria-hidden": "true" }), h("span", { className: "vb-code-l" }, "c = P(m)"), h("code", { title: p.code }, p.code), h("button", { className: "vs-copy", "aria-label": "Copiar code", onClick: () => { var _a; void ((_a = navigator.clipboard) === null || _a === void 0 ? void 0 : _a.writeText(p.code)); this.toast("ok", "Code copiado"); } }, ic("copy", "small-icon")))) : null, r ? h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Derivada de la expresión", h("small", null, "misma cadena de rondas · coeficientes de Taylor")), h("div", { className: "eoc-row" }, h("label", null, "Orden"), segmented([["1", "P′ (1.ª)"], ["2", "P″ (2.ª)"], ["3", "P‴ (3.ª)"]], String(s.order), vv => this.set({ order: Number(vv) }))), this.renderExpr(r.deriv, ordName + "(x)"), h("div", { className: "pi-value vb-code" }, h("span", { className: "vb-code-l" }, ordName + "(m)"), h("code", { title: p.dcode }, p.dcode), h("button", { className: "vs-copy", "aria-label": "Copiar code de la derivada", onClick: () => { var _a; void ((_a = navigator.clipboard) === null || _a === void 0 ? void 0 : _a.writeText(p.dcode)); this.toast("ok", "Code de la derivada copiado"); } }, ic("copy", "small-icon"))), h("div", { className: "eoc-tiles vb-checks" }, tile("Rondas = Σ", r.checks.hornerEqSum, "la cadena R(kᵢ,·) da Σ coef·mᵉ"), tile("Derivada", r.checks.derivEqSum, `AD = ${ordName} simbólica`), tile("Taylor", r.checks.taylorShift, "P(m+1) = Σ P⁽ʲ⁾(m)/j!"), tile("Grado 20", r.checks.degreeOK, "P⁽²⁰⁾ = 20!, P⁽²¹⁾ = 0"), tile("Cobertura", r.checks.allPartsUsed, `${r.bytes} bytes, sin solaparse`)), h("p", { className: "vs-note eoc-note" }, ic("info", "small-icon"), "Cada ronda propaga tⱼ ← tⱼ·m + tⱼ₋₁ además de y ← y·m + kᵢ, así P⁽ʲ⁾(m) = j!·tⱼ sale de las mismas 20 rondas.")) : null, s.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.error) : null, this.renderSaved()), h("footer", { className: "vs-foot" }, h("div", { className: "vs-action" }, h("span", { className: "vs-action-note" }, why), h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !r || s.busy, onClick: () => void this.compute(true) }, s.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), s.busy ? "Guardando…" : "Guardar y abrir carpeta")))), s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
    }
}
