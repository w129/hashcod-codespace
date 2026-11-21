"use strict";
// ── PdfCraft: lector y editor de PDF con firma, tal cual (github.com/storytold/pdfcraft, MIT OR Apache-2.0) ──
// La app original (Rust → WebAssembly, web/pdfcraft/) va en un iframe del mismo origen con ?host=parent: el contrato craft-web-host
// (README de crates/web-host en storytold/craft-libs). OpencriptG es el «anfitrión»:
//   pdfcraft:ready  → la app puede abrir un documento         pdfcraft:open  ← abrir {name, bytes}
//   pdfcraft:save   → Guardar / Guardar como / Exportar        pdfcraft:saved ← guardado (se guarda en codes/pdf/ del laboratorio)
//   pdfcraft:dirty  → hay cambios sin guardar                  pdfcraft:failed → no se pudo abrir o guardar
// Firmar: dentro de PdfCraft, «Fill & Sign» (firma dibujada, escrita o imagen) y «Sign with a Digital ID» (firma digital PAdES con
// certificado .p12/.pfx). Para enviar a firmar a otras personas, la plataforma tiene SignuDoc (docs/SIGNUDOC.md de la plataforma).
class PdfCraftStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.frame = null;
        this.ready = false;
        this.dirty = false;
        this.pending = null;
        this.onMsg = (e) => {
            if (!this.frame || e.source !== this.frame.contentWindow || e.origin !== location.origin)
                return;
            const d = e.data;
            if (!d || typeof d.type !== "string" || !d.type.startsWith("pdfcraft:"))
                return;
            const kind = d.type.slice(9);
            if (kind === "ready") {
                this.ready = true;
                this.setState({ status: "ready" });
                this.post({ type: "pdfcraft:host", version: "1" });
                if (this.pending) {
                    const p = this.pending;
                    this.pending = null;
                    this.openInApp(p.name, p.bytes);
                }
            }
            else if (kind === "save" && d.bytes)
                void this.saveFromApp(String(d.name || "documento.pdf"), d.bytes, d.id);
            else if (kind === "dirty")
                this.dirty = !!d.dirty;
            else if (kind === "failed")
                this.toast("err", "PdfCraft: " + (d.error || "no se pudo completar"));
        };
        this.state = { ...this.state, status: "loading", lib: null, libOpen: false, libQ: "", opening: "", last: null };
    }
    componentDidMount() { super.componentDidMount(); window.addEventListener("message", this.onMsg); }
    componentWillUnmount() { super.componentWillUnmount(); window.removeEventListener("message", this.onMsg); }
    close() { if (this.dirty && !window.confirm("Hay cambios sin guardar en PdfCraft. ¿Cerrar de todos modos?"))
        return; super.close(); }
    post(msg, transfer) { var _a, _b; (_b = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow) === null || _b === void 0 ? void 0 : _b.postMessage(msg, location.origin, transfer || []); }
    openInApp(name, bytes) {
        if (!this.ready) {
            this.pending = { name, bytes };
            return;
        }
        this.post({ type: "pdfcraft:open", version: "1", name, bytes }, [bytes]);
    }
    // Lo que PdfCraft guarda llega aquí y queda en el laboratorio (codes/pdf/); «Enviar» de la cabecera lo propone después.
    async saveFromApp(name, bytes, id) {
        var _a, _b;
        try {
            const r = await fetch(ocgUrl("/api/pdf/save"), { method: "POST", headers: { "X-OpencriptG-Token": sessionToken, "X-File-Name": encodeURIComponent(name), "Content-Type": "application/octet-stream" }, body: bytes });
            const v = await r.json().catch(() => ({}));
            if (!r.ok)
                throw new Error(v.error || "HTTP " + r.status);
            ocgNoteOutput(v.path);
            if (id !== undefined && id !== null)
                this.post({ type: "pdfcraft:saved", id });
            this.setState({ last: v });
            this.toast("ok", `Guardado en el laboratorio: ${v.path}`);
            (_b = (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.refreshFiles) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
        catch (e) {
            this.post({ type: "pdfcraft:failed", error: (e === null || e === void 0 ? void 0 : e.message) || "no se pudo guardar", id });
            this.toast("err", "No se pudo guardar: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    async loadLib() {
        this.setState({ libOpen: !this.state.libOpen, libQ: "" });
        if (this.state.lib)
            return;
        try {
            const r = await api("/api/outbox", "POST", { action: "list" });
            this.setState({ lib: (r.items || []).filter((f) => /\.pdf$/i.test(f.name)) });
        }
        catch (e) {
            this.setState({ lib: [] });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudieron leer los resultados");
        }
    }
    // Un PDF del laboratorio, leído por trozos (/api/outbox read), se abre en PdfCraft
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
        const s = this.state;
        const q = s.libQ.trim().toLowerCase();
        const lib = (s.lib || []).filter((f) => !q || f.name.toLowerCase().includes(q) || (f.tool || "").toLowerCase().includes(q));
        const bar = h("div", { className: "pc-bar" }, h("div", { className: "pc-lib-wrap" }, h("button", { className: "vs-btn", "aria-expanded": s.libOpen, onClick: () => void this.loadLib() }, ic("folder", "small-icon"), "Abrir del laboratorio"), s.libOpen ? h("div", { className: "pc-lib", role: "dialog", "aria-label": "PDF del laboratorio" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: true, value: s.libQ, placeholder: "Buscar PDF por nombre o herramienta", "aria-label": "Buscar PDF", onChange: (e) => this.setState({ libQ: e.target.value }) })), h("div", { className: "pc-lib-list", role: "listbox" }, s.lib === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Buscando PDF…")
            : !lib.length ? h("div", { className: "vs-noresult" }, ic("file"), h("strong", null, s.lib.length ? "Sin resultados" : "Aún no hay PDF en el laboratorio"), h("span", null, "Crea uno con Etiquetas, CipherLine o el Convertidor, o abre uno de tu equipo con File › Open de PdfCraft."))
                : lib.slice(0, 100).map((f) => h("button", { key: f.path, role: "option", className: "ob-row", disabled: !!s.opening, onClick: () => void this.openFromLab(f) }, h("span", { className: "ob-ico" }, "PDF"), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, f.name), h("small", { className: "truncate" }, `${f.tool || "Laboratorio"} · ${obSize(f.size)}`)), s.opening === f.path ? h("span", { className: "vs-spin" }) : null)))) : null), h("span", { className: "pc-hint" }, ic("pen", "small-icon"), "Para firmar: ", h("b", null, "Fill & Sign"), " (firma dibujada o escrita) o ", h("b", null, "Sign with a Digital ID"), " (certificado .p12/.pfx). Al guardar, el PDF queda en el laboratorio."), s.last ? h("button", { className: "vs-btn", onClick: () => void this.download(), title: s.last.path }, ic("download", "small-icon"), OCG_WEB ? "Descargar " + s.last.name : "Mostrar " + s.last.name) : null);
        const body = h("div", { className: "pc-wrap" }, bar, h("div", { className: "pc-stage" }, s.status === "loading" ? h("div", { className: "pc-loading", role: "status" }, h("span", { className: "vs-spin" }), "Cargando PdfCraft… (la primera vez descarga unos 22 MB)") : null, h("iframe", { className: "pc-frame", title: "PdfCraft", src: ocgUrl("/pdfcraft/index.html?host=parent&author=OpencriptG"), ref: (el) => { this.frame = el; }, allow: "clipboard-read; clipboard-write" })));
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "PdfCraft 0.21 · Rust → WebAssembly"), h("span", { className: "eoc-engine on" }, "Firma PAdES con Digital ID"), h("span", { className: "eoc-engine on" }, "OCR local (ocrs)"));
        return this.shell({ cls: "pc-dialog", icon: "file", tag: "PDF", title: "PdfCraft", id: "pc-title", desc: "Lee, organiza, combina, divide, protege, rellena y firma PDF. La app original, sin cambios, dentro de OpencriptG.", engines, body });
    }
}
// ── SignuDoc: enviar documentos a firmar (solo en el panel; la app tal cual corre en la plataforma, docs/SIGNUDOC.md) ──
// SignuDoc (github.com/NYLLON-SOFTWARE/SignuDoc, MIT) vive en su propio dominio y tiene sus propias cuentas: aquí se ve su estado
// (GET /api/admin/signudoc de la plataforma, solo administradores), el token de su primera configuración y cómo empezar.
class SignuDocStudio extends ToolDialog {
    constructor(props) { super(props); this.state = { ...this.state, st: null, err: "", showTok: false, lib: null }; }
    componentDidMount() { super.componentDidMount(); void this.load(); }
    async load() {
        this.setState({ err: "" });
        try {
            const r = await fetch("/api/admin/signudoc", { credentials: "same-origin", cache: "no-store" });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok)
                throw new Error(d.error || `HTTP ${r.status}`);
            this.setState({ st: d });
        }
        catch (e) {
            this.setState({ err: (e === null || e === void 0 ? void 0 : e.message) || "No se pudo consultar SignuDoc", st: null });
        }
    }
    async libList() {
        try {
            const r = await api("/api/outbox", "POST", { action: "list" });
            this.setState({ lib: (r.items || []).filter((f) => /\.pdf$/i.test(f.name)).slice(0, 30) });
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    // Descarga al equipo un PDF del laboratorio para subirlo en SignuDoc (sus documentos entran por su propia página).
    async grab(f) {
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
            const url = URL.createObjectURL(new Blob(parts, { type: "application/pdf" }));
            const a = document.createElement("a");
            a.href = url;
            a.download = f.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            this.toast("ok", `${f.name} descargado: súbelo en «New envelope» de SignuDoc`);
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo descargar");
        }
    }
    row(label, ok, text) {
        return h("div", { className: "sd-row", key: label }, h("span", { className: "sd-dot " + (ok === null ? "wait" : ok ? "ok" : "bad") }), h("span", { className: "sd-k" }, label), h("span", { className: "sd-v" }, text));
    }
    render() {
        const s = this.state, st = s.st;
        const body = h("div", { className: "sd-wrap" }, s.err ? h("div", { className: "lb-err", role: "alert" }, ic("info", "small-icon"), s.err, h("button", { className: "vs-btn", onClick: () => void this.load() }, "Reintentar"))
            : !st ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Consultando SignuDoc…")
                : [
                    h("section", { className: "vs-step", key: "st" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "1"), "Estado"), this.row("Servicio", !st.installed ? false : st.running ? true : null, !st.installed ? "No está instalado en esta imagen" : st.running ? "En marcha" : "Arrancando… (tarda un minuto tras cada despliegue)"), this.row("Dirección", true, st.url), this.row("Correo", st.email, st.email ? "Resend conectado: los firmantes reciben su enlace por correo" : "Sin RESEND_API_KEY: SignuDoc no puede enviar los enlaces de firma por correo"), this.row("Documentos", st.storage === "supabase", st.storage === "supabase" ? "Supabase Storage (bucket privado «signudoc»)" : "Disco del contenedor: se borran en cada despliegue"), h("button", { className: "vs-btn", onClick: () => void this.load() }, ic("refresh", "small-icon"), "Actualizar")),
                    st.setupPending ? h("section", { className: "vs-step", key: "su" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Primera configuración"), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Abre SignuDoc, pon el nombre de la organización, el correo de soporte y tu cuenta de administrador, y pega este token en «Setup token». Solo hace falta una vez."), h("div", { className: "lb-code-val" }, h("code", null, s.showTok ? st.setupToken : "•".repeat(24)), h("button", { className: "icon-btn", title: s.showTok ? "Ocultar" : "Mostrar", onClick: () => this.setState({ showTok: !s.showTok }) }, ic("key", "small-icon")), h("button", { className: "icon-btn", title: "Copiar", onClick: () => void this.copy(st.setupToken, "Token copiado") }, ic("copy", "small-icon")))) : null,
                    h("section", { className: "vs-step", key: "go" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, st.setupPending ? "3" : "2"), "Enviar un documento a firmar"), h("ol", { className: "sd-steps" }, h("li", null, "En SignuDoc, «New envelope»: sube el PDF."), h("li", null, "Añade los firmantes (orden o a la vez) y coloca sus campos: firma, iniciales, fecha, texto…"), h("li", null, "Envía. Cada firmante abre su enlace y firma dibujando o escribiendo; al final todos reciben el PDF sellado (PAdES) con su certificado de auditoría.")), h("div", { className: "sd-actions" }, h("a", { className: "vs-btn vs-primary", href: st.url, target: "_blank", rel: "noopener" }, ic("right", "small-icon"), "Abrir SignuDoc"), h("button", { className: "vs-btn", onClick: () => void this.libList() }, ic("download", "small-icon"), "Descargar un PDF del laboratorio"), h("button", { className: "vs-btn", onClick: () => { var _a; (_a = this.props.app) === null || _a === void 0 ? void 0 : _a.setState({ pdf: true }); this.close(); } }, ic("pen", "small-icon"), "Firmar yo mismo con PdfCraft")), s.lib ? h("div", { className: "pc-lib-list sd-lib" }, s.lib.length ? s.lib.map((f) => h("button", { key: f.path, className: "ob-row", onClick: () => void this.grab(f) }, h("span", { className: "ob-ico" }, "PDF"), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, f.name), h("small", null, `${f.tool || "Laboratorio"} · ${obSize(f.size)}`))))
                        : h("div", { className: "vs-noresult" }, "No hay PDF en el laboratorio")) : null)
                ]);
        return this.shell({ cls: "eoc-dialog sd-dialog", icon: "pen", tag: "FIRMA", title: "SignuDoc", id: "sd-title", desc: "Firma electrónica para enviar documentos a otras personas: campos, orden de firma, PDF sellado y certificado de auditoría. La app SignuDoc tal cual, en la plataforma.", body });
    }
}
