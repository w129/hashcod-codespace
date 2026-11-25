"use strict";
// ── WordCraft: procesador de textos tipo Word, tal cual (github.com/storytold/wordcraft, MIT OR Apache-2.0) ──
// La versión web oficial (Rust → WebAssembly, web/wordcraft/) va en un iframe del mismo origen con ?host=parent, el mismo contrato
// craft-web-host que PdfCraft (pdfcraft.ts). OpencriptG es el «anfitrión»:
//   wordcraft:ready → la app escucha: se abre la hoja de OpencriptG     wordcraft:open  ← abrir {name, bytes}
//   wordcraft:save  → Guardar / Guardar como / Exportar PDF             wordcraft:saved ← guardado (queda en codes/word/)
//   wordcraft:dirty → hay cambios sin guardar                           wordcraft:failed → no se pudo arrancar o guardar
// Cada hoja nueva es web/wordcraft-hoja/hoja-opencriptg.docx (tools/wordcraft-hoja/build.py): una página carta en blanco con el
// logotipo de OpencriptG (icono + nombre) en el encabezado, que se repite en todas las páginas y sale en el PDF.
// «Enviar» manda el documento tal como está en pantalla, en PDF: se le pide a WordCraft que lo exporte (file.exportPdf) y el PDF llega
// por wordcraft:save.
const WC_HOJA = "/wordcraft-hoja/hoja-opencriptg.docx";
const WC_EXTS = /\.(docx|docm|dotx|doc|odt|rtf|md|markdown|txt|html?)$/i;
class WordCraftStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.frame = null;
        this.ready = false;
        this.dirty = false;
        this.pending = null;
        this.capture = null;
        this.sheets = 0;
        this.onMsg = (e) => {
            if (!this.frame || e.source !== this.frame.contentWindow || e.origin !== location.origin)
                return;
            const d = e.data;
            if (!d || typeof d.type !== "string" || !d.type.startsWith("wordcraft:"))
                return;
            const kind = d.type.slice(10);
            if (kind === "ready") {
                this.ready = true;
                this.setState({ status: "ready" });
                if (this.pending) {
                    const p = this.pending;
                    this.pending = null;
                    this.openInApp(p.name, p.bytes);
                }
                else
                    void this.newSheet(true);
            }
            else if (kind === "save" && d.bytes) {
                const name = String(d.name || "Documento.docx");
                // «Enviar» pidió el PDF: se toma una copia de los bytes antes de guardarlo en el laboratorio
                if (this.capture && /\.pdf$/i.test(name)) {
                    const done = this.capture;
                    this.capture = null;
                    done({ name, bytes: d.bytes.slice(0) });
                }
                void this.saveFromApp(name, d.bytes, d.id);
            }
            else if (kind === "dirty")
                this.dirty = !!d.dirty;
            else if (kind === "failed") {
                if (this.state.status === "loading")
                    this.setState({ status: "failed" });
                this.toast("err", "WordCraft: " + (d.error || "no se pudo completar"));
            }
        };
        this.state = { ...this.state, status: "loading", doc: "", lib: null, libOpen: false, libQ: "", opening: "", last: null, sending: false };
    }
    componentDidMount() { super.componentDidMount(); window.addEventListener("message", this.onMsg); }
    componentWillUnmount() { super.componentWillUnmount(); window.removeEventListener("message", this.onMsg); }
    close() { if (this.dirty && !window.confirm("Hay cambios sin guardar en WordCraft. ¿Cerrar de todos modos?"))
        return; super.close(); }
    post(msg, transfer) { var _a, _b; (_b = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow) === null || _b === void 0 ? void 0 : _b.postMessage(msg, location.origin, transfer || []); }
    openInApp(name, bytes) {
        if (!this.ready) {
            this.pending = { name, bytes };
            return;
        }
        this.post({ type: "wordcraft:open", version: "1", name, bytes }, [bytes]);
        this.dirty = false;
        this.setState({ doc: name });
        setTimeout(() => { var _a; return (_a = this.frame) === null || _a === void 0 ? void 0 : _a.focus(); }, 60);
    }
    // Una hoja nueva siempre es la de OpencriptG, con el logotipo en el encabezado.
    async newSheet(first = false) {
        if (!first && this.dirty && !window.confirm("El documento abierto tiene cambios sin guardar. ¿Empezar una hoja nueva de todos modos?"))
            return;
        try {
            const r = await fetch(ocgUrl(WC_HOJA), { cache: "force-cache" });
            if (!r.ok)
                throw new Error("HTTP " + r.status);
            this.sheets++;
            this.openInApp(this.sheets > 1 ? `Hoja OpencriptG ${this.sheets}.docx` : "Hoja OpencriptG.docx", await r.arrayBuffer());
        }
        catch (e) {
            this.toast("err", "No se pudo abrir la hoja de OpencriptG: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    // Lo que WordCraft guarda o exporta llega aquí y queda en el laboratorio (codes/word/).
    async saveFromApp(name, bytes, id) {
        var _a, _b;
        try {
            const r = await fetch(ocgUrl("/api/word/save"), { method: "POST", headers: { "X-OpencriptG-Token": sessionToken, "X-File-Name": encodeURIComponent(name), "Content-Type": "application/octet-stream" }, body: bytes });
            const v = await r.json().catch(() => ({}));
            if (!r.ok)
                throw new Error(v.error || "HTTP " + r.status);
            ocgNoteOutput(v.path);
            if (id !== undefined && id !== null)
                this.post({ type: "wordcraft:saved", id });
            this.setState({ last: v });
            if (!this.state.sending)
                this.toast("ok", `Guardado en el laboratorio: ${v.path}`);
            (_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.refreshFiles) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
        catch (e) {
            this.post({ type: "wordcraft:failed", error: (e === null || e === void 0 ? void 0 : e.message) || "no se pudo guardar", id });
            this.toast("err", "No se pudo guardar: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    // «Enviar» (cabecera): el documento tal como está ahora, con los cambios aunque no estén guardados, convertido a PDF por WordCraft.
    async outboxCurrent() {
        var _a, _b;
        const w = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow;
        if (!this.ready || !((_b = w === null || w === void 0 ? void 0 : w.wordcraft) === null || _b === void 0 ? void 0 : _b.execute))
            throw new Error("WordCraft todavía está cargando");
        this.setState({ sending: true });
        const got = new Promise(resolve => {
            this.capture = resolve;
            setTimeout(() => { if (this.capture === resolve) {
                this.capture = null;
                resolve(null);
            } }, 60000);
        });
        try {
            const base0 = (this.state.doc || "Documento.docx").replace(/\.[^.]+$/, "") || "Documento";
            try {
                await w.wordcraft.execute("file.exportPdf", { path: base0 + ".pdf" });
            } // en la web, path solo da nombre al PDF
            catch (e) {
                this.capture = null;
                throw new Error("WordCraft no pudo crear el PDF: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
            }
            const doc = await got;
            if (!doc)
                throw new Error("WordCraft no entregó el PDF del documento");
            return { kind: "file", name: base0 + ".pdf", data: obB64Bytes(new Uint8Array(doc.bytes)), title: base0 };
        }
        finally {
            this.setState({ sending: false });
        }
    }
    async loadLib() {
        this.setState({ libOpen: !this.state.libOpen, libQ: "" });
        if (this.state.lib)
            return;
        try {
            const r = await api("/api/outbox", "POST", { action: "list" });
            this.setState({ lib: (r.items || []).filter((f) => WC_EXTS.test(f.name)) });
        }
        catch (e) {
            this.setState({ lib: [] });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudieron leer los resultados");
        }
    }
    // Un documento del laboratorio, leído por trozos (/api/outbox read), se abre en WordCraft
    async openFromLab(f) {
        if (this.dirty && !window.confirm("El documento abierto tiene cambios sin guardar. ¿Abrir otro de todos modos?"))
            return;
        this.setState({ opening: f.path });
        try {
            const parts = [];
            let off = 0, size = f.size;
            do {
                const r = await api("/api/outbox", "POST", { action: "read", path: f.path, offset: off });
                const bin = atob(r.data);
                const u = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++)
                    u[i] = bin.charCodeAt(i);
                parts.push(u);
                off += u.length;
                size = r.size;
                if (!u.length)
                    break;
            } while (off < size);
            const all = new Uint8Array(off);
            let p = 0;
            for (const u of parts) {
                all.set(u, p);
                p += u.length;
            }
            this.openInApp(f.name, all.buffer);
            this.setState({ opening: "", libOpen: false });
            await this.ensureLogo();
        }
        catch (e) {
            this.setState({ opening: "" });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir");
        }
    }
    // Un documento abierto del laboratorio que no tiene encabezado recibe el logotipo de OpencriptG en uno nuevo (Insertar › Encabezado ›
    // imagen), como la hoja de OpencriptG. Si ya trae encabezado (por ejemplo, porque se empezó en una hoja de OpencriptG) no se toca.
    async ensureLogo() {
        var _a, _b, _c, _d, _e;
        const w = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow;
        const wc = w === null || w === void 0 ? void 0 : w.wordcraft;
        if (!(wc === null || wc === void 0 ? void 0 : wc.docInspect))
            return;
        try {
            let info = null;
            for (let i = 0; i < 20; i++) { // el documento tarda un momento en abrirse dentro de la app
                await new Promise(r => setTimeout(r, 250));
                info = await wc.docInspect();
                if ((info === null || info === void 0 ? void 0 : info.properties) && this.state.doc && (info.sections || []).length)
                    break;
            }
            const sec = (_c = (_b = info === null || info === void 0 ? void 0 : info.sections) === null || _b === void 0 ? void 0 : _b[0]) === null || _c === void 0 ? void 0 : _c.props;
            if (!sec || ((_d = sec.headers) === null || _d === void 0 ? void 0 : _d.default) != null || ((_e = sec.headers) === null || _e === void 0 ? void 0 : _e.first) != null)
                return;
            const png = await fetch(ocgUrl("/wordcraft-hoja/lockup.png"), { cache: "force-cache" }).then(r => r.arrayBuffer());
            await wc.execute("insert.editHeader", { page: 0 });
            await wc.execute("insert.picture", { data: obB64Bytes(new Uint8Array(png)), width: 202, alt: "OpencriptG" });
            await wc.execute("insert.closeHeader", {});
        }
        catch (e) {
            this.toast("err", "No se pudo poner el logotipo de OpencriptG: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    async download() { const l = this.state.last; if (!l)
        return; try {
        await revealSavedFile(l.path);
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo descargar");
    } }
    render() {
        const s = this.state;
        const q = s.libQ.trim().toLowerCase();
        const lib = (s.lib || []).filter((f) => !q || f.name.toLowerCase().includes(q) || (f.tool || "").toLowerCase().includes(q));
        const bar = h("div", { className: "pc-bar" }, h("button", { className: "vs-btn vs-primary", disabled: s.status !== "ready", onClick: () => void this.newSheet() }, ic("plus", "small-icon"), "Nueva hoja"), h("div", { className: "pc-lib-wrap" }, h("button", { className: "vs-btn", "aria-expanded": s.libOpen, disabled: s.status !== "ready", onClick: () => void this.loadLib() }, ic("folder", "small-icon"), "Abrir del laboratorio"), s.libOpen ? h("div", { className: "pc-lib", role: "dialog", "aria-label": "Documentos del laboratorio" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: true, value: s.libQ, placeholder: "Buscar documento por nombre o herramienta", "aria-label": "Buscar documento", onChange: (e) => this.setState({ libQ: e.target.value }) })), h("div", { className: "pc-lib-list", role: "listbox" }, s.lib === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Buscando documentos…")
            : !lib.length ? h("div", { className: "vs-noresult" }, ic("file"), h("strong", null, s.lib.length ? "Sin resultados" : "Aún no hay documentos en el laboratorio"), h("span", null, "Lo que guardes con Archivo › Guardar en WordCraft aparece aquí (.docx, .odt, .rtf, .md o .txt)."))
                : lib.slice(0, 100).map((f) => h("button", { key: f.path, role: "option", className: "ob-row", disabled: !!s.opening, onClick: () => void this.openFromLab(f) }, h("span", { className: "ob-ico" }, (f.name.split(".").pop() || "DOC").toUpperCase().slice(0, 4)), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, f.name), h("small", { className: "truncate" }, `${f.tool || "Laboratorio"} · ${obSize(f.size)}`)), s.opening === f.path ? h("span", { className: "vs-spin" }) : null)))) : null), s.doc ? h("span", { className: "wc-doc", title: s.doc }, h("img", { src: ocgUrl("/wordcraft-hoja/lockup.png"), alt: "", "aria-hidden": "true" }), h("span", { className: "truncate" }, s.doc)) : null, h("span", { className: "pc-hint" }, ic("send", "small-icon"), "Cada hoja nueva lleva el logotipo de OpencriptG. ", h("b", null, "Enviar"), " la manda en PDF al buzón de la cuenta."), s.last ? h("button", { className: "vs-btn", onClick: () => void this.download(), title: s.last.path }, ic("download", "small-icon"), OCG_WEB ? "Descargar " + s.last.name : "Mostrar " + s.last.name) : null);
        const body = h("div", { className: "pc-wrap" }, bar, h("div", { className: "pc-stage wc-stage" }, s.status === "loading" ? h("div", { className: "pc-loading", role: "status" }, h("span", { className: "vs-spin" }), "Cargando WordCraft… (la primera vez descarga unos 22 MB)") : null, s.status === "failed" ? h("div", { className: "pc-loading wc-failed", role: "alert" }, ic("info"), "WordCraft necesita WebGPU o WebGL2 en este navegador.") : null, s.sending ? h("div", { className: "wc-sending", role: "status" }, h("span", { className: "vs-spin" }), "Creando el PDF del documento…") : null, h("iframe", { className: "pc-frame", title: "WordCraft", src: ocgUrl("/wordcraft/index.html?host=parent&control&author=OpencriptG"), ref: (el) => { this.frame = el; }, allow: "clipboard-read; clipboard-write" })));
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "WordCraft 0.18 · Rust → WebAssembly"), h("span", { className: "eoc-engine on" }, "Word (.docx), ODT, RTF, Markdown"), h("span", { className: "eoc-engine on" }, "Exporta a PDF"));
        return this.shell({ cls: "pc-dialog wc-dialog", icon: "pen", tag: "DOC", title: "WordCraft", id: "wc-title", desc: "Escribe y edita documentos como en Word, con el logotipo de OpencriptG en cada hoja. La app original dentro de OpencriptG.", engines, body });
    }
}
