"use strict";
// ── Apps de ArtCraft dentro de OpencriptG, tal cual (github.com/storytold, MIT OR Apache-2.0; docs/ARTCRAFT.md de la plataforma) ──
// PdfCraft va compilada dentro del programa (web/pdfcraft/); las demás son la versión web oficial de cada release, instalada en la
// plataforma (/craft/<app>/, scripts/install-craft-apps.py). Todas comparten el contrato de anfitrión craft-web-host (README de
// crates/web-host en storytold/craft-libs): con ?host=parent, OpencriptG es el «anfitrión»:
//   <app>:ready  → la app puede abrir un documento         <app>:open  ← abrir {name, bytes}
//   <app>:save   → Guardar / Guardar como / Exportar        <app>:saved ← guardado (queda en el laboratorio)
//   <app>:dirty  → hay cambios sin guardar                  <app>:failed → no se pudo abrir o guardar
// Una app que no anuncia «ready» funciona igual, con su propio Abrir y Guardar (descarga); entonces no se ofrecen abrir del
// laboratorio ni enviar el documento actual. PdfCraft firma: «Fill & Sign» y «Sign with a Digital ID» (PAdES).
const CRAFT_APPS = [
    { id: "pdfcraft", name: "PdfCraft", tag: "PDF", icon: "pen", builtin: true, exts: ["pdf"], desc: "Lee, organiza, combina, divide, protege, rellena y firma PDF.",
        hint: "Para firmar: «Fill & Sign» (firma dibujada o escrita) o «Sign with a Digital ID» (certificado .p12/.pfx)." },
    { id: "photocraft", name: "PhotoCraft", tag: "FOTO", icon: "layers", exts: ["psd", "png", "jpg", "jpeg", "webp", "gif", "tif", "tiff", "bmp", "ora", "kra", "xcf"], desc: "Edición de imagen: capas, máscaras, texto y archivos PSD reales." },
    { id: "vectorcraft", name: "VectorCraft", tag: "VECTOR", icon: "spark", exts: ["svg", "ai", "eps", "pdf", "vectorcraft"], desc: "Ilustración vectorial." },
    { id: "filmcraft", name: "FilmCraft", tag: "VÍDEO", icon: "play", exts: ["mp4", "webm", "mov", "mkv", "m4v", "mp3", "wav"], desc: "Edición de vídeo, color y sonido." },
    { id: "lightcraft", name: "LightCraft", tag: "RAW", icon: "camera", exts: ["jpg", "jpeg", "png", "tif", "tiff", "dng", "cr2", "cr3", "nef", "arw", "raf", "orf", "rw2"], desc: "Biblioteca de fotos y revelado RAW." },
    { id: "effectcraft", name: "EffectCraft", tag: "FX", icon: "spark", exts: ["mp4", "webm", "mov", "png", "json", "lottie", "aep"], desc: "Motion graphics y efectos visuales." },
    { id: "designcraft", name: "DesignCraft", tag: "MAQUETA", icon: "grid", exts: ["idml", "indd", "pdf", "sla", "designcraft"], desc: "Maquetación y publicación de páginas." },
    { id: "figcraft", name: "FigCraft", tag: "UI", icon: "grid", exts: ["fig", "svg", "png", "penpot", "figcraft"], desc: "Diseño de interfaces y prototipos." },
    { id: "wordcraft", name: "WordCraft", tag: "TEXTO", icon: "file", exts: ["docx", "doc", "odt", "rtf", "md", "txt", "html"], desc: "Procesador de textos y documentos." },
    { id: "soundcraft", name: "SoundCraft", tag: "AUDIO", icon: "play", exts: ["wav", "mp3", "ogg", "flac", "m4a", "aif", "aiff", "webm"], desc: "Grabación y edición de audio." },
    { id: "deckcraft", name: "DeckCraft", tag: "DIAPOS", icon: "layers", exts: ["pptx", "ppt", "odp", "key", "pdf"], desc: "Presentaciones y diapositivas." },
    { id: "cadcraft", name: "CADCraft", tag: "CAD", icon: "hash", exts: ["dxf", "dwg", "svg", "step", "stp", "stl"], desc: "Diseño asistido por ordenador." },
    { id: "gridcraft", name: "GridCraft", tag: "HOJAS", icon: "grid", exts: ["xlsx", "xls", "ods", "csv", "tsv"], desc: "Hojas de cálculo y datos." },
    { id: "texturecraft", name: "TextureCraft", tag: "3D", icon: "layers", exts: ["png", "jpg", "jpeg", "exr", "tga", "psd", "obj", "glb", "gltf"], desc: "Pintura de texturas 3D." },
    { id: "craft-anything", name: "Craft Anything", tag: "CRAFT", icon: "code", exts: [], desc: "Mira cómo funciona cualquier programa y construye el tuyo." },
];
function craftApp(id) { return CRAFT_APPS.find(c => c.id === id) || CRAFT_APPS[0]; }
class CraftStudio extends ToolDialog {
    get c() { return craftApp(this.props.craft); }
    constructor(props) {
        super(props);
        this.frame = null;
        this.ready = false;
        this.dirty = false;
        this.pending = null;
        this.capture = null;
        this.loadTimer = 0;
        this.onMsg = (e) => {
            if (!this.frame || e.source !== this.frame.contentWindow || e.origin !== location.origin)
                return;
            const d = e.data, pre = this.c.id + ":";
            if (!d || typeof d.type !== "string" || !d.type.startsWith(pre))
                return;
            const kind = d.type.slice(pre.length);
            if (kind === "ready") {
                this.ready = true;
                clearTimeout(this.loadTimer);
                this.setState({ status: "ready", host: true });
                this.post({ type: pre + "host", version: "1" });
                if (this.pending) {
                    const p = this.pending;
                    this.pending = null;
                    this.openInApp(p.name, p.bytes);
                }
            }
            else if (kind === "save" && d.bytes) {
                const name = String(d.name || "documento");
                // «Enviar» pidió el documento: se toma una copia de los bytes antes de guardarlo en el laboratorio
                if (this.capture) {
                    const done = this.capture;
                    this.capture = null;
                    done({ name, bytes: d.bytes.slice(0) });
                }
                void this.saveFromApp(name, d.bytes, d.id);
            }
            else if (kind === "dirty")
                this.dirty = !!d.dirty;
            else if (kind === "failed")
                this.toast("err", `${this.c.name}: ` + (d.error || "no se pudo completar"));
        };
        this.state = { ...this.state, status: "loading", host: false, lib: null, libOpen: false, libQ: "", opening: "", last: null };
    }
    componentDidMount() { super.componentDidMount(); window.addEventListener("message", this.onMsg); }
    componentWillUnmount() { super.componentWillUnmount(); window.removeEventListener("message", this.onMsg); clearTimeout(this.loadTimer); }
    close() { if (this.dirty && !window.confirm(`Hay cambios sin guardar en ${this.c.name}. ¿Cerrar de todos modos?`))
        return; super.close(); }
    // Sin «ready» (apps que no usan el contrato de anfitrión) el aviso de carga se quita poco después de cargar la página.
    frameLoaded() { clearTimeout(this.loadTimer); this.loadTimer = window.setTimeout(() => { if (this.state.status === "loading")
        this.setState({ status: "ready" }); }, 2500); }
    post(msg, transfer) { var _a, _b; (_b = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow) === null || _b === void 0 ? void 0 : _b.postMessage(msg, location.origin, transfer || []); }
    openInApp(name, bytes) {
        if (!this.ready) {
            this.pending = { name, bytes };
            return;
        }
        this.post({ type: this.c.id + ":open", version: "1", name, bytes }, [bytes]);
    }
    saveUrl() { return this.c.builtin ? "/api/pdf/save" : "/api/craft/save?app=" + encodeURIComponent(this.c.id); }
    // Lo que la app guarda llega aquí y queda en el laboratorio; «Enviar» de la cabecera lo propone después.
    async saveFromApp(name, bytes, id) {
        var _a, _b;
        try {
            const r = await fetch(ocgUrl(this.saveUrl()), { method: "POST", headers: { "X-OpencriptG-Token": sessionToken, "X-File-Name": encodeURIComponent(name), "Content-Type": "application/octet-stream" }, body: bytes });
            const v = await r.json().catch(() => ({}));
            if (!r.ok)
                throw new Error(v.error || "HTTP " + r.status);
            ocgNoteOutput(v.path);
            if (id !== undefined && id !== null)
                this.post({ type: this.c.id + ":saved", id });
            this.setState({ last: v });
            this.toast("ok", `Guardado en el laboratorio: ${v.path}`);
            (_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.refreshFiles) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
        catch (e) {
            this.post({ type: this.c.id + ":failed", error: (e === null || e === void 0 ? void 0 : e.message) || "no se pudo guardar", id });
            this.toast("err", "No se pudo guardar: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    // «Enviar» (cabecera): el documento tal como está ahora en la app, con los cambios aunque no estén guardados. Se le pide que guarde
    // (window.<app>.execute("file.save"), con ?control): guardar entrega los bytes del documento actual (<app>:save), que además quedan
    // en el laboratorio. Una app sin contrato de anfitrión no lo ofrece: el diálogo enseña sus resultados guardados.
    async outboxCurrent() {
        var _a;
        const w = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow;
        const api2 = w && (w[this.c.id] || w[this.c.id.replace(/-/g, "")]);
        if (!this.ready || !(api2 === null || api2 === void 0 ? void 0 : api2.execute))
            return null;
        const got = new Promise(resolve => {
            this.capture = resolve;
            setTimeout(() => { if (this.capture === resolve) {
                this.capture = null;
                resolve(null);
            } }, 15000);
        });
        try {
            await api2.execute("file.save", {});
        }
        catch (e) {
            this.capture = null;
            throw new Error(`${this.c.name} no pudo preparar el documento: ` + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
        const doc = await got;
        if (!doc)
            throw new Error(`No hay ningún documento abierto en ${this.c.name}`);
        const name = this.c.builtin && !/\.pdf$/i.test(doc.name) ? doc.name + ".pdf" : doc.name;
        return { kind: "file", name, data: obB64Bytes(new Uint8Array(doc.bytes)), title: name.replace(/\.[a-z0-9]+$/i, "") };
    }
    matches(name) { const ex = this.c.exts; return !ex.length || ex.includes((name.split(".").pop() || "").toLowerCase()); }
    async loadLib() {
        this.setState({ libOpen: !this.state.libOpen, libQ: "" });
        if (this.state.lib)
            return;
        try {
            const r = await api("/api/outbox", "POST", { action: "list" });
            this.setState({ lib: (r.items || []).filter((f) => this.matches(f.name)) });
        }
        catch (e) {
            this.setState({ lib: [] });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudieron leer los resultados");
        }
    }
    // Un archivo del laboratorio, leído por trozos (/api/outbox read), se abre en la app
    async openFromLab(f) {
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
        }
        catch (e) {
            this.setState({ opening: "" });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir");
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
        const s = this.state, c = this.c;
        const q = s.libQ.trim().toLowerCase();
        const lib = (s.lib || []).filter((f) => !q || f.name.toLowerCase().includes(q) || (f.tool || "").toLowerCase().includes(q));
        const kinds = c.exts.length ? c.exts.slice(0, 6).map(x => x.toUpperCase()).join(", ") + (c.exts.length > 6 ? "…" : "") : "cualquier archivo";
        const src = c.builtin ? "/pdfcraft/index.html" : `/craft/${c.id}/index.html`;
        const bar = h("div", { className: "pc-bar" }, h("div", { className: "pc-lib-wrap" }, h("button", { className: "vs-btn", "aria-expanded": s.libOpen, disabled: !s.host, title: s.host ? "" : `${c.name} abre sus archivos con su propio menú (File › Open)`, onClick: () => void this.loadLib() }, ic("folder", "small-icon"), "Abrir del laboratorio"), s.libOpen ? h("div", { className: "pc-lib", role: "dialog", "aria-label": "Archivos del laboratorio" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: true, value: s.libQ, placeholder: `Buscar (${kinds})`, "aria-label": "Buscar archivo", onChange: (e) => this.setState({ libQ: e.target.value }) })), h("div", { className: "pc-lib-list", role: "listbox" }, s.lib === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Buscando…")
            : !lib.length ? h("div", { className: "vs-noresult" }, ic("file"), h("strong", null, s.lib.length ? "Sin resultados" : "No hay archivos de este tipo en el laboratorio"), h("span", null, `Abre uno de tu equipo con File › Open de ${c.name}.`))
                : lib.slice(0, 100).map((f) => h("button", { key: f.path, role: "option", className: "ob-row", disabled: !!s.opening, onClick: () => void this.openFromLab(f) }, h("span", { className: "ob-ico" }, (f.name.split(".").pop() || "").slice(0, 4).toUpperCase()), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, f.name), h("small", { className: "truncate" }, `${f.tool || "Laboratorio"} · ${obSize(f.size)}`)), s.opening === f.path ? h("span", { className: "vs-spin" }) : null)))) : null), h("span", { className: "pc-hint" }, ic(c.hint ? "pen" : "info", "small-icon"), c.hint || (s.host ? "Lo que guardes queda en el laboratorio y se puede enviar a una cuenta." : `${c.name} guarda descargando el archivo; súbelo después donde lo necesites.`)), s.last ? h("button", { className: "vs-btn", onClick: () => void this.download(), title: s.last.path }, ic("download", "small-icon"), OCG_WEB ? "Descargar " + s.last.name : "Mostrar " + s.last.name) : null);
        const body = h("div", { className: "pc-wrap" }, bar, h("div", { className: "pc-stage" }, s.status === "loading" ? h("div", { className: "pc-loading", role: "status" }, h("span", { className: "vs-spin" }), `Cargando ${c.name}… (la primera vez descarga su motor)`) : null, h("iframe", { className: "pc-frame", title: c.name, src: ocgUrl(`${src}?host=parent&control&author=OpencriptG`), ref: (el) => { this.frame = el; }, onLoad: () => this.frameLoaded(), allow: "clipboard-read; clipboard-write; microphone; camera; fullscreen" })));
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, `${c.name} · Rust → WebAssembly`), h("span", { className: "eoc-engine on" }, "App original de ArtCraft, sin cambios"), s.host ? h("span", { className: "eoc-engine on" }, "Conectada al laboratorio") : null);
        return this.shell({ cls: "pc-dialog", icon: c.icon, tag: c.tag, title: c.name, id: "pc-title", desc: `${c.desc} La app original, sin cambios, dentro de OpencriptG.`, engines, body, tool: c.builtin ? "PdfCraft" : craftToolLabel(c.id) });
    }
}
// El nombre con que el laboratorio etiqueta lo que guarda cada app (igual que craftLabel en cmd/desktop/outbox.go).
function craftToolLabel(id) { return craftApp(id).name; }
// PdfCraft mantiene su nombre de clase (app.ts la abre desde el menú PDF).
class PdfCraftStudio extends CraftStudio {
    constructor(props) { super({ ...props, craft: "pdfcraft" }); }
}
