"use strict";
// Documentos → Markdown: convierte archivos (PDF, Office, OpenDocument, EPUB, HTML, RTF, texto, imágenes con
// OCR) a Markdown, los guarda cifrados y detecta si un documento es igual o comparte texto con otro.
// Análisis con álgebra lineal: coseno TF-IDF, novedad por Gram–Schmidt, SimHash, TextRank/PageRank.
// Patrones de referencia: dropzone con cola y tarjetas de veredicto (Watermelon UI), vista lista/detalle y
// comparación lado a lado (Beautiful UI); adaptados a los tokens .vs-* del proyecto.
const DOC_ACCEPT = ".pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.epub,.html,.htm,.xhtml,.rtf,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.log,.png,.jpg,.jpeg,.webp,.bmp,.gif,.tif,.tiff,.go,.py,.js,.ts,.java,.c,.cpp,.cs,.rs,.php,.rb,.sh,.sql,.coffee,.yaml,.yml,.toml,.ini,.css";
const DOC_IMG = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
const DOC_TONE = { identical: "bad", sametext: "bad", near: "bad", edited: "warn", contained: "warn", contains: "warn", large: "warn", letters: "warn", partial: "info", topic: "info" };
function pctS(x) { return Math.round((x || 0) * 100) + " %"; }
function kb(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
// ── Markdown → elementos React (sin innerHTML) ──
function mdInline(s, key) {
    const out = [];
    let i = 0;
    let buf = "";
    let k = 0;
    const push = () => { if (buf) {
        out.push(buf);
        buf = "";
    } };
    while (i < s.length) {
        const c = s[i];
        if (c === "\\" && i + 1 < s.length) {
            buf += s[i + 1];
            i += 2;
            continue;
        }
        if (c === "`") {
            const j = s.indexOf("`", i + 1);
            if (j > i) {
                push();
                out.push(h("code", { key: key + k++ }, s.slice(i + 1, j)));
                i = j + 1;
                continue;
            }
        }
        if (s.startsWith("**", i) || s.startsWith("__", i)) {
            const m = s.slice(i, i + 2);
            const j = s.indexOf(m, i + 2);
            if (j > i + 2) {
                push();
                out.push(h("strong", { key: key + k++ }, mdInline(s.slice(i + 2, j), key + k + "b")));
                i = j + 2;
                continue;
            }
        }
        if ((c === "*" || c === "_") && s[i + 1] !== " ") {
            const j = s.indexOf(c, i + 1);
            if (j > i + 1) {
                push();
                out.push(h("em", { key: key + k++ }, mdInline(s.slice(i + 1, j), key + k + "i")));
                i = j + 1;
                continue;
            }
        }
        if (s.startsWith("~~", i)) {
            const j = s.indexOf("~~", i + 2);
            if (j > i) {
                push();
                out.push(h("del", { key: key + k++ }, s.slice(i + 2, j)));
                i = j + 2;
                continue;
            }
        }
        if (c === "!" && s[i + 1] === "[") {
            const j = s.indexOf("](", i);
            const e = j > 0 ? s.indexOf(")", j) : -1;
            if (j > 0 && e > 0) {
                push();
                out.push(h("span", { key: key + k++, className: "md-img" }, "🖼 " + s.slice(i + 2, j)));
                i = e + 1;
                continue;
            }
        }
        if (c === "[") {
            const j = s.indexOf("](", i);
            const e = j > 0 ? s.indexOf(")", j) : -1;
            if (j > 0 && e > 0) {
                push();
                out.push(h("span", { key: key + k++, className: "md-link", title: s.slice(j + 2, e) }, mdInline(s.slice(i + 1, j), key + k + "l")));
                i = e + 1;
                continue;
            }
        }
        if (s.startsWith("  \n", i)) {
            push();
            out.push(h("br", { key: key + k++ }));
            i += 3;
            continue;
        }
        buf += c;
        i++;
    }
    push();
    return out;
}
function mdRender(md) {
    const lines = md.replace(/\r/g, "").split("\n");
    const out = [];
    let i = 0;
    let k = 0;
    const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
    while (i < lines.length) {
        const l = lines[i];
        const t = l.trim();
        if (!t) {
            i++;
            continue;
        }
        if (t.startsWith("```")) {
            const lang = t.slice(3).trim();
            const body = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith("```"))
                body.push(lines[i++]);
            i++;
            out.push(h("pre", { key: k++, className: "md-pre" }, lang ? h("span", { className: "md-lang" }, lang) : null, h("code", null, body.join("\n"))));
            continue;
        }
        const hm = /^(#{1,6})\s+(.*)$/.exec(t);
        if (hm) {
            out.push(h("h" + Math.min(6, hm[1].length), { key: k++, className: "md-h" }, mdInline(hm[2], "h" + k)));
            i++;
            continue;
        }
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
            out.push(h("hr", { key: k++ }));
            i++;
            continue;
        }
        if (t.startsWith("|") && i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1].trim())) {
            const head = cells(t);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].trim().startsWith("|"))
                rows.push(cells(lines[i++]));
            out.push(h("div", { key: k++, className: "md-tablewrap" }, h("table", { className: "md-table" }, h("thead", null, h("tr", null, head.map((c, j) => h("th", { key: j }, mdInline(c, "th" + j))))), h("tbody", null, rows.map((r, ri) => h("tr", { key: ri }, head.map((_, j) => h("td", { key: j }, mdInline(r[j] || "", "td" + ri + j)))))))));
            continue;
        }
        if (t.startsWith(">")) {
            const q = [];
            while (i < lines.length && lines[i].trim().startsWith(">"))
                q.push(lines[i++].trim().replace(/^>\s?/, ""));
            out.push(h("blockquote", { key: k++, className: "md-quote" }, mdRender(q.join("\n"))));
            continue;
        }
        if (/^(\s*)([-*+]|\d+[.)])\s+/.test(l)) {
            const items = [];
            while (i < lines.length && /^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i])) {
                const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
                const depth = Math.floor(m[1].replace(/\t/g, "    ").length / 2);
                items.push(h("li", { key: i, className: "md-li", style: { marginLeft: depth * 18 + "px", listStyleType: /\d/.test(m[2]) ? "decimal" : depth % 2 ? "circle" : "disc" } }, mdInline(m[3], "li" + i)));
                i++;
            }
            out.push(h("ul", { key: k++, className: "md-ul" }, items));
            continue;
        }
        const para = [];
        while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\||(\s*)([-*+]|\d+[.)])\s)/.test(lines[i].trim()))
            para.push(lines[i++]);
        if (!para.length) {
            para.push(lines[i++]);
        }
        out.push(h("p", { key: k++, className: "md-p" }, mdInline(para.join("\n").replace(/ {2,}\n/g, "  \n").replace(/(?<! {2})\n/g, " "), "p" + k)));
    }
    return out;
}
// ── OCR (Tesseract incluido, sin conexión) ──
let ocrWorkerP = null;
function loadScript(src) {
    return new Promise((ok, bad) => { if (document.querySelector(`script[src="${src}"]`)) {
        ok();
        return;
    } const s = document.createElement("script"); s.src = src; s.onload = () => ok(); s.onerror = () => bad(new Error("No se pudo cargar el motor de OCR")); document.head.appendChild(s); });
}
async function ocrWorker(onProgress) {
    if (!ocrWorkerP) {
        ocrWorkerP = (async () => {
            await loadScript(ocgUrl("/vendor/tesseract/tesseract.min.js"));
            const T = window.Tesseract;
            return T.createWorker(["spa", "eng"], 1, { workerPath: ocgUrl("/vendor/tesseract/worker.min.js"), corePath: ocgUrl("/vendor/tesseract/core"), langPath: ocgUrl("/vendor/tesseract/lang"), workerBlobURL: false, gzip: true, cacheMethod: "none",
                logger: (m) => { var _a, _b; return (_b = (_a = window).__ocgOcrProgress) === null || _b === void 0 ? void 0 : _b.call(_a, m); } });
        })();
        ocrWorkerP.catch(() => { ocrWorkerP = null; });
    }
    window.__ocgOcrProgress = (m) => onProgress(m.progress || 0, m.status || "");
    return ocrWorkerP;
}
class DocsStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.fileIn = null;
        this.running = false;
        this.state = { ...this.state, tab: "convert", queue: [], cur: null, view: "render", lib: null, q: "", groups: null, cmp: null, cmpPick: null, drag: false, libTimer: 0 };
    }
    componentDidMount() { super.componentDidMount(); void this.loadLib(); }
    async loadLib() { try {
        const r = await api("/api/docs", "POST", { action: "list", q: this.state.q });
        this.setState({ lib: r });
    }
    catch (e) {
        this.setState({ lib: { items: [], total: 0, error: e === null || e === void 0 ? void 0 : e.message } });
    } }
    async loadGroups() { this.setState({ groups: "loading" }); try {
        const r = await api("/api/docs", "POST", { action: "groups" });
        this.setState({ groups: r });
    }
    catch (e) {
        this.setState({ groups: { error: e === null || e === void 0 ? void 0 : e.message } });
    } }
    setQ(patch) { this.setState((s) => ({ queue: s.queue.map((x) => x.qid === patch.qid ? { ...x, ...patch } : x) })); }
    addFiles(files) {
        const list = Array.from(files).slice(0, 50);
        const base = Date.now();
        const items = list.map((f, i) => ({ qid: base + "-" + i + "-" + f.name, seq: base * 100 + i, file: f, name: f.name, size: f.size, status: "wait", progress: 0, msg: "En cola" }));
        // la lista muestra lo último arriba, pero se procesa en el orden en que se subió
        this.setState((s) => ({ queue: [...items.slice().reverse(), ...s.queue], tab: "convert" }), () => void this.run());
    }
    readB64(f) { return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => bad(new Error("No se pudo leer el archivo")); r.readAsDataURL(f); }); }
    async run() {
        var _a;
        if (this.running)
            return;
        this.running = true;
        try {
            for (;;) {
                const it = this.state.queue.filter((x) => x.status === "wait").sort((a, b) => a.seq - b.seq)[0];
                if (!it)
                    break;
                if (it.size > 25 * 1048576) {
                    this.setQ({ qid: it.qid, status: "err", msg: "Supera 25 MB" });
                    continue;
                }
                try {
                    this.setQ({ qid: it.qid, status: "run", msg: "Leyendo…", progress: 0.05 });
                    const data = await this.readB64(it.file);
                    let ocrText = "", ocrConf = 0;
                    if (DOC_IMG.test(it.name)) {
                        this.setQ({ qid: it.qid, msg: "Preparando OCR (español + inglés)…", progress: 0.1 });
                        const w = await ocrWorker((p, st) => this.setQ({ qid: it.qid, progress: 0.1 + p * 0.75, msg: st === "recognizing text" ? `Reconociendo texto ${Math.round(p * 100)} %` : "Cargando motor de OCR…" }));
                        const r = await w.recognize(it.file);
                        ocrText = r.data.text || "";
                        ocrConf = r.data.confidence || 0;
                    }
                    this.setQ({ qid: it.qid, msg: "Convirtiendo y comparando…", progress: 0.9 });
                    const r = await api("/api/docs", "POST", { action: "convert", name: it.name, data, ocrText, ocrConf });
                    const best = r.matches[0];
                    this.setQ({ qid: it.qid, status: "ok", progress: 1, msg: best ? best.label : "Nuevo: no coincide con ningún documento", tone: best ? DOC_TONE[best.verdict] : "ok", best, docId: r.doc.id, novelty: (_a = r.analysis) === null || _a === void 0 ? void 0 : _a.novelty });
                    this.setState({ cur: r, view: "render" });
                }
                catch (e) {
                    this.setQ({ qid: it.qid, status: "err", msg: (e === null || e === void 0 ? void 0 : e.message) || "Error", progress: 1 });
                }
            }
        }
        finally {
            this.running = false;
            void this.loadLib();
        }
    }
    async open(id) {
        try {
            const r = await api("/api/docs", "POST", { action: "get", id });
            this.setState({ cur: r, view: "render" });
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async compare(a, b) {
        this.setState({ cmp: "loading", tab: "compare" });
        try {
            const r = await api("/api/docs", "POST", { action: "compare", a, b });
            this.setState({ cmp: r });
        }
        catch (e) {
            this.setState({ cmp: null });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async exportDoc(id, action) {
        try {
            if (action === "save") {
                const r = await api("/api/docs", "POST", { action: "save", id });
                try {
                    await revealSavedFile(r.saved.path, "");
                }
                catch { }
                this.toast("ok", "Guardado en " + r.saved.path);
                return;
            }
            const r = await exportFlow("/api/docs", { action, id });
            if (!r.cancelled)
                this.toast("ok", "Guardado en " + r.saved);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async remove(id) {
        if (!window.confirm("¿Borrar este documento de la biblioteca? Se quita también su archivo original cifrado."))
            return;
        try {
            await api("/api/docs", "POST", { action: "delete", id });
            this.setState({ cur: null, groups: null });
            void this.loadLib();
            this.toast("ok", "Documento borrado");
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    bar(label, v, tone = "") {
        return h("div", { className: "dm-bar " + tone, key: label }, h("span", null, label), h("i", null, h("b", { style: { width: Math.round(Math.min(1, v) * 100) + "%" } })), h("em", null, pctS(v)));
    }
    // ── detalle del documento ──
    renderDetail() {
        var _a, _b;
        const s = this.state;
        const r = s.cur;
        if (!r)
            return h("div", { className: "vs-noresult dm-empty" }, ic("file"), h("strong", null, "Sube un documento"), h("span", null, "Lo convierto a Markdown y te digo si es igual o comparte texto con otro de tu biblioteca."));
        const d = r.doc, an = r.analysis || {}, ms = r.matches || [];
        const best = ms[0];
        const tone = best ? DOC_TONE[best.verdict] : "ok";
        return h("div", { className: "dm-detail" }, h("div", { className: "dm-dhead" }, h("span", { className: "dm-fmt" }, d.format), h("div", null, h("strong", { className: "truncate", title: d.name }, d.name), h("small", null, `${d.words.toLocaleString("es")} palabras${d.pages ? " · " + d.pages + " pág./hojas" : ""} · ${kb(d.size)} · ${relTime(d.ts)}`)), h("div", { className: "dm-acts" }, h("button", { className: "icon-btn", title: "Copiar Markdown", "aria-label": "Copiar Markdown", onClick: () => void this.copy(d.markdown, "Markdown copiado") }, ic("copy", "small-icon")), h("button", { className: "vs-btn", onClick: () => void this.exportDoc(d.id, "export") }, ic("save", "small-icon"), ".md"), h("button", { className: "vs-btn", onClick: () => void this.exportDoc(d.id, "save") }, ic("folder", "small-icon"), "Carpeta"), h("button", { className: "vs-btn", onClick: () => void this.exportDoc(d.id, "original") }, "Original"), h("button", { className: "icon-btn", title: "Borrar", "aria-label": "Borrar documento", onClick: () => void this.remove(d.id) }, ic("x", "small-icon")))), h("div", { className: "dm-verdict " + tone }, h("div", null, h("strong", null, best ? (["identical", "sametext", "near"].includes(best.verdict) ? "¡Este documento ya existe! " : "Coincide: ") + best.label : "Documento nuevo"), h("small", null, best ? `con «${best.name}» · ${best.format} · ${relTime(best.ts)}` : "No es igual ni comparte texto con ningún documento de tu biblioteca.")), best ? h("button", { className: "vs-btn", onClick: () => void this.compare(d.id, best.id) }, ic("search", "small-icon"), "Comparar") : null), (d.warnings || []).map((w, i) => h("p", { key: i, className: "pi-warn" }, ic("info", "small-icon"), w)), h("div", { className: "dm-grid" }, h("div", { className: "dm-card" }, h("div", { className: "dm-card-h" }, "Contenido nuevo", h("small", null, "Gram–Schmidt")), h("div", { className: "dm-gauge" }, h("b", null, pctS((_a = an.novelty) !== null && _a !== void 0 ? _a : 1)), h("i", null, h("span", { style: { width: Math.round(((_b = an.novelty) !== null && _b !== void 0 ? _b : 1) * 100) + "%" } }))), (an.explainedBy || []).length ? h("div", { className: "dm-explain" }, h("small", null, "El resto lo explican:"), an.explainedBy.map((e) => h("button", { key: e.id, className: "dm-ex", onClick: () => void this.open(e.id) }, h("span", { className: "truncate" }, e.name), h("em", null, pctS(e.share)))))
            : h("small", { className: "dm-muted" }, "Ningún documento de la biblioteca explica su contenido.")), h("div", { className: "dm-card" }, h("div", { className: "dm-card-h" }, "Resumen automático", h("small", null, "TextRank · PageRank")), (an.summary || []).length ? h("ol", { className: "dm-sum" }, an.summary.map((x, i) => h("li", { key: i }, x))) : h("small", { className: "dm-muted" }, "Texto demasiado corto para resumir."), (an.keywords || []).length ? h("div", { className: "dm-keys" }, an.keywords.map((k) => h("span", { key: k }, k))) : null)), ms.length ? h("div", { className: "dm-matches" }, h("div", { className: "dm-card-h" }, `Coincidencias (${ms.length})`, h("small", null, "palabras · letras · coseno TF-IDF · SimHash")), ms.map((m) => h("div", { key: m.id, className: "dm-match " + (DOC_TONE[m.verdict] || "") }, h("div", { className: "dm-match-h" }, h("button", { className: "dm-link truncate", onClick: () => void this.open(m.id) }, m.name), h("span", { className: "dm-tag" }, m.label), h("button", { className: "vs-btn", onClick: () => void this.compare(d.id, m.id) }, "Comparar")), h("div", { className: "dm-bars" }, this.bar("De este en el otro", m.aInB), this.bar("Del otro en este", m.bInA), this.bar("Letras iguales", m.chars), this.bar("Contenido (coseno)", m.cosine), this.bar("SimHash", m.simhash)), m.passages ? h("div", { className: "dm-ex-list" }, h("small", null, `${m.passages} fragmento(s) idéntico(s) · cubren ${pctS(m.coverA)} de este documento`), (m.excerpts || []).map((x, i) => h("q", { key: i }, x))) : null))) : null, h("div", { className: "dm-mdhead" }, h("strong", null, "Markdown"), segmented([["render", "Vista"], ["source", "Código"]], s.view, v => this.setState({ view: v }))), s.view === "render" ? h("div", { className: "dm-md" }, mdRender(d.markdown)) : h("pre", { className: "dm-src" }, d.markdown));
    }
    // ── comparación lado a lado ──
    marked(md, ranges) {
        const out = [];
        let pos = 0;
        ranges.slice().sort((a, b) => a[0] - b[0]).forEach(([s0, e0, n]) => { if (s0 < pos)
            return; out.push(md.slice(pos, s0)); out.push(h("mark", { key: s0, id: "", "data-p": n, className: "dm-mark" }, md.slice(s0, e0))); pos = e0; });
        out.push(md.slice(pos));
        return out;
    }
    renderCompare() {
        var _a, _b, _c, _d, _e;
        const s = this.state;
        const c = s.cmp;
        if (c === "loading")
            return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Comparando…");
        const lib = ((_a = s.lib) === null || _a === void 0 ? void 0 : _a.items) || [];
        const picker = h("div", { className: "dm-pick" }, h("span", null, "Comparar"), h("select", { className: "lb-select", value: ((_b = c === null || c === void 0 ? void 0 : c.a) === null || _b === void 0 ? void 0 : _b.id) || ((_c = s.cmpPick) === null || _c === void 0 ? void 0 : _c.a) || "", onChange: (e) => this.setState({ cmpPick: { ...(s.cmpPick || {}), a: Number(e.target.value) } }, () => { var _a; const p = this.state.cmpPick; if (p.a && (p.b || ((_a = c === null || c === void 0 ? void 0 : c.b) === null || _a === void 0 ? void 0 : _a.id)))
                void this.compare(p.a, p.b || c.b.id); }) }, h("option", { value: "" }, "Documento A…"), lib.map((d) => h("option", { key: d.id, value: d.id }, d.name))), h("span", null, "con"), h("select", { className: "lb-select", value: ((_d = c === null || c === void 0 ? void 0 : c.b) === null || _d === void 0 ? void 0 : _d.id) || ((_e = s.cmpPick) === null || _e === void 0 ? void 0 : _e.b) || "", onChange: (e) => this.setState({ cmpPick: { ...(s.cmpPick || {}), b: Number(e.target.value) } }, () => { var _a; const p = this.state.cmpPick; if (p.b && (p.a || ((_a = c === null || c === void 0 ? void 0 : c.a) === null || _a === void 0 ? void 0 : _a.id)))
                void this.compare(p.a || c.a.id, p.b); }) }, h("option", { value: "" }, "Documento B…"), lib.map((d) => h("option", { key: d.id, value: d.id }, d.name))));
        if (!c)
            return h("div", { className: "dm-cmp" }, picker, h("div", { className: "vs-noresult" }, ic("search"), h("strong", null, "Elige dos documentos"), h("span", null, "Se resaltan los fragmentos idénticos en los dos.")));
        const ps = c.passages || [];
        const ra = ps.map((p, i) => [p.aStart, p.aEnd, i + 1]), rb = ps.map((p, i) => [p.bStart, p.bEnd, i + 1]);
        const sim = c.similarity || {};
        return h("div", { className: "dm-cmp" }, picker, h("div", { className: "dm-verdict " + (DOC_TONE[c.verdict] || "ok") }, h("div", null, h("strong", null, c.label || "Sin coincidencias relevantes"), h("small", null, `${ps.length} fragmento(s) idéntico(s) · cubren ${pctS(c.coverA)} de A y ${pctS(c.coverB)} de B`))), h("div", { className: "dm-bars wide" }, this.bar("A en B", sim.aInB), this.bar("B en A", sim.bInA), this.bar("Letras iguales", sim.chars), this.bar("Coseno TF-IDF", c.cosine), this.bar("SimHash", c.simhash)), h("div", { className: "dm-sides" }, h("div", { className: "dm-side" }, h("div", { className: "dm-side-h" }, h("b", null, "A"), h("span", { className: "truncate" }, c.a.name), h("small", null, c.a.format)), h("pre", { className: "dm-src", id: "dm-a" }, this.marked(c.a.markdown, ra))), h("div", { className: "dm-side" }, h("div", { className: "dm-side-h" }, h("b", null, "B"), h("span", { className: "truncate" }, c.b.name), h("small", null, c.b.format)), h("pre", { className: "dm-src", id: "dm-b" }, this.marked(c.b.markdown, rb)))), ps.length ? h("div", { className: "dm-plist" }, ps.map((p, i) => h("button", { key: i, className: "dm-pitem", onClick: () => { var _a; for (const id of ["dm-a", "dm-b"])
                (_a = document.querySelector(`#${id} mark[data-p="${i + 1}"]`)) === null || _a === void 0 ? void 0 : _a.scrollIntoView({ block: "center", behavior: "smooth" }); } }, h("b", null, i + 1), h("span", null, p.text), h("em", null, p.words + " palabras")))) : null);
    }
    renderGroups() {
        const g = this.state.groups;
        if (!g)
            return h("button", { className: "vs-btn", onClick: () => void this.loadGroups() }, ic("grid", "small-icon"), "Ver grupos de documentos parecidos");
        if (g === "loading")
            return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Calculando el grafo de similitud…");
        if (g.error)
            return h("p", { className: "pi-warn" }, ic("info", "small-icon"), g.error);
        if (!g.groups.length)
            return h("div", { className: "vs-noresult" }, h("strong", null, "Sin grupos"), h("span", null, "Ningún documento se parece lo bastante a otro (coseno ≥ 50 %)."));
        return h("div", { className: "dm-groups" }, h("small", { className: "dm-muted" }, `${g.groups.length} grupo(s) · PageRank (d = 0,85) convergió en ${g.iterations} iteraciones`), g.groups.map((gr, i) => h("div", { key: i, className: "dm-group" }, h("div", { className: "dm-card-h" }, `Grupo ${i + 1} · ${gr.size} documentos`, h("small", null, "cohesión " + pctS(gr.cohesion))), h("div", { className: "dm-keys" }, (gr.keywords || []).map((k) => h("span", { key: k }, k))), gr.docs.map((d) => h("button", { key: d.id, className: "dm-gdoc", onClick: () => { this.setState({ tab: "convert" }); void this.open(d.id); } }, d.central ? h("span", { className: "dm-star", title: "El más central del grupo (PageRank)" }, "★") : h("span", null, ""), h("span", { className: "truncate" }, d.name), h("small", null, d.format), h("em", null, "PR " + d.pagerank.toFixed(2)))))));
    }
    render() {
        const s = this.state;
        const qs = s.queue;
        const lib = s.lib;
        const drop = h("div", { className: "dm-drop" + (s.drag ? " over" : ""), tabIndex: 0, role: "button", "aria-label": "Subir documentos", onClick: () => { var _a; return (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click(); },
            onKeyDown: (e) => { var _a; if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click();
            } },
            onDragOver: (e) => { e.preventDefault(); if (!s.drag)
                this.setState({ drag: true }); }, onDragLeave: () => this.setState({ drag: false }),
            onDrop: (e) => { var _a; e.preventDefault(); this.setState({ drag: false }); if ((_a = e.dataTransfer.files) === null || _a === void 0 ? void 0 : _a.length)
                this.addFiles(e.dataTransfer.files); } }, h("input", { type: "file", multiple: true, accept: DOC_ACCEPT, hidden: true, ref: (el) => this.fileIn = el, onChange: (e) => { var _a; if ((_a = e.target.files) === null || _a === void 0 ? void 0 : _a.length)
                this.addFiles(e.target.files); e.target.value = ""; } }), ic("upload"), h("strong", null, "Suelta documentos aquí"), h("small", null, "PDF · Word · Excel · PowerPoint · OpenDocument · EPUB · HTML · RTF · texto · CSV · JSON · código · imágenes (OCR)"));
        const queue = qs.length ? h("div", { className: "dm-queue" }, qs.map((q) => h("button", { key: q.qid, className: "dm-q " + q.status + " " + (q.tone || ""), disabled: !q.docId, onClick: () => q.docId && void this.open(q.docId) }, h("span", { className: "dm-q-ic" }, q.status === "run" ? h("span", { className: "vs-spin" }) : q.status === "err" ? "✕" : q.status === "ok" ? (q.best ? "≡" : "✓") : "○"), h("span", { className: "dm-q-t" }, h("strong", { className: "truncate" }, q.name), h("small", { className: "truncate" }, q.msg)), q.status === "run" ? h("i", { className: "dm-q-bar" }, h("b", { style: { width: Math.round(q.progress * 100) + "%" } })) : q.status === "ok" && q.novelty !== undefined ? h("em", null, "nuevo " + pctS(q.novelty)) : null))) : null;
        const library = h("div", { className: "dm-lib" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar en nombres y contenido…", "aria-label": "Buscar en la biblioteca", onChange: (e) => { this.setState({ q: e.target.value }); clearTimeout(s.libTimer); this.setState({ libTimer: window.setTimeout(() => void this.loadLib(), 250) }); } })), !lib ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" })) : !lib.items.length ? h("div", { className: "vs-noresult" }, ic("file"), h("strong", null, lib.total ? "Sin resultados" : "Biblioteca vacía"), h("span", null, lib.error || "Los documentos que conviertas se guardan aquí, cifrados.")) :
            h("div", { className: "dm-liblist" }, lib.items.map((d) => {
                var _a, _b;
                return h("button", { key: d.id, className: "dm-libitem" + (((_b = (_a = s.cur) === null || _a === void 0 ? void 0 : _a.doc) === null || _b === void 0 ? void 0 : _b.id) === d.id ? " on" : ""), onClick: () => { this.setState({ tab: "convert" }); void this.open(d.id); } }, h("span", { className: "dm-fmt sm" }, (d.format || "").split(" ")[0]), h("span", { className: "dm-q-t" }, h("strong", { className: "truncate" }, d.name), h("small", null, `${d.words.toLocaleString("es")} palabras · ${relTime(d.ts)}`)), d.matches ? h("span", { className: "dm-badge", title: "Documentos con los que coincide" }, "≡ " + d.matches) : null);
            })), h("div", { className: "dm-sep" }), this.renderGroups());
        const left = h("div", { className: "dm-left" }, segmented([["convert", "Convertir"], ["library", `Biblioteca${lib ? " · " + lib.total : ""}`], ["compare", "Comparar"]], s.tab, v => { this.setState({ tab: v }); if (v === "library")
            void this.loadLib(); }), s.tab === "convert" ? [h("div", { key: "d" }, drop), h("div", { key: "q" }, queue)] : s.tab === "library" ? library : h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Los fragmentos idénticos se resaltan en los dos textos; pulsa uno de la lista para ir a él."));
        const right = h("div", { className: "dm-right" }, s.tab === "compare" ? this.renderCompare() : this.renderDetail());
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · conversores sin conexión"), h("span", { className: "eoc-engine on" }, "Tesseract · OCR"), h("span", { className: "eoc-engine on" }, "Álgebra lineal · TF-IDF, Gram–Schmidt, PageRank"), h("span", { className: "eoc-engine on" }, "SQLite cifrada"));
        return this.shell({ cls: "eoc-dialog dm-dialog", icon: "file", tag: "MD", title: "Documentos a Markdown", id: "dm-title", desc: "Convierte tus documentos a Markdown y detecta si uno es igual o comparte texto, letras o contenido con otro de tu biblioteca.", engines, body: h("div", { className: "dm-wrap" }, left, right) });
    }
}
