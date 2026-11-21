"use strict";
// 6 · Notas cifradas — adaptación del «Text Lab» de opencriptG v10. Editor enriquecido con HTML saneado
// (lista blanca), guardado automático cifrado con AES-256-GCM, buscar/reemplazar y exportación MD/HTML/TXT/PDF.
// Toolbar y lista inspiradas en Beautiful UI / animate-ui (segmentos y transiciones), adaptadas a .vs-*.
// El «asistente de IA» del original eran plantillas fijas: aquí se llama, honestamente, «Ayudante de formato».
const NT_TAGS = new Set(["P", "BR", "H1", "H2", "H3", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "UL", "OL", "LI", "BLOCKQUOTE", "PRE", "CODE", "MARK", "A", "DIV", "HR"]);
function ntSanitize(html) {
    const doc = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html");
    const walk = (n) => {
        var _a;
        for (const c of Array.from(n.childNodes)) {
            if (c.nodeType === 1) {
                const el = c;
                if (!NT_TAGS.has(el.tagName)) {
                    if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "TEMPLATE"].includes(el.tagName)) {
                        el.remove();
                        continue;
                    }
                    const frag = document.createDocumentFragment();
                    while (el.firstChild)
                        frag.appendChild(el.firstChild);
                    walk(frag);
                    el.replaceWith(frag);
                    continue;
                }
                for (const at of Array.from(el.attributes)) {
                    const ok = el.tagName === "A" && at.name === "href" && /^(https?:|mailto:)/i.test(at.value.trim());
                    if (!ok)
                        el.removeAttribute(at.name);
                }
                if (el.tagName === "A") {
                    el.setAttribute("rel", "noopener noreferrer");
                    el.setAttribute("target", "_blank");
                }
                walk(el);
            }
            else if (c.nodeType !== 3)
                (_a = c.parentNode) === null || _a === void 0 ? void 0 : _a.removeChild(c);
        }
    };
    walk(doc.body);
    return doc.body.innerHTML;
}
function ntText(html) { const d = new DOMParser().parseFromString("<body>" + html.replace(/<\/(p|h[1-6]|li|blockquote|pre|div)>|<br\s*\/?>/gi, "$& ") + "</body>", "text/html"); return (d.body.innerText || d.body.textContent || "").trim(); }
function ntEsc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function ntMarkdown(html) {
    const d = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html");
    const inline = (n) => Array.from(n.childNodes).map(c => {
        if (c.nodeType === 3)
            return (c.textContent || "").replace(/([*_`\[\]])/g, "\\$1");
        const el = c;
        const t = inline(el);
        switch (el.tagName) {
            case "B":
            case "STRONG": return `**${t}**`;
            case "I":
            case "EM": return `*${t}*`;
            case "S":
            case "STRIKE": return `~~${t}~~`;
            case "CODE": return "`" + (el.textContent || "") + "`";
            case "MARK": return `==${t}==`;
            case "A": return `[${t}](${el.getAttribute("href") || ""})`;
            case "BR": return "  \n";
            default: return t;
        }
    }).join("");
    const block = (n) => Array.from(n.childNodes).flatMap((c) => {
        if (c.nodeType === 3) {
            const t = (c.textContent || "").trim();
            return t ? [t] : [];
        }
        const el = c;
        switch (el.tagName) {
            case "H1": return ["# " + inline(el)];
            case "H2": return ["## " + inline(el)];
            case "H3": return ["### " + inline(el)];
            case "UL": return [Array.from(el.children).map(li => "- " + inline(li)).join("\n")];
            case "OL": return [Array.from(el.children).map((li, i) => `${i + 1}. ` + inline(li)).join("\n")];
            case "BLOCKQUOTE": return [block(el).map(x => "> " + x).join("\n>\n")];
            case "PRE": return ["```\n" + (el.textContent || "") + "\n```"];
            case "HR": return ["---"];
            case "DIV": return block(el);
            default: return [inline(el)];
        }
    });
    return block(d.body).filter(x => x !== "").join("\n\n") + "\n";
}
function ntFixText(t) {
    return t.replace(/[ \t]+/g, " ").replace(/ +([,.;:!?])/g, "$1").replace(/([,.;:!?])(?=[^\s\d"')\]])/g, "$1 ").replace(/(^|[.!?¡¿]\s+)([a-záéíóúñ])/g, (_m, a, b) => a + b.toUpperCase()).replace(/\bi\b/g, "I").trim();
}
class NotesStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.ed = null;
        this.saveTimer = 0;
        this.findInput = null;
        this.onKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
                e.preventDefault();
                this.setState({ find: true }, () => { var _a; return (_a = this.findInput) === null || _a === void 0 ? void 0 : _a.focus(); });
                return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                void this.persist();
                return;
            }
            if (e.key === "Escape") {
                if (this.state.find) {
                    e.preventDefault();
                    this.setState({ find: false });
                    return;
                }
                if (this.state.focus) {
                    e.preventDefault();
                    this.setState({ focus: false });
                    return;
                }
                if (this.state.menu) {
                    this.setState({ menu: "" });
                    return;
                }
                e.preventDefault();
                void this.persist().then(() => this.close());
            }
        };
        this.state = { ...this.state, docs: null, active: "", q: "", prefs: { font: "serif", size: "17", lh: "1.65" }, saving: "idle", savedAt: 0, err: "", find: false, fq: "", rq: "", focus: false, stats: { w: 0, c: 0 }, menu: "" };
    }
    componentDidMount() { super.componentDidMount(); void this.load(); }
    componentWillUnmount() { super.componentWillUnmount(); clearTimeout(this.saveTimer); }
    async load() {
        try {
            const r = await api("/api/notes", "POST", { action: "load" });
            let docs = (r.docs || []).map((d) => ({ ...d, html: ntSanitize(d.html || "") }));
            if (!docs.length)
                docs = [this.newDoc("Bienvenida", "<h1>Notas cifradas</h1><p>Escribe aquí tus notas. Se guardan solas, <b>cifradas con AES-256-GCM</b> y una clave que solo se abre con tu code de acceso.</p><ul><li>Ctrl+F busca y reemplaza.</li><li>Ctrl+S guarda al momento.</li><li>Exporta a Markdown, HTML, TXT o PDF.</li></ul>")];
            this.setState({ docs, prefs: { ...this.state.prefs, ...(r.prefs || {}) }, active: docs[0].id }, () => this.mount());
        }
        catch (e) {
            this.setState({ docs: [], err: (e === null || e === void 0 ? void 0 : e.message) || "No se pudieron abrir las notas" });
        }
    }
    newDoc(title = "Nota sin título", html = "<p><br></p>") { const t = Date.now(); return { id: "n" + t.toString(36) + Math.random().toString(36).slice(2, 6), title, html, created: t, updated: t, pinned: false }; }
    get doc() { return (this.state.docs || []).find((d) => d.id === this.state.active); }
    mount() { if (this.ed && this.doc) {
        this.ed.innerHTML = this.doc.html || "<p><br></p>";
        this.count();
    } }
    count() { const t = this.ed ? (this.ed.innerText || "") : ""; this.setState({ stats: { w: (t.trim().match(/\S+/g) || []).length, c: t.replace(/\n/g, "").length } }); }
    sync() {
        if (!this.ed || !this.doc)
            return;
        const html = this.ed.innerHTML;
        const id = this.state.active;
        this.setState((st) => ({ docs: st.docs.map((d) => d.id === id ? { ...d, html, updated: Date.now() } : d), saving: "pending" }));
        this.count();
        clearTimeout(this.saveTimer);
        this.saveTimer = window.setTimeout(() => void this.persist(), 900);
    }
    async persist() {
        clearTimeout(this.saveTimer);
        if (!this.state.docs)
            return;
        this.setState({ saving: "saving" });
        try {
            const r = await api("/api/notes", "POST", { action: "save", docs: this.state.docs.map((d) => ({ ...d, html: ntSanitize(d.html) })), prefs: this.state.prefs });
            this.setState({ saving: "saved", savedAt: r.savedAt });
        }
        catch (e) {
            this.setState({ saving: "error" });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo guardar");
        }
    }
    pick(id) { if (id === this.state.active)
        return; void this.persist(); this.setState({ active: id, find: false }, () => this.mount()); }
    add() { const d = this.newDoc(); this.setState((st) => ({ docs: [d, ...st.docs], active: d.id }), () => { var _a; this.mount(); (_a = this.ed) === null || _a === void 0 ? void 0 : _a.focus(); void this.persist(); }); }
    remove(id) {
        const docs = this.state.docs.filter((d) => d.id !== id);
        if (!docs.length)
            docs.push(this.newDoc());
        this.setState({ docs, active: docs[0].id }, () => { this.mount(); void this.persist(); });
        this.toast("ok", "Nota borrada");
    }
    patchDoc(p) { const id = this.state.active; this.setState((st) => ({ docs: st.docs.map((d) => d.id === id ? { ...d, ...p, updated: Date.now() } : d), saving: "pending" })); clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => void this.persist(), 900); }
    exec(cmd, val) { var _a; (_a = this.ed) === null || _a === void 0 ? void 0 : _a.focus(); try {
        document.execCommand("styleWithCSS", false, "false");
    }
    catch { /* sin soporte */ } document.execCommand(cmd, false, val); this.sync(); }
    wrap(tag) { const sel = window.getSelection(); if (!sel || sel.isCollapsed) {
        this.toast("err", "Selecciona un texto primero");
        return;
    } this.exec("insertHTML", `<${tag}>${ntEsc(sel.toString())}</${tag}>`); }
    link() { const sel = window.getSelection(); if (!sel || sel.isCollapsed) {
        this.toast("err", "Selecciona el texto del enlace");
        return;
    } const u = window.prompt("Dirección (https://…)", "https://"); if (u && /^(https?:\/\/|mailto:)/i.test(u.trim()))
        this.exec("createLink", u.trim());
    else if (u)
        this.toast("err", "Solo se admiten enlaces https://, http:// o mailto:"); }
    helper(kind) {
        var _a, _b;
        this.setState({ menu: "" });
        const sel = window.getSelection();
        const has = sel && !sel.isCollapsed && ((_a = this.ed) === null || _a === void 0 ? void 0 : _a.contains(sel.anchorNode));
        const src = has ? sel.toString() : (((_b = this.ed) === null || _b === void 0 ? void 0 : _b.innerText) || "");
        if (!src.trim()) {
            this.toast("err", "No hay texto");
            return;
        }
        let out = "";
        if (kind === "fix")
            out = "<p>" + src.split(/\n{2,}/).map(p => ntEsc(ntFixText(p))).join("</p><p>") + "</p>";
        if (kind === "bullets")
            out = "<ul>" + src.split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(Boolean).map(x => "<li>" + ntEsc(x) + "</li>").join("") + "</ul>";
        if (kind === "title")
            out = ntEsc(src.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase()));
        if (kind === "plain")
            out = "<p>" + ntEsc(src).replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>") + "</p>";
        if (!has) {
            this.ed.focus();
            document.execCommand("selectAll");
        }
        this.exec("insertHTML", out);
        this.toast("ok", "Ayudante de formato aplicado");
    }
    findMatches() { const q = this.state.fq; if (!q || !this.ed)
        return 0; return (this.ed.innerText.toLowerCase().split(q.toLowerCase()).length - 1); }
    findNext() { var _a; const q = this.state.fq; if (!q)
        return; const w = window; if (typeof w.find === "function") {
        (_a = this.ed) === null || _a === void 0 ? void 0 : _a.focus();
        if (!w.find(q, false, false, true, false, false, false))
            this.toast("err", "Sin más coincidencias");
    } }
    replaceAll() {
        const q = this.state.fq;
        if (!q || !this.ed)
            return;
        let n = 0;
        const tw = document.createTreeWalker(this.ed, NodeFilter.SHOW_TEXT);
        const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        const nodes = [];
        while (tw.nextNode())
            nodes.push(tw.currentNode);
        nodes.forEach(t => { const v = t.data; const nv = v.replace(re, () => { n++; return this.state.rq; }); if (nv !== v)
            t.data = nv; });
        this.sync();
        this.toast("ok", n ? `${n} reemplazo(s)` : "Sin coincidencias");
    }
    async exportAs(fmt) {
        this.setState({ menu: "" });
        const d = this.doc;
        if (!d)
            return;
        await this.persist();
        const title = d.title || "Nota";
        const html = ntSanitize(this.ed ? this.ed.innerHTML : d.html);
        const slug = title.replace(/[^\p{L}\p{N}]+/gu, "_").slice(0, 40) || "nota";
        if (fmt === "pdf")
            return this.print(title, html);
        const content = fmt === "md" ? `# ${title}\n\n` + ntMarkdown(html) : fmt === "txt" ? title + "\n\n" + ntText(html) + "\n"
            : `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${ntEsc(title)}</title><style>body{font:17px/1.65 Georgia,"IBM Plex Serif",serif;max-width:720px;margin:48px auto;padding:0 20px;color:#111}h1,h2,h3{font-family:Arial,Helvetica,sans-serif;letter-spacing:-.01em}blockquote{border-left:3px solid #ccc;margin:0;padding-left:16px;color:#555}pre{background:#f4f4f5;padding:12px;border-radius:8px;overflow:auto}mark{background:#fff39a}</style></head><body><h1>${ntEsc(title)}</h1>${html}<hr><p style="color:#888;font-size:12px">Exportado desde OpencriptG by Hashcod</p></body></html>`;
        try {
            const r = await exportFlow("/api/export-content", { name: `${slug}.${fmt}`, content });
            if (!r.cancelled)
                this.toast("ok", "Exportado en " + r.saved);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo exportar");
        }
    }
    print(title, html) {
        const host = document.createElement("div");
        host.className = "nt-print";
        host.innerHTML = `<h1>${ntEsc(title)}</h1>` + html;
        document.body.appendChild(host);
        document.body.classList.add("printing-note");
        const done = () => { document.body.classList.remove("printing-note"); host.remove(); window.removeEventListener("afterprint", done); };
        window.addEventListener("afterprint", done);
        setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50);
        this.toast("ok", "Elige «Guardar como PDF» en el diálogo de impresión");
    }
    render() {
        const s = this.state;
        const docs = s.docs || [];
        const q = s.q.trim().toLowerCase();
        const list = docs.filter(d => !q || (d.title + " " + ntText(d.html)).toLowerCase().includes(q)).sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || b.updated - a.updated);
        const d = this.doc;
        const p = s.prefs;
        const tb = (icon, label, fn, txt) => h("button", { className: "nt-tb", title: label, "aria-label": label, onMouseDown: (e) => e.preventDefault(), onClick: fn }, txt ? h("span", { className: "nt-tbt" }, txt) : ic(icon, "small-icon"));
        const status = s.saving === "saving" ? "Cifrando y guardando…" : s.saving === "pending" ? "Cambios sin guardar" : s.saving === "error" ? "Error al guardar" : s.savedAt ? "Guardado cifrado " + relTime(new Date(s.savedAt).toISOString()) : "Cifrado con AES-256-GCM";
        const body = s.docs === null ? h("div", { className: "viewer-empty" }, h("span", { className: "viewer-spinner" }), h("span", null, "Descifrando notas…"))
            : s.err ? h("div", { className: "vs-error" }, ic("info", "small-icon"), s.err)
                : h("div", { className: "nt-layout" + (s.focus ? " focus" : "") }, h("aside", { className: "nt-side" }, h("div", { className: "nt-side-top" }, h("div", { className: "vs-search", style: { flex: 1 } }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar notas…", "aria-label": "Buscar notas", onChange: (e) => this.setState({ q: e.target.value }) })), h("button", { className: "vs-btn primary nt-new", onClick: () => this.add(), title: "Nueva nota" }, ic("plus", "small-icon"))), h("div", { className: "nt-list" }, list.map(x => h("div", { key: x.id, className: "nt-item" + (x.id === s.active ? " on" : ""), role: "button", tabIndex: 0, onClick: () => this.pick(x.id), onKeyDown: (e) => { if (e.key === "Enter")
                        this.pick(x.id); } }, h("div", { className: "nt-item-top" }, x.pinned ? h("span", { className: "nt-pin" }, "★") : null, h("strong", { className: "truncate" }, x.title || "Sin título")), h("p", null, ntText(x.html).slice(0, 90) || "Vacía"), h("small", null, relTime(new Date(x.updated).toISOString())))), !list.length ? h("div", { className: "vs-noresult" }, "Sin resultados") : null), h("div", { className: "nt-side-foot" }, `${docs.length} nota(s)`)), d ? h("main", { className: "nt-main" }, h("div", { className: "nt-titlebar" }, h("input", { className: "nt-title", value: d.title, placeholder: "Título", "aria-label": "Título de la nota", onChange: (e) => this.patchDoc({ title: e.target.value }) }), h("button", { className: "vs-copy", title: d.pinned ? "Quitar de fijadas" : "Fijar", "aria-label": "Fijar", onClick: () => this.patchDoc({ pinned: !d.pinned }) }, h("span", { className: "nt-star" + (d.pinned ? " on" : "") }, "★")), h("button", { className: "vs-copy", title: "Modo enfoque", "aria-label": "Modo enfoque", onClick: () => this.setState({ focus: !s.focus }) }, ic("spark", "small-icon")), h("button", { className: "vs-copy", title: "Borrar nota", "aria-label": "Borrar nota", onClick: () => { if (window.confirm("¿Borrar «" + (d.title || "Sin título") + "»?"))
                        this.remove(d.id); } }, ic("x", "small-icon"))), h("div", { className: "nt-toolbar", role: "toolbar", "aria-label": "Formato" }, tb("", "Negrita (Ctrl+B)", () => this.exec("bold"), "B"), tb("", "Cursiva (Ctrl+I)", () => this.exec("italic"), "I"), tb("", "Subrayado (Ctrl+U)", () => this.exec("underline"), "U"), tb("", "Tachado", () => this.exec("strikeThrough"), "S"), h("span", { className: "nt-sep" }), tb("", "Título 1", () => this.exec("formatBlock", "H1"), "H1"), tb("", "Título 2", () => this.exec("formatBlock", "H2"), "H2"), tb("", "Título 3", () => this.exec("formatBlock", "H3"), "H3"), tb("", "Párrafo", () => this.exec("formatBlock", "P"), "¶"), h("span", { className: "nt-sep" }), tb("", "Lista", () => this.exec("insertUnorderedList"), "•"), tb("", "Lista numerada", () => this.exec("insertOrderedList"), "1."), tb("", "Cita", () => this.exec("formatBlock", "BLOCKQUOTE"), "❝"), tb("code", "Bloque de código", () => this.exec("formatBlock", "PRE")), tb("", "Resaltar", () => this.wrap("mark"), "▍"), tb("", "Enlace", () => this.link(), "↗"), tb("", "Quitar formato", () => this.exec("removeFormat"), "Tx"), h("span", { className: "nt-sep" }), tb("", "Deshacer", () => this.exec("undo"), "↶"), tb("", "Rehacer", () => this.exec("redo"), "↷"), tb("search", "Buscar y reemplazar (Ctrl+F)", () => this.setState({ find: !s.find }, () => { var _a; return (_a = this.findInput) === null || _a === void 0 ? void 0 : _a.focus(); })), h("div", { className: "nt-tb-right" }, h("select", { className: "nt-select", value: p.font, "aria-label": "Fuente", onChange: (e) => this.setState({ prefs: { ...p, font: e.target.value } }, () => void this.persist()) }, h("option", { value: "serif" }, "Serif"), h("option", { value: "sans" }, "Sans"), h("option", { value: "mono" }, "Mono")), h("select", { className: "nt-select", value: p.size, "aria-label": "Tamaño", onChange: (e) => this.setState({ prefs: { ...p, size: e.target.value } }, () => void this.persist()) }, ["14", "15", "17", "19", "22"].map(v => h("option", { key: v, value: v }, v + " px"))), h("div", { className: "nt-menuwrap" }, h("button", { className: "vs-btn", onClick: () => this.setState({ menu: s.menu === "help" ? "" : "help" }) }, ic("spark", "small-icon"), "Ayudante"), s.menu === "help" ? h("div", { className: "nt-menu" }, [["fix", "Corregir espacios y mayúsculas"], ["bullets", "Convertir en viñetas"], ["title", "Mayúscula inicial en cada palabra"], ["plain", "Quitar todo el formato"]].map(([k, l]) => h("button", { key: k, onClick: () => this.helper(k) }, l))) : null), h("div", { className: "nt-menuwrap" }, h("button", { className: "vs-btn", onClick: () => this.setState({ menu: s.menu === "exp" ? "" : "exp" }) }, ic("save", "small-icon"), "Exportar"), s.menu === "exp" ? h("div", { className: "nt-menu right" }, [["md", "Markdown (.md)"], ["html", "Página web (.html)"], ["txt", "Texto (.txt)"], ["pdf", "PDF (imprimir)"]].map(([k, l]) => h("button", { key: k, onClick: () => void this.exportAs(k) }, l))) : null))), s.find ? h("div", { className: "nt-find" }, ic("search", "small-icon"), h("input", { ref: (el) => this.findInput = el, value: s.fq, placeholder: "Buscar", "aria-label": "Buscar en la nota", onChange: (e) => this.setState({ fq: e.target.value }), onKeyDown: (e) => { if (e.key === "Enter")
                        this.findNext(); } }), h("span", { className: "nt-findcount" }, s.fq ? `${this.findMatches()} coincidencia(s)` : ""), h("input", { value: s.rq, placeholder: "Reemplazar por", "aria-label": "Reemplazar por", onChange: (e) => this.setState({ rq: e.target.value }) }), h("button", { className: "eoc-op", onClick: () => this.findNext() }, "Siguiente"), h("button", { className: "eoc-op", onClick: () => this.replaceAll() }, "Reemplazar todo"), h("button", { className: "vs-copy", "aria-label": "Cerrar búsqueda", onClick: () => this.setState({ find: false }) }, ic("x", "small-icon"))) : null, h("div", { className: "nt-scroll" }, h("div", { className: "nt-editor ff-" + p.font, style: { fontSize: p.size + "px", lineHeight: p.lh }, contentEditable: true, suppressContentEditableWarning: true, spellCheck: true, lang: "es", role: "textbox", "aria-multiline": "true", "aria-label": "Contenido de la nota", ref: (el) => { if (el && el !== this.ed) {
                        this.ed = el;
                        this.mount();
                    } },
                    onInput: () => this.sync(), onPaste: (e) => { e.preventDefault(); const html = e.clipboardData.getData("text/html"); const txt = e.clipboardData.getData("text/plain"); document.execCommand("insertHTML", false, html ? ntSanitize(html) : "<p>" + ntEsc(txt).replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>") + "</p>"); this.sync(); } })), h("div", { className: "nt-status" }, h("span", null, `${s.stats.w.toLocaleString("es")} palabras · ${s.stats.c.toLocaleString("es")} caracteres · ${Math.max(1, Math.round(s.stats.w / 220))} min de lectura`), h("span", { className: "nt-save " + s.saving }, ic(s.saving === "error" ? "info" : "shield", "small-icon"), status))) : null);
        return this.shell({ cls: "tool-notes", icon: "file", tag: "NOTAS", title: "Notas cifradas", id: "nt-title", desc: "Escribe y organiza texto con formato; todo se guarda solo y cifrado en tu equipo.", body });
    }
}
