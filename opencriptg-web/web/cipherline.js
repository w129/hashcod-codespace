"use strict";
// CipherLine — Cryptographic Vector Engraving Engine. Ventana con tres modos (escena arquitectónica,
// referencia a grabado y verificación), lienzo SVG con zoom y desplazamiento, y Stroke Inspector.
// Inspector y lienzo inspirados en editores vectoriales y en los paneles de Beautiful UI / Watermelon UI,
// adaptados a los tokens .vs-* del proyecto.
const CL_LAYER_NAMES = { arquitectura: "Arquitectura", tejas: "Tejas", sombra: "Sombras", detalle: "Detalle", ladrillo: "Ladrillo", "árboles": "Árboles", fondo: "Fondo", rocas: "Rocas", agua: "Agua", reflejo: "Reflejos", suelo: "Suelo", contorno: "Contornos", "trama-1": "Trama 1", "trama-2": "Trama 2", "trama-3": "Trama 3" };
// Capa de trazos: solo se vuelve a dibujar cuando cambia la obra o las capas visibles.
class ClLayers extends React.Component {
    shouldComponentUpdate(n) { return n.art !== this.props.art || n.hidden !== this.props.hidden || n.marks !== this.props.marks; }
    render() {
        const a = this.props.art;
        const hidden = this.props.hidden || {};
        const marks = this.props.marks || {};
        const groups = {};
        for (const s of a.strokes)
            (groups[s.l] = groups[s.l] || []).push(s);
        return h("svg", { className: "cl-svg", viewBox: `0 0 ${a.width} ${a.height}`, width: a.width, height: a.height, role: "img", "aria-label": "Obra vectorial " + a.artId }, h("rect", { width: a.width, height: a.height, fill: "#ffffff" }), Object.keys(groups).map(l => h("g", { key: l, "data-layer": l, fill: "none", stroke: "#141414", strokeLinecap: "round", strokeLinejoin: "round", style: hidden[l] ? { display: "none" } : undefined }, groups[l].map((s) => h("path", { key: s.id, id: s.id, d: s.p, strokeWidth: s.w, stroke: marks[s.id] ? "#d95926" : undefined })))));
    }
}
let clPaperReady = false;
// Paper.js (MIT, empaquetado sin CDN): geometría del trazo editado — longitud, curvatura y datos de la ruta.
function clPaperMetrics(cp) {
    if (typeof paper === "undefined")
        return null;
    if (!clPaperReady) {
        paper.setup(new paper.Size(16, 16));
        clPaperReady = true;
    }
    const P = paper;
    const path = new P.Path({ insert: false, segments: [new P.Segment(new P.Point(cp[0][0], cp[0][1]), null, new P.Point(cp[1][0] - cp[0][0], cp[1][1] - cp[0][1])), new P.Segment(new P.Point(cp[3][0], cp[3][1]), new P.Point(cp[2][0] - cp[3][0], cp[2][1] - cp[3][1]), null)] });
    let kmax = 0;
    const c = path.curves[0];
    for (let k = 0; k <= 20; k++) {
        const v = Math.abs(c.getCurvatureAtTime(k / 20));
        if (isFinite(v))
            kmax = Math.max(kmax, v);
    }
    return { len: path.length, kmax, d: path.pathData };
}
// ── Diseño con VectorCraft (storytold/vectorcraft, MIT o Apache-2.0) ──
// El SVG que exporta VectorCraft se normaliza con Paper.js: formas → trazados, transformaciones aplicadas,
// curvas Bézier cúbicas absolutas en un lienzo de 600 px de ancho. Los rellenos se recortan con las formas que
// tienen encima (lo tapado no se graba) y se envían con su tono; los trazos, con su grosor.
let clPaperScope = null;
function clLuma(c) {
    var _a;
    if (!c)
        return 1;
    try {
        if (c.type === "gradient") {
            const st = ((_a = c.gradient) === null || _a === void 0 ? void 0 : _a.stops) || [];
            if (!st.length)
                return 0.5;
            let t = 0;
            st.forEach((x) => { t += clLuma(x.color); });
            return t / st.length;
        }
        return 0.2126 * c.red + 0.7152 * c.green + 0.0722 * c.blue;
    }
    catch {
        return 0.5;
    }
}
function clNormalizeSvg(svg) {
    if (typeof paper === "undefined")
        throw new Error("Paper.js no está disponible");
    if (!clPaperScope) {
        clPaperScope = new paper.PaperScope();
        clPaperScope.setup(new clPaperScope.Size(1, 1));
    }
    const P = clPaperScope;
    P.activate();
    P.project.clear();
    const root = P.project.importSVG(svg, { expandShapes: true, insert: true });
    if (!root)
        throw new Error("El diseño exportado no se pudo leer");
    let texts = 0;
    const items = [];
    const walk = (it) => {
        if (!it || it.visible === false)
            return;
        if (it.className === "PointText") {
            texts++;
            return;
        }
        if (it.className === "Path" || it.className === "CompoundPath") {
            if (!it.clipMask)
                items.push(it);
            return;
        }
        (it.children || []).forEach(walk);
    };
    walk(root);
    // geometría global (con las transformaciones de los grupos)
    const glob = items.map(it => { const c = it.clone({ insert: false }); c.applyMatrix = true; if (it.parent)
        c.transform(it.parent.globalMatrix); return { it, g: c }; });
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    glob.forEach(({ g }) => { const b = g.strokeBounds || g.bounds; if (!b || !isFinite(b.x))
        return; minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height); });
    if (!isFinite(minX) || maxX - minX < 1e-6)
        throw new Error("El diseño está vacío: dibuja algo antes de grabar");
    const pad = 18, k = Math.min((600 - 2 * pad) / (maxX - minX), (1400 - 2 * pad) / Math.max(1e-6, maxY - minY));
    const H = Math.ceil((maxY - minY) * k + 2 * pad);
    const mtx = new P.Matrix().translate(pad, pad).scale(k).translate(-minX, -minY);
    glob.forEach(o => o.g.transform(mtx));
    const cubicsOf = (path) => path.curves.map((cv) => cv.getValues().map((v) => Math.round(v * 1000) / 1000));
    const subPaths = (g) => g.className === "CompoundPath" ? g.children.slice() : [g];
    const out = [];
    const fills = glob.map(o => { var _a, _b; const fc = o.it.fillColor; const alpha = fc ? ((_a = fc.alpha) !== null && _a !== void 0 ? _a : 1) * ((_b = o.it.opacity) !== null && _b !== void 0 ? _b : 1) : 0; return fc && alpha > 0.05 && o.g.closed !== false ? alpha : 0; });
    const occlude = glob.length <= 400;
    glob.forEach((o, i) => {
        var _a, _b, _c;
        const it = o.it;
        if (fills[i]) {
            let vis = o.g.clone({ insert: false });
            if (occlude)
                for (let j = i + 1; j < glob.length; j++) {
                    if (!fills[j] || !glob[j].g.bounds.intersects(vis.bounds))
                        continue;
                    try {
                        const nv = vis.subtract(glob[j].g, { insert: false });
                        vis = nv;
                    }
                    catch { }
                    if (!vis || ((_a = vis.isEmpty) === null || _a === void 0 ? void 0 : _a.call(vis)))
                        break;
                }
            if (vis && !((_b = vis.isEmpty) === null || _b === void 0 ? void 0 : _b.call(vis))) {
                const tone = 1 - (1 - clLuma(it.fillColor)) * fills[i];
                subPaths(vis).forEach((sp) => { var _a; if ((_a = sp.curves) === null || _a === void 0 ? void 0 : _a.length)
                    out.push({ c: cubicsOf(sp), z: true, f: true, t: Math.round(tone * 1000) / 1000, s: false, w: 0 }); });
            }
        }
        const sc = it.strokeColor, sw = (it.strokeWidth || 0) * k;
        if (sc && sw > 0.05 && ((_c = sc.alpha) !== null && _c !== void 0 ? _c : 1) > 0.05) {
            // el trazo también queda tapado por los rellenos que tiene encima (división sin trazar: trace = false)
            let st = o.g.clone({ insert: false });
            if (occlude)
                for (let j = i + 1; j < glob.length && st; j++) {
                    if (!fills[j] || !glob[j].g.bounds.intersects(st.bounds))
                        continue;
                    try {
                        st = st.subtract(glob[j].g, { insert: false, trace: false });
                    }
                    catch { }
                }
            const leaves = [];
            const collect = (x) => { if (!x)
                return; if (x.className === "Path")
                leaves.push(x);
            else
                (x.children || []).forEach(collect); };
            collect(st);
            leaves.forEach((sp) => { var _a; if ((_a = sp.curves) === null || _a === void 0 ? void 0 : _a.length)
                out.push({ c: cubicsOf(sp), z: !!sp.closed, f: false, t: 1, s: true, w: Math.round(sw * 100) / 100 }); });
        }
    });
    P.project.clear();
    if (!out.length)
        throw new Error(texts ? "Solo hay texto: conviértelo en contornos en VectorCraft (Texto → Crear contornos)" : "El diseño no tiene formas visibles");
    return { design: { h: H, paths: out }, texts, paths: out.length };
}
function clDelta(t, eps, a, phi, b) {
    const s = Math.sin(Math.PI * t);
    let sum = 0;
    for (let k = 0; k < 3; k++)
        sum += a[k] * Math.sin(2 * Math.PI * b[k] * t + phi[k]);
    return eps * s * s * sum;
}
class CipherLineStudio extends EocStudio {
    constructor(props) {
        super(props);
        this.stage = null;
        this.drag = null;
        this.imgInput = null;
        this.svgInput = null;
        this.manInput = null;
        this.gen = 0;
        // ── VectorCraft dentro de CipherLine ──
        this.vcFrame = null;
        this.vcPoll = 0;
        this.vcSeq = 0;
        this.vcDoc = false;
        this.onWheel = (e) => { if (!this.state.art)
            return; e.preventDefault(); const r = this.stage.getBoundingClientRect(); this.zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); };
        this.stageRef = (el) => { if (this.stage)
            this.stage.removeEventListener("wheel", this.onWheel); this.stage = el; if (el)
            el.addEventListener("wheel", this.onWheel, { passive: false }); };
        this.state = { ...this.state, mode: props.tool === "verify" ? "verify" : props.tool === "reference" ? "reference" : props.tool === "prompt" ? "prompt" : props.tool === "design" ? "design" : "scene", scene: "puente", artId: "", version: 1, bases: ["2", "4", "16"], eps: 0.5, detail: 1, angle: 0,
            image: "", imageName: "", imageUrl: "", art: null, sel: null, hidden: {}, zoom: 1, tx: 0, ty: 0, generating: false, py: null, checking: false,
            vSvg: "", vSvgName: "", vMan: "", vManName: "", vUse: true, vRes: null, marks: {},
            prompt: "Un puente con dos pabellones sobre un lago, pinos altos a la izquierda, una pagoda de tres pisos al fondo y rocas a la derecha", refMode: "auto", vtracer: false,
            author: { sign: false, name: "", contact: "", statement: "" }, edits: {}, editing: false, draft: null, dragH: -1, geo: null, geoBusy: false, reg: null,
            design: null, designOpen: true, vcVisited: props.tool === "design", vcReady: false, vcErr: "", designBusy: false, designMeta: null };
    }
    toolIcon() { return "spark"; }
    set(patch) {
        const p = { ...patch };
        delete p.salt;
        delete p.ops;
        this.setState({ ...p, saved: null }, () => { if (this.state.mode !== "verify" && this.state.src) {
            clearTimeout(this.timer);
            this.timer = window.setTimeout(() => void this.generate(), p.src ? 0 : 450);
        } });
    }
    componentWillUnmount() { super.componentWillUnmount(); clearInterval(this.vcPoll); }
    body(action) {
        const s = this.state, src = s.src;
        return { action, mode: s.mode, scene: s.scene, value: (src === null || src === void 0 ? void 0 : src.value) || "", codeId: src === null || src === void 0 ? void 0 : src.codeId, label: src === null || src === void 0 ? void 0 : src.label, variant: src === null || src === void 0 ? void 0 : src.variant, artId: s.artId.trim(), version: Number(s.version) || 1,
            bases: s.bases.map((x) => Number(x) || 0), eps: Number(s.eps), detail: Number(s.detail), angle: Number(s.angle), image: s.mode === "reference" ? s.image : "",
            prompt: s.mode === "prompt" ? s.prompt : "", refMode: s.refMode, vtracer: s.vtracer, edits: s.edits, author: s.author, design: s.mode === "design" ? s.design : null };
    }
    async generate() {
        const s = this.state;
        if (!s.src || (s.mode === "reference" && !s.image) || (s.mode === "design" && !s.design))
            return;
        const my = ++this.gen;
        this.setState({ generating: true, error: "" });
        try {
            const r = await api("/api/cipherline", "POST", this.body("generate"));
            if (my !== this.gen)
                return;
            const keep = s.sel && r.strokes.find((x) => x.id === s.sel.id);
            this.setState({ art: r, generating: false, sel: keep || null, py: null, marks: {} }, () => { if (!s.art)
                this.fit(); });
        }
        catch (e) {
            if (my === this.gen)
                this.setState({ generating: false, error: (e === null || e === void 0 ? void 0 : e.message) || String(e) });
        }
    }
    vc() { var _a, _b; try {
        return ((_b = (_a = this.vcFrame) === null || _a === void 0 ? void 0 : _a.contentWindow) === null || _b === void 0 ? void 0 : _b.vectorcraft) || null;
    }
    catch {
        return null;
    } }
    vcLoaded() {
        clearInterval(this.vcPoll);
        const t0 = Date.now();
        this.vcPoll = window.setInterval(() => {
            if (this.vc()) {
                clearInterval(this.vcPoll);
                this.setState({ vcReady: true, vcErr: "" });
                void this.vcNewDoc();
            }
            else if (Date.now() - t0 > 90000) {
                clearInterval(this.vcPoll);
                this.setState({ vcErr: "VectorCraft no arrancó. Tu tarjeta gráfica debe admitir WebGPU o WebGL2." });
            }
        }, 400);
    }
    // al abrir, un documento del tamaño del lienzo de CipherLine (600 × 800 px) para empezar a dibujar ya
    async vcNewDoc() {
        const vc = this.vc();
        if (!vc || this.vcDoc)
            return;
        try {
            await vc.execute("file.new", { width: 600, height: 800 });
            this.vcDoc = true;
        }
        catch { }
    }
    async engraveDesign() {
        const vc = this.vc();
        if (!vc) {
            this.toast("err", "VectorCraft aún está cargando");
            return;
        }
        this.setState({ designBusy: true });
        try {
            vc.captureDownloads(true);
            const name = `cipherline-diseno-${++this.vcSeq}.svg`;
            const res = await vc.execute("file.saveCopy", { path: name, svg: { outlineText: true, decimals: 3, minify: true } });
            if (res && res.pending) {
                try {
                    await vc.request("ui.dialog.confirm", {});
                }
                catch { }
            }
            let bytes = null;
            for (let i = 0; i < 80 && !bytes; i++) {
                try {
                    bytes = vc.readFile(name);
                }
                catch {
                    await new Promise(r => setTimeout(r, 120));
                }
            }
            try {
                vc.captureDownloads(false);
            }
            catch { }
            if (!bytes)
                throw new Error("VectorCraft no entregó el SVG del diseño");
            const svg = new TextDecoder().decode(bytes);
            const n = clNormalizeSvg(svg);
            this.setState({ designBusy: false, designMeta: { paths: n.paths, texts: n.texts, bytes: bytes.length }, designOpen: false });
            this.set({ design: n.design, art: null, sel: null, edits: {} });
            if (!this.state.src)
                this.toast("ok", "Diseño listo: elige un código para grabarlo");
        }
        catch (e) {
            try {
                vc.captureDownloads(false);
            }
            catch { }
            this.setState({ designBusy: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo leer el diseño");
        }
    }
    importToDesign(f) {
        if (!f)
            return;
        if (f.size > 40 * 1048576) {
            this.toast("err", "Máximo 40 MB");
            return;
        }
        const vc = this.vc();
        if (!vc) {
            this.toast("err", "VectorCraft aún está cargando");
            return;
        }
        f.arrayBuffer().then(b => { vc.openFile(f.name, new Uint8Array(b)); this.setState({ designOpen: true }); this.toast("ok", "Abierto en VectorCraft: " + f.name); }, () => this.toast("err", "No se pudo leer el archivo"));
    }
    renderDesignPane() {
        const s = this.state;
        if (!s.vcVisited)
            return null;
        const active = s.mode === "design" && s.designOpen;
        return h("div", { className: "cl-vc" + (active ? "" : " hidden"), "aria-hidden": !active }, h("div", { className: "cl-vc-bar" }, h("span", { className: "cl-vc-step" }, h("b", null, "1"), "Diseña en VectorCraft"), h("span", { className: "cl-vc-arrow" }, "→"), h("span", { className: "cl-vc-step dim" }, h("b", null, "2"), "Grabado CipherLine"), h("span", { className: "sh-spacer" }), s.design ? h("button", { className: "vs-btn", onClick: () => this.setState({ designOpen: false }) }, "Ver grabado") : null, h("button", { className: "vs-primary", disabled: !s.vcReady || s.designBusy, onClick: () => void this.engraveDesign() }, s.designBusy ? h("span", { className: "vs-spin" }) : ic("spark", "small-icon"), s.designBusy ? "Leyendo diseño…" : "Grabar con CipherLine")), h("div", { className: "cl-vc-frame" }, h("iframe", { title: "VectorCraft", src: ocgUrl("/vectorcraft/?lang=es"), ref: (el) => { this.vcFrame = el; }, onLoad: () => this.vcLoaded(), allow: "clipboard-read; clipboard-write" }), !s.vcReady ? h("div", { className: "cl-vc-loading" }, s.vcErr ? [ic("info", "small-icon"), h("span", { key: "e" }, s.vcErr)] : [h("span", { key: "s", className: "vs-spin" }), h("span", { key: "t" }, "Cargando VectorCraft…")]) : null));
    }
    async checkPython() {
        this.setState({ checking: true });
        try {
            const r = await api("/api/cipherline", "POST", this.body("check"));
            this.setState({ py: r.python, checking: false });
        }
        catch (e) {
            this.setState({ checking: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async save() {
        this.setState({ busy: true });
        try {
            const r = await api("/api/cipherline", "POST", this.body("save"));
            this.setState({ busy: false, saved: r.saved });
            await this.props.app.refreshFiles();
            try {
                await revealSavedFile(r.saved.path, r.saved.external);
                this.toast("ok", "SVG, PDF y manifiesto guardados · carpeta abierta");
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
            let r;
            try {
                r = await api("/api/cipherline", "POST", { ...this.body("export"), format, expMode: "saveas" });
            }
            catch (e) {
                if (/solo está disponible en Windows/.test((e === null || e === void 0 ? void 0 : e.message) || ""))
                    r = await api("/api/cipherline", "POST", { ...this.body("export"), format, expMode: "downloads" });
                else
                    throw e;
            }
            if (!r.cancelled)
                this.toast("ok", "Exportado en " + r.saved);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo exportar");
        }
    }
    readFile(f, kind) {
        if (!f)
            return;
        const lim = kind === "image" ? 8 : 12;
        if (f.size > lim * 1024 * 1024) {
            this.toast("err", `Máximo ${lim} MB`);
            return;
        }
        const rd = new FileReader();
        if (kind === "image") {
            rd.onload = () => { const url = String(rd.result || ""); this.set({ image: url.split(",")[1] || "", imageName: f.name, imageUrl: url, art: null }); };
            rd.readAsDataURL(f);
        }
        else
            rd.onload = () => { const t = String(rd.result || ""); if (kind === "svg") {
                this.setState({ vSvg: t, vSvgName: f.name, vRes: null });
                this.loadSvgPreview(t);
            }
            else
                this.setState({ vMan: t, vManName: f.name, vRes: null }); };
        if (kind !== "image")
            rd.readAsText(f);
    }
    // Vista previa de un SVG de CipherLine cargado para verificar (sin ejecutar nada del archivo).
    loadSvgPreview(t) {
        try {
            const d = new DOMParser().parseFromString(t, "image/svg+xml");
            const root = d.documentElement;
            const vb = (root.getAttribute("viewBox") || "0 0 600 800").split(/\s+/).map(Number);
            const strokes = Array.from(d.querySelectorAll("path[id^='CLS-']")).map(p => ({ id: p.id, d: "", l: p.getAttribute("data-l") || "", w: Number(p.getAttribute("stroke-width")) || 0.5, p: p.getAttribute("d") || "", h: "", v: [0, 0, 0], phi: [0, 0, 0], len: 0 }));
            this.setState({ art: { artId: root.getAttribute("data-art-id") || "?", width: vb[2], height: vb[3], strokes, count: strokes.length, external: true, bases: [2, 4, 16], eps: Number(root.getAttribute("data-eps")) || 0, merkleRoot: root.getAttribute("data-merkle") || "" }, sel: null, marks: {} }, () => this.fit());
        }
        catch {
            this.toast("err", "No se pudo leer el SVG");
        }
    }
    async verify() {
        var _a;
        const s = this.state;
        if (!s.vSvg || !s.vMan) {
            this.toast("err", "Elige el SVG y su manifiesto");
            return;
        }
        this.setState({ busy: true });
        try {
            const r = await api("/api/cipherline", "POST", { action: "verify", svg: s.vSvg, manifest: s.vMan, useCode: s.vUse && !!s.src, value: ((_a = s.src) === null || _a === void 0 ? void 0 : _a.value) || "" });
            const marks = {};
            (r.verify.problems || []).forEach((p) => { marks[p.id] = true; });
            this.setState({ vRes: r, busy: false, marks });
        }
        catch (e) {
            this.setState({ busy: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo verificar");
        }
    }
    async loadRegistry() { try {
        const r = await api("/api/cipherline", "POST", { action: "registry" });
        this.setState({ reg: r });
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
    } }
    async geometry() {
        const t = this.state.sel;
        this.setState({ geoBusy: true });
        try {
            const r = await api("/api/cipherline", "POST", { ...this.body("geometry"), focus: (t === null || t === void 0 ? void 0 : t.id) || "" });
            this.setState({ geo: r.geometry, geoBusy: false });
        }
        catch (e) {
            this.setState({ geoBusy: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    applyEdit() {
        const s = this.state;
        if (!s.sel || !s.draft)
            return;
        const r2 = (x) => Math.round(x * 1000) / 1000;
        this.set({ edits: { ...s.edits, [s.sel.id]: s.draft.map((p) => [r2(p[0]), r2(p[1])]) }, editing: false, draft: null });
        this.toast("ok", "Trazo editado: se recalculan su CSG, su hash, la raíz Merkle y la firma");
    }
    toArt(cx, cy) { const r = this.stage.getBoundingClientRect(); const s = this.state; return [(cx - r.left - s.tx) / s.zoom, (cy - r.top - s.ty) / s.zoom]; }
    // ── lienzo ──
    fit() {
        const st = this.stage, a = this.state.art;
        if (!st || !a)
            return;
        const r = st.getBoundingClientRect();
        const z = Math.min((r.width - 24) / a.width, (r.height - 24) / a.height);
        this.setState({ zoom: z, tx: (r.width - a.width * z) / 2, ty: (r.height - a.height * z) / 2 });
    }
    zoomAt(f, cx, cy) {
        const st = this.stage;
        if (!st)
            return;
        const r = st.getBoundingClientRect();
        const px = cx !== null && cx !== void 0 ? cx : r.width / 2, py = cy !== null && cy !== void 0 ? cy : r.height / 2;
        const s = this.state;
        const z = Math.max(0.2, Math.min(12, s.zoom * f));
        const k = z / s.zoom;
        this.setState({ zoom: z, tx: px - (px - s.tx) * k, ty: py - (py - s.ty) * k });
    }
    // Busca el trazo más cercano al clic (los trazos miden < 1 px): espiral de radio creciente hasta ~6 px.
    hitTest(x, y) {
        for (let r = 0; r <= 6; r += 1.5) {
            const steps = r === 0 ? 1 : 12;
            for (let k = 0; k < steps; k++) {
                const a = 2 * Math.PI * k / steps;
                const el = document.elementFromPoint(x + r * Math.cos(a), y + r * Math.sin(a));
                if (el && el.tagName === "path" && el.id && el.id.startsWith("CLS-"))
                    return el.id;
            }
        }
        return "";
    }
    pick(id) { var _a; const s = (_a = this.state.art) === null || _a === void 0 ? void 0 : _a.strokes.find((x) => x.id === id); if (s)
        this.setState({ sel: s }); }
    renderCanvas() {
        const s = this.state, a = s.art;
        return h("div", { className: "cl-stage", ref: this.stageRef, tabIndex: 0, "aria-label": "Lienzo: rueda para acercar, arrastra para mover, pulsa un trazo para inspeccionarlo",
            onMouseDown: (e) => { this.drag = { x: e.clientX, y: e.clientY, tx: s.tx, ty: s.ty, moved: false }; },
            onMouseMove: (e) => { if (this.state.dragH >= 0) {
                const q = this.toArt(e.clientX, e.clientY);
                const dr = this.state.draft.slice();
                dr[this.state.dragH] = q;
                this.setState({ draft: dr });
                return;
            } const d = this.drag; if (!d)
                return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!d.moved && Math.hypot(dx, dy) > 4)
                d.moved = true; if (d.moved)
                this.setState({ tx: d.tx + dx, ty: d.ty + dy }); },
            onMouseUp: (e) => { if (this.state.dragH >= 0) {
                this.setState({ dragH: -1 });
                this.drag = null;
                return;
            } const d = this.drag; this.drag = null; if (d && !d.moved) {
                const id = this.hitTest(e.clientX, e.clientY);
                if (id)
                    this.pick(id);
            } },
            onMouseLeave: () => { this.drag = null; } }, a ? h("div", { className: "cl-world", style: { transform: `translate(${s.tx}px, ${s.ty}px) scale(${s.zoom})` } }, h(ClLayers, { art: a, hidden: s.hidden, marks: s.marks }), s.sel ? h("svg", { className: "cl-overlay", viewBox: `0 0 ${a.width} ${a.height}`, width: a.width, height: a.height }, h("path", { d: s.sel.p, fill: "none", stroke: "#3987e5", strokeWidth: Math.max(2.2, s.sel.w * 3), strokeLinecap: "round", opacity: s.editing ? 0.35 : 0.85 }), s.editing && s.draft ? (() => {
            const m = clPaperMetrics(s.draft);
            const hs = 6 / s.zoom;
            return [
                h("path", { key: "poly", d: `M${s.draft.map((p) => p.join(" ")).join("L")}`, fill: "none", stroke: "#8a8f98", strokeWidth: 1 / s.zoom, strokeDasharray: `${4 / s.zoom} ${3 / s.zoom}` }),
                m ? h("path", { key: "prev", d: m.d, fill: "none", stroke: "#d95926", strokeWidth: Math.max(1.6 / s.zoom, s.sel.w * 2), strokeLinecap: "round" }) : null,
                ...s.draft.map((p, i) => h("circle", { key: i, cx: p[0], cy: p[1], r: hs, className: "cl-handle" + (i === 0 || i === 3 ? " end" : ""), style: { pointerEvents: "all" }, onMouseDown: (e) => { e.stopPropagation(); e.preventDefault(); this.setState({ dragH: i }); } }))
            ];
        })() : null) : null)
            : h("div", { className: "cl-empty" }, s.generating ? h("span", { className: "viewer-spinner" }) : ic("spark"), h("strong", null, s.generating ? "Construyendo trazos…" : s.mode === "verify" ? "Carga un SVG de CipherLine y su manifiesto" : "Elige un código para empezar"), h("span", null, s.mode === "reference" ? "y una imagen de referencia (PNG, JPEG o GIF)." : s.mode === "verify" ? "Los trazos alterados se marcarán en naranja." : "Cada código genera una obra distinta y reproducible.")), a ? h("div", { className: "cl-tools" }, h("button", { className: "vs-copy", title: "Acercar", "aria-label": "Acercar", onClick: () => this.zoomAt(1.3) }, ic("plus", "small-icon")), h("button", { className: "vs-copy", title: "Alejar", "aria-label": "Alejar", onClick: () => this.zoomAt(1 / 1.3) }, h("span", { className: "cl-minus" }, "−")), h("button", { className: "vs-copy", title: "Ajustar", "aria-label": "Ajustar a la ventana", onClick: () => this.fit() }, ic("grid", "small-icon")), h("span", { className: "cl-zoom" }, Math.round(s.zoom * 100) + " %")) : null, s.generating && a ? h("div", { className: "cl-busy" }, h("span", { className: "vs-spin" }), "Actualizando…") : null);
    }
    renderInspector() {
        const s = this.state, a = s.art, t = s.sel;
        if (!a)
            return h("aside", { className: "cl-insp" }, h("div", { className: "cl-insp-empty" }, h("strong", null, "Stroke Inspector"), h("span", null, "Aquí verás la construcción de cada trazo.")));
        const b = a.bases || [2, 4, 16];
        const layers = {};
        a.strokes.forEach((x) => { layers[x.l] = (layers[x.l] || 0) + 1; });
        const plot = t && !a.external ? (() => {
            const W = 240, H = 64, bound = Math.max(1e-6, a.eps * Math.sqrt(3));
            let d = "";
            for (let k = 0; k <= 120; k++) {
                const tt = k / 120;
                const y = clDelta(tt, a.eps, t.v, t.phi, b);
                d += (k ? "L" : "M") + (tt * W).toFixed(1) + " " + (H / 2 - y / bound * (H / 2 - 4)).toFixed(1);
            }
            return h("svg", { className: "cl-plot", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "δ(t) del trazo" }, h("line", { x1: 0, x2: W, y1: H / 2, y2: H / 2, className: "zero" }), h("line", { x1: 0, x2: W, y1: 4, y2: 4, className: "bound" }), h("line", { x1: 0, x2: W, y1: H - 4, y2: H - 4, className: "bound" }), h("path", { d, className: "curve" }));
        })() : null;
        const row = (k, v, mono = true) => h("div", { className: "cl-row" }, h("span", null, k), h(mono ? "code" : "strong", { title: typeof v === "string" ? v : "" }, v));
        return h("aside", { className: "cl-insp" }, h("div", { className: "cl-insp-head" }, h("strong", null, "Stroke Inspector"), t ? h("span", { className: "vs-variant" }, t.id) : null), t ? h("div", { className: "cl-insp-body", key: t.id }, row("Stroke ID", t.id), row("Bases", `${b[0]} · ${b[1]} · ${b[2]}`), row("Modelo", "DVCB / CSG"), row("Tipo de trazo", "Curva Bézier cúbica", false), row("Capa", CL_LAYER_NAMES[t.l] || t.l, false), !a.external ? row("Longitud", `${t.len} px`) : null, !a.external ? row("V̂", t.v.map((x) => x.toFixed(4)).join(" · ")) : null, !a.external ? row("φ (°)", t.phi.map((x) => (x * 180 / Math.PI).toFixed(1)).join(" · ")) : null, !a.external ? row("d_i (HMAC)", t.d + "…") : null, plot ? h("div", { className: "cl-plotbox" }, h("span", null, `δ(t) · |δ| ≤ ε√3 = ${(a.eps * Math.sqrt(3)).toFixed(2)} px`), plot) : null, !a.external ? (() => {
            const m = clPaperMetrics(s.editing && s.draft ? s.draft : t.cp);
            return h("div", { className: "cl-edit" }, m ? h("div", { className: "cl-row" }, h("span", null, "Paper.js"), h("code", null, `${m.len.toFixed(2)} px · κmáx ${m.kmax.toFixed(4)}`)) : null, s.editing ? h("div", { className: "cl-edit-btns" }, h("button", { className: "vs-btn primary", onClick: () => this.applyEdit() }, ic("check", "small-icon"), "Aplicar edición"), h("button", { className: "vs-btn", onClick: () => this.setState({ editing: false, draft: null }) }, "Cancelar"))
                : h("div", { className: "cl-edit-btns" }, h("button", { className: "vs-btn", onClick: () => this.setState({ editing: true, draft: t.cp.map((p) => p.slice()) }) }, ic("code", "small-icon"), "Editar puntos (Paper.js)"), s.edits[t.id] ? h("button", { className: "vs-btn", onClick: () => { const ne = { ...s.edits }; delete ne[t.id]; this.set({ edits: ne }); } }, "Restablecer") : null), s.editing ? h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Arrastra los 4 puntos de control (los extremos son los cuadrados) y aplica: el trazo conserva su HMAC y su δ(t).") : null);
        })() : null, t.h ? h("div", { className: "cl-hash" }, h("span", null, "Hash del trazo · SHA-256(0x00 ‖ canónica)"), h("code", null, t.h), h("button", { className: "vs-btn", onClick: () => void this.copy(t.h, "Hash copiado") }, ic("copy", "small-icon"), "Copiar")) : null)
            : h("p", { className: "cl-hint" }, ic("info", "small-icon"), "Pulsa cualquier línea del dibujo para ver su construcción."), !a.external ? h("div", { className: "cl-geo" }, h("button", { className: "vs-btn", disabled: s.geoBusy, onClick: () => void this.geometry() }, s.geoBusy ? h("span", { className: "vs-spin" }) : ic("chart", "small-icon"), "Análisis geométrico (Python)"), s.geo ? (s.geo.available ? h("div", { className: "cl-insp-body" }, h("div", { className: "cl-row" }, h("span", null, "Motor"), h("strong", null, s.geo.engine)), h("div", { className: "cl-row" }, h("span", null, "Longitud total"), h("code", null, `${Math.round(s.geo.totalLength).toLocaleString("es")} px`)), h("div", { className: "cl-row" }, h("span", null, "Curvatura máx."), h("code", null, s.geo.maxCurvature.toFixed(4))), s.geo.focus ? h("div", { className: "cl-row" }, h("span", null, t ? t.id : "Trazo"), h("code", null, `${s.geo.focus.length.toFixed(2)} px · κ ${s.geo.focus.maxCurvature.toFixed(4)}${s.geo.focus.intersections !== null ? " · " + s.geo.focus.intersections + " cruces" : ""}`)) : null, /estándar/.test(s.geo.engine) ? h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Instala svgpathtools para el análisis con intersecciones: pip install svgpathtools") : null) : h("p", { className: "pi-warn" }, ic("info", "small-icon"), "Python no detectado")) : null) : null, Object.keys(s.edits).length ? h("p", { className: "cl-edits" }, ic("code", "small-icon"), `${Object.keys(s.edits).length} trazo(s) editado(s) · se registran en el manifiesto`, h("button", { className: "eoc-link", onClick: () => this.set({ edits: {} }) }, "Deshacer todas")) : null, a.author ? h("div", { className: "cl-authorbox" }, ic("shield", "small-icon"), h("div", null, h("strong", null, a.author.name), h("small", null, "Autoría firmada · clave " + a.author.publicKey.slice(0, 12) + "…"))) : null, h("div", { className: "cl-insp-head" }, h("strong", null, "Obra")), h("div", { className: "cl-insp-body" }, row("ID", a.artId), row("Trazos", a.count.toLocaleString("es")), row("Raíz Merkle", a.merkleRoot ? a.merkleRoot.slice(0, 24) + "…" : "—"), a.publicKey ? row("Firma Ed25519", a.publicKey.slice(0, 16) + "…") : null, a.keyFp ? row("Huella de K_D", a.keyFp) : null), h("div", { className: "cl-insp-head" }, h("strong", null, "Capas")), h("div", { className: "cl-layers" }, Object.keys(layers).map(l => h("label", { key: l, className: "cl-layer" + (s.hidden[l] ? " off" : "") }, h("input", { type: "checkbox", checked: !s.hidden[l], onChange: () => this.setState({ hidden: { ...s.hidden, [l]: !s.hidden[l] } }) }), h("span", null, CL_LAYER_NAMES[l] || l), h("small", null, layers[l])))));
    }
    renderControls() {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j;
        const s = this.state;
        const params = [h("section", { className: "vs-step", key: "p" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Cryptographic Stroke Geometry"), h("div", { className: "cl-field" }, h("label", null, "ID de la obra"), h("input", { className: "pi-scope", value: s.artId, placeholder: "automático", maxLength: 48, spellCheck: false, onChange: (e) => this.set({ artId: e.target.value }) }), h("label", null, "Versión"), h("input", { className: "eoc-n", type: "number", min: 1, value: s.version, onChange: (e) => this.set({ version: e.target.value }) })), h("div", { className: "cl-field" }, h("label", null, "Bases"), s.bases.map((v, i) => h("input", { key: i, className: "eoc-n cl-base", type: "number", min: 0.5, max: 64, step: 0.5, value: v, "aria-label": "Base " + (i + 1), onChange: (e) => { const nb = s.bases.slice(); nb[i] = e.target.value; this.set({ bases: nb }); } }))), h("div", { className: "cl-field" }, h("label", null, "Amplitud ε"), h("input", { type: "range", min: 0, max: 1.5, step: 0.05, value: s.eps, className: "qr-range", "aria-label": "Amplitud ε", onChange: (e) => this.set({ eps: Number(e.target.value) }) }), h("span", { className: "qr-scale" }, `${Number(s.eps).toFixed(2)} px`)), h("div", { className: "cl-author" }, h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: s.author.sign, onChange: (e) => this.set({ author: { ...s.author, sign: e.target.checked } }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Firmar como autor con mi code"), s.author.sign ? h("div", { className: "cl-author-f" }, h("input", { className: "pi-scope", value: s.author.name, maxLength: 120, placeholder: "Nombre del autor", "aria-label": "Nombre del autor", onChange: (e) => this.set({ author: { ...s.author, name: e.target.value } }) }), h("input", { className: "pi-scope", value: s.author.contact, maxLength: 160, placeholder: "Contacto (opcional)", "aria-label": "Contacto", onChange: (e) => this.set({ author: { ...s.author, contact: e.target.value } }) }), h("input", { className: "pi-scope", value: s.author.statement, maxLength: 400, placeholder: "Declaración (por defecto: Obra original creada con CipherLine)", "aria-label": "Declaración de autoría", onChange: (e) => this.set({ author: { ...s.author, statement: e.target.value } }) }), h("p", { className: "pi-hint" }, ic("shield", "small-icon"), "La firma usa una clave Ed25519 que sale de tu code: solo quien tiene el code puede firmar como tú. Es una prueba técnica que respalda un registro de derechos de autor; el registro legal lo otorga la oficina competente (en RD, la ONDA).")) : null, h("button", { className: "eoc-link", onClick: () => void this.loadRegistry() }, "Ver registro de obras"), s.reg ? h("div", { className: "cl-reg" }, h("div", { className: "cl-reg-head " + (s.reg.chainOk ? "ok" : "bad") }, s.reg.chainOk ? "✓ Cadena del registro íntegra" : "✗ La cadena del registro fue alterada", h("small", null, `${s.reg.entries.length} obra(s)`)), s.reg.entries.slice(-8).reverse().map((e) => h("div", { key: e.n, className: "cl-reg-row" }, h("code", null, "#" + e.n), h("strong", { className: "truncate" }, e.artId), h("small", { className: "truncate" }, `${e.author} · ${relTime(e.created)}`)))) : null), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "δ(t) = ε·sin²(πt)·Σ a_k·sin(2π·b_k·t + φ_k) desplaza cada trazo por su normal; con ε pequeño la forma arquitectónica no cambia."))];
        if (s.mode === "verify")
            return [
                h("section", { className: "vs-step", key: "v" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Archivos a verificar"), h("input", { type: "file", accept: ".svg,image/svg+xml", style: { display: "none" }, ref: (el) => this.svgInput = el, onChange: (e) => { var _a; this.readFile((_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0], "svg"); e.target.value = ""; } }), h("input", { type: "file", accept: ".json,application/json", style: { display: "none" }, ref: (el) => this.manInput = el, onChange: (e) => { var _a; this.readFile((_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0], "man"); e.target.value = ""; } }), h("button", { className: "cl-file", onClick: () => { var _a; return (_a = this.svgInput) === null || _a === void 0 ? void 0 : _a.click(); } }, ic("file", "small-icon"), h("span", { className: "truncate" }, s.vSvgName || "Elegir SVG…")), h("button", { className: "cl-file", onClick: () => { var _a; return (_a = this.manInput) === null || _a === void 0 ? void 0 : _a.click(); } }, ic("file", "small-icon"), h("span", { className: "truncate" }, s.vManName || "Elegir manifiesto .json…")), h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: s.vUse, onChange: (e) => this.setState({ vUse: e.target.checked }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Regenerar la geometría con el código elegido"), h("button", { className: "vs-btn primary bt-go", disabled: s.busy || !s.vSvg || !s.vMan, onClick: () => void this.verify() }, s.busy ? h("span", { className: "vs-spin dark" }) : ic("shield", "small-icon"), "Verificar obra"), s.vRes ? (() => {
                    var _a, _b;
                    const v = s.vRes.verify;
                    const ok = v.signatureOk && v.rootOk && !((_a = v.problems) === null || _a === void 0 ? void 0 : _a.length);
                    return h("div", { className: "cl-verdict " + (ok ? "ok" : "bad") }, h("strong", null, ok ? "Obra íntegra" : "La obra no coincide con su manifiesto"), h("ul", null, h("li", { className: v.signatureOk ? "ok" : "bad" }, (v.signatureOk ? "✓" : "✗") + " Firma Ed25519 del manifiesto"), h("li", { className: v.rootOk ? "ok" : "bad" }, (v.rootOk ? "✓" : "✗") + " Raíz Merkle de los trazos"), h("li", { className: v.ok === v.strokes ? "ok" : "bad" }, `${v.ok.toLocaleString("es")} de ${v.strokes.toLocaleString("es")} trazos con su hash`), v.authorOk !== undefined && v.authorOk !== null ? h("li", { className: v.authorOk ? "ok" : "bad" }, (v.authorOk ? "✓" : "✗") + ` Firma de autoría${v.authorName ? " de " + v.authorName : ""}`) : null, v.authorIsCode !== undefined && v.authorIsCode !== null ? h("li", { className: v.authorIsCode ? "ok" : "bad" }, (v.authorIsCode ? "✓" : "✗") + " La clave de autor sale del code elegido") : null, v.reproducible !== undefined && v.reproducible !== null ? h("li", { className: v.reproducible ? "ok" : "bad" }, (v.reproducible ? "✓" : "✗") + ` Geometría regenerada con el código (${v.regenerated.toLocaleString("es")})`) : null), ((_b = v.problems) === null || _b === void 0 ? void 0 : _b.length) ? h("div", { className: "cl-problems" }, v.problems.slice(0, 30).map((p) => h("button", { key: p.id + p.status, onClick: () => this.pick(p.id) }, h("code", null, p.id), " ", p.status))) : null);
                })() : null)
            ];
        if (s.mode === "design")
            return [
                h("section", { className: "vs-step", key: "d" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Diseño vectorial"), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Dibuja con las herramientas de VectorCraft (pluma, formas, buscatrazos, degradados…) y pulsa «Grabar con CipherLine»: los rellenos se convierten en tramas de grabado según su tono y los contornos en trazos, todos derivados de tu código, con hash, raíz Merkle y firma."), h("div", { className: "cl-vc-status" + (s.vcReady ? " ok" : s.vcErr ? " bad" : "") }, h("i", null), s.vcReady ? "VectorCraft listo" : s.vcErr ? "VectorCraft no disponible" : "Cargando VectorCraft…"), h("div", { className: "cl-edit-btns" }, h("button", { className: "vs-btn", onClick: () => this.setState({ designOpen: true }) }, ic("code", "small-icon"), s.designOpen ? "Diseñando" : "Volver al diseño"), h("button", { className: "vs-btn", disabled: !s.vcReady, onClick: () => { var _a; return (_a = this.imgInput) === null || _a === void 0 ? void 0 : _a.click(); } }, ic("folder", "small-icon"), "Abrir SVG/PDF…"), h("input", { type: "file", accept: ".svg,.svgz,.pdf,.ai,.eps,.vectorcraft,image/svg+xml", style: { display: "none" }, ref: (el) => this.imgInput = el, onChange: (e) => { var _a; this.importToDesign((_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0]); e.target.value = ""; } })), h("button", { className: "vs-btn primary bt-go", disabled: !s.vcReady || s.designBusy, onClick: () => void this.engraveDesign() }, s.designBusy ? h("span", { className: "vs-spin dark" }) : ic("spark", "small-icon"), s.design ? "Volver a grabar el diseño" : "Grabar con CipherLine"), s.designMeta ? h("p", { className: "pi-hint" }, ic("check", "small-icon"), `Diseño leído: ${s.designMeta.paths.toLocaleString("es")} trazados${s.designMeta.texts ? ` · ${s.designMeta.texts} texto(s) sin convertir` : ""}. El texto se convierte en contornos al grabar.`) : null, h("div", { className: "cl-field" }, h("label", null, "Densidad de trama"), h("input", { type: "range", min: 0.5, max: 2, step: 0.1, value: s.detail, className: "qr-range", onChange: (e) => this.set({ detail: Number(e.target.value) }) }), h("span", { className: "qr-scale" }, Number(s.detail).toFixed(1) + "×")), h("div", { className: "cl-field" }, h("label", null, "Ángulo de trama"), h("input", { type: "range", min: -45, max: 45, step: 5, value: s.angle, className: "qr-range", onChange: (e) => this.set({ angle: Number(e.target.value) }) }), h("span", { className: "qr-scale" }, s.angle + "°"))),
                ...params
            ];
        const plan = (_b = (_a = s.art) === null || _a === void 0 ? void 0 : _a.info) === null || _b === void 0 ? void 0 : _b.plan;
        if (s.mode === "prompt")
            return [
                h("section", { className: "vs-step", key: "t" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Descripción de la escena"), h("textarea", { className: "qr-text cl-prompt", value: s.prompt, rows: 5, maxLength: 2000, placeholder: "Describe la escena: un puente en arco sobre un río, una pagoda de cinco pisos a la derecha…", "aria-label": "Descripción de la escena", onChange: (e) => this.set({ prompt: e.target.value }) }), h("div", { className: "ti-chips" }, [["Puente y pagoda", "Un puente con dos pabellones sobre un lago, pinos altos a la izquierda, una pagoda de tres pisos al fondo y rocas a la derecha"], ["Templo nocturno", "Templo grande en el centro con escaleras, dos faroles delante, un torii a la izquierda, árboles a la derecha, luna y aves"], ["Río con barca", "Río con un puente en arco, una barca, nubes, sol, pagoda de cinco pisos a la derecha y pinos al fondo"]].map(([l, t]) => h("button", { key: l, className: "lk-chip", onClick: () => this.set({ prompt: t }) }, l))), plan ? h("div", { className: "cl-plan" }, h("span", null, "Entendí:"), plan.items.map((it, i) => h("span", { key: i, className: "cl-plan-item" }, `${it.count > 1 ? it.count + " × " : ""}${it.label}${it.tiers ? " · " + it.tiers + " pisos" : ""}${it.arch ? " · en arco" : ""}${it.pos ? " · " + it.pos : ""}${it.depth !== "medio" ? " · " + it.depth : ""}${it.size > 1.1 ? " · grande" : it.size < 0.9 ? " · pequeño" : ""}`)), ((_c = plan.unknown) === null || _c === void 0 ? void 0 : _c.length) ? h("p", { className: "pi-warn" }, ic("info", "small-icon"), "No reconocí: " + plan.unknown.join(", ") + ". Prueba con puente, pagoda, pabellón, templo, edificio, pinos, árboles, rocas, montañas, lago, río, farol, barca, torii, nubes, aves, sol, luna o escaleras.") : null) : null, h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Funciona sin conexión: un analizador de español convierte la descripción en un plan de escena (objetos, cantidades, posiciones, profundidad, tamaños y pisos) y el motor estructural la dibuja.")),
                ...params
            ];
        return [
            s.mode === "scene" ? h("section", { className: "vs-step", key: "s" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Escena"), h("div", { className: "cl-scenes" }, [["puente", "Puente y pabellones"], ["templo", "Templo"], ["lago", "Lago y montañas"]].map(([k, l]) => h("button", { key: k, className: "cl-scene" + (s.scene === k ? " on" : ""), onClick: () => this.set({ scene: k }) }, h("span", { className: "cl-scene-art " + k, "aria-hidden": "true" }), l))))
                : h("section", { className: "vs-step", key: "r" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Imagen de referencia"), h("input", { type: "file", accept: "image/png,image/jpeg,image/gif", style: { display: "none" }, ref: (el) => this.imgInput = el, onChange: (e) => { var _a; this.readFile((_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0], "image"); e.target.value = ""; } }), h("button", { className: "cl-drop", onClick: () => { var _a; return (_a = this.imgInput) === null || _a === void 0 ? void 0 : _a.click(); }, onDragOver: (e) => e.preventDefault(), onDrop: (e) => { var _a, _b; e.preventDefault(); this.readFile((_b = (_a = e.dataTransfer) === null || _a === void 0 ? void 0 : _a.files) === null || _b === void 0 ? void 0 : _b[0], "image"); } }, s.imageUrl ? h("img", { src: s.imageUrl, alt: "Referencia" }) : ic("folder"), h("span", null, s.imageName || "Arrastra una foto o pulsa para elegirla")), h("div", { className: "cl-field" }, h("label", null, "Tipo"), segmented([["auto", "Automático"], ["linea", "Dibujo de líneas"], ["foto", "Foto"]], s.refMode, v => this.set({ refMode: v }))), ((_e = (_d = s.art) === null || _d === void 0 ? void 0 : _d.info) === null || _e === void 0 ? void 0 : _e.refKind) ? h("p", { className: "pi-hint" }, ic("check", "small-icon"), s.art.info.refKind === "linea" ? "Detectado: dibujo de líneas → se sigue la línea central de cada trazo de tinta (Zhang–Suen) con su grosor." : "Detectado: foto → bordes Canny y tramas que siguen la forma (tensor de estructura).") : null, s.refMode !== "linea" && ((_g = (_f = s.art) === null || _f === void 0 ? void 0 : _f.info) === null || _g === void 0 ? void 0 : _g.refKind) !== "linea" ? h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: s.vtracer, onChange: (e) => this.set({ vtracer: e.target.checked }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Siluetas con VTracer (Rust · más lento)") : null, ((_j = (_h = s.art) === null || _h === void 0 ? void 0 : _h.info) === null || _j === void 0 ? void 0 : _j.vtracer) ? h("p", { className: "pi-hint" }, ic("check", "small-icon"), `VTracer trazó ${s.art.info.vtracer.toLocaleString("es")} curvas de silueta.`) : null, h("div", { className: "cl-field" }, h("label", null, "Detalle"), h("input", { type: "range", min: 0.6, max: 1.8, step: 0.1, value: s.detail, className: "qr-range", onChange: (e) => this.set({ detail: Number(e.target.value) }) }), h("span", { className: "qr-scale" }, Number(s.detail).toFixed(1) + "×")), h("div", { className: "cl-field" }, h("label", null, "Ángulo de trama"), h("input", { type: "range", min: -45, max: 45, step: 5, value: s.angle, className: "qr-range", onChange: (e) => this.set({ angle: Number(e.target.value) }) }), h("span", { className: "qr-scale" }, s.angle + "°"))),
            ...params
        ];
    }
    render() {
        const s = this.state, a = s.art;
        const rust = a === null || a === void 0 ? void 0 : a.rust, py = s.py;
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · dibujo, CSG, SVG y PDF"), h("span", { className: "eoc-engine" + (rust ? (rust.verified ? " on" : " off") : "") }, rust ? (rust.verified ? `Rust WASM · ${rust.hmacOk.toLocaleString("es")} HMAC y raíz Merkle ✓` : "Rust WASM · difiere") : "Rust WASM · verificador"), h("button", { className: "eoc-engine cl-pybtn" + (py ? (py.verified ? " on" : " off") : ""), disabled: !a || a.external || s.checking, onClick: () => void this.checkPython() }, s.checking ? "Python · verificando geometría…" : py ? (py.verified ? `Python ${py.version} · geometría ✓ (máx. ${py.maxErr.toFixed(4)} px)` : py.available ? "Python · difiere" : "Python · no detectado") : "Python · verificar geometría"), h("span", { className: "eoc-engine on" }, "TypeScript · lienzo e inspector"));
        return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !s.busy)
                this.close(); } }, h("section", { className: "vs-dialog cl-dialog" + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "cl-title" }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic("spark")), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "cl-title" }, h("span", { className: "eoc-tag" }, "CL"), "CipherLine"), h("p", null, "Grabados vectoriales donde cada trazo es una Bézier cúbica construida a partir de tu código, con identificador, hash y una raíz Merkle firmada.")), outboxBtn(this, "CipherLine", "CipherLine"), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))), engines, h("div", { className: "cl-layout" }, h("div", { className: "cl-side" }, segmented([["scene", "Escena"], ["prompt", "Descripción"], ["design", "Diseño"], ["reference", "Referencia"], ["verify", "Verificar"]], s.mode, v => this.set({ mode: v, edits: {}, editing: false, draft: null, geo: null, art: v === "verify" || v === "design" || s.mode === "design" ? null : s.art, sel: null, marks: {}, vRes: null, vcVisited: s.vcVisited || v === "design" })), this.renderSource(), ...this.renderControls(), s.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.error) : null), s.mode === "design" && s.designOpen ? null : this.renderCanvas(), s.mode === "design" && s.designOpen ? null : this.renderInspector(), this.renderDesignPane()), h("footer", { className: "vs-foot" }, h("div", { className: "vs-action" }, h("div", { className: "cl-export" }, h("span", null, "Exportar"), [["svg", "SVG editable"], ["pdf", "PDF vectorial"], ["json", "Manifiesto JSON"]].map(([f, l]) => h("button", { key: f, className: "eoc-op", disabled: !a || a.external, onClick: () => void this.exportAs(f) }, l))), h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !a || a.external || s.busy, onClick: () => void this.save() }, s.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), s.busy ? "Guardando…" : "Guardar y abrir carpeta")))), s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
    }
}
