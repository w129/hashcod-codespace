"use strict";
// ── WordCraft: procesador de textos tipo Word, tal cual (github.com/storytold/wordcraft, MIT OR Apache-2.0) ──
// La versión web oficial (Rust → WebAssembly, web/wordcraft/) va en un iframe del mismo origen con ?host=parent, el mismo contrato
// craft-web-host que PdfCraft (pdfcraft.ts). OpencriptG es el «anfitrión»:
//   wordcraft:ready → la app escucha: se abre la hoja de OpencriptG     wordcraft:open  ← abrir {name, bytes}
//   wordcraft:save  → Guardar / Guardar como / Exportar PDF             wordcraft:saved ← guardado (queda en codes/word/)
//   wordcraft:dirty → hay cambios sin guardar                           wordcraft:failed → no se pudo arrancar o guardar
// El logotipo de OpencriptG sale SIEMPRE en el encabezado:
//   · cada hoja de OpencriptG (web/wordcraft-hoja/hoja-opencriptg.docx, tools/wordcraft-hoja/build.py) ya lo trae;
//   · OpencriptG vigila los documentos abiertos en WordCraft (view.switchWindows, cada 1,5 s): uno nuevo —Archivo › Nuevo, una plantilla
//     de la app, un documento del laboratorio o del equipo— se revisa, y a cada encabezado que no lo tenga se le pone arriba (la imagen
//     lleva el texto alternativo «OpencriptG», que es la marca que se busca); si no tiene encabezado, se le crea;
//   · el documento activo se vuelve a revisar cada pocos segundos y siempre antes de «Enviar», por si se borró el logotipo.
// «Enviar» manda el documento tal como está en pantalla, en PDF (file.exportPdf; el PDF llega por wordcraft:save).
// Carga: el motor (61 MB, 22 MB comprimidos) se descarga con barra de progreso antes de abrir la app y queda en la caché del navegador
// para siempre (lleva la huella en el nombre); al abrir el menú Documentos se empieza a descargar en segundo plano.
const WC_HOJA = "/wordcraft-hoja/hoja-opencriptg.docx";
const WC_LOGO = "/wordcraft-hoja/lockup.png";
const WC_WASM = "/wordcraft/wordcraft-web-bc9cdbc0b42827ee_bg.wasm";
const WC_WASM_BYTES = 60994261; // tamaño del motor sin comprimir (lo que cuenta fetch)
const WC_MARK = "OpencriptG"; // texto alternativo de la imagen del logotipo
const WC_VIA = { email: "Correo y contraseña", google: "Google", github: "GitHub", apple: "Apple", azure: "Microsoft", gitlab: "GitLab" };
const WC_EXTS = /\.(docx|docm|dotx|doc|odt|rtf|md|markdown|txt|html?)$/i;
// Descarga del motor (una sola vez por página): progreso compartido entre la precarga del menú y la ventana.
let wcDownload = null;
let wcLoaded = 0;
const wcListeners = new Set();
function wcFetchEngine() {
    if (wcDownload)
        return wcDownload;
    wcDownload = (async () => {
        try {
            const r = await fetch(ocgUrl(WC_WASM), { credentials: "same-origin" });
            if (!r.ok || !r.body)
                return false;
            const rd = r.body.getReader();
            for (;;) {
                const { done, value } = await rd.read();
                if (done)
                    break;
                wcLoaded += value.length;
                wcListeners.forEach(f => f());
            }
            wcLoaded = WC_WASM_BYTES;
            wcListeners.forEach(f => f());
            return true;
        }
        catch {
            wcDownload = null;
            return false;
        }
    })();
    return wcDownload;
}
/** Precarga en segundo plano (al abrir el menú Documentos): WordCraft abre al momento después. */
function wcWarm() {
    const c = navigator.connection;
    if (c === null || c === void 0 ? void 0 : c.saveData)
        return;
    void wcFetchEngine();
}
// Motor gráfico: WebGL2 siempre que exista (estable en todos los equipos; WebGPU puede perder el dispositivo, como pasó con
// VectorCraft); WebGPU si no hay WebGL2; ninguno → aviso sin descargar nada.
function wcBackends() {
    let gl2 = false;
    try {
        gl2 = !!document.createElement("canvas").getContext("webgl2");
    }
    catch {
        gl2 = false;
    }
    const gpu = !!navigator.gpu;
    return [...(gl2 ? ["webgl"] : []), ...(gpu ? ["webgpu"] : [])];
}
class WordCraftStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.frame = null;
        this.ready = false;
        this.dirty = false;
        this.pending = null;
        this.capture = null;
        this.sheets = 0;
        this.backends = [];
        this.attempt = 0;
        this.checked = new Set();
        this.activeId = -1;
        this.stamping = false;
        this.watchTimer = 0;
        this.startTimer = 0;
        this.tick = 0;
        this.logoB64 = "";
        this.onProgress = () => { if (this.state.status === "download")
            this.setState({ pct: Math.min(99, Math.floor(wcLoaded / WC_WASM_BYTES * 100)) }); };
        this.onMsg = (e) => {
            if (!this.frame || e.source !== this.frame.contentWindow || e.origin !== location.origin)
                return;
            const d = e.data;
            if (!d || typeof d.type !== "string" || !d.type.startsWith("wordcraft:"))
                return;
            const kind = d.type.slice(10);
            if (kind === "ready") {
                this.ready = true;
                clearTimeout(this.startTimer);
                this.setState({ status: "ready" });
                if (this.pending) {
                    const p = this.pending;
                    this.pending = null;
                    this.openInApp(p.name, p.bytes);
                }
                else
                    void this.newSheet(true);
                this.startWatch();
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
            else if (kind === "failed")
                this.failed(String(d.error || ""));
        };
        this.state = { ...this.state, status: "download", pct: 0, src: "", doc: "", docs: 0, lib: null, libOpen: false, libQ: "", opening: "", last: null, sending: false, error: "", accOpen: false, accQ: "", accs: null, accErr: "", accFmt: "email", accPro: false, inserting: "" };
    }
    componentDidMount() {
        super.componentDidMount();
        window.addEventListener("message", this.onMsg);
        wcListeners.add(this.onProgress);
        void this.boot();
    }
    componentWillUnmount() { super.componentWillUnmount(); window.removeEventListener("message", this.onMsg); wcListeners.delete(this.onProgress); clearInterval(this.watchTimer); clearTimeout(this.startTimer); }
    close() { if (this.dirty && !window.confirm("Hay cambios sin guardar en WordCraft. ¿Cerrar de todos modos?"))
        return; super.close(); }
    // Arranque: motor gráfico → descarga del motor con progreso → app
    async boot() {
        this.backends = wcBackends();
        this.attempt = 0;
        this.ready = false;
        if (!this.backends.length) {
            this.setState({ status: "nogpu" });
            return;
        }
        this.setState({ status: "download", pct: Math.min(99, Math.floor(wcLoaded / WC_WASM_BYTES * 100)), src: "" });
        await wcFetchEngine(); // si falla, la app lo descarga ella misma
        this.load();
    }
    load() {
        const flag = this.backends[this.attempt] === "webgl" ? "&webgl" : "";
        this.ready = false;
        this.checked.clear();
        this.activeId = -1;
        this.setState({ status: "starting", src: ocgUrl(`/wordcraft/index.html?host=parent&control&author=OpencriptG${flag}&t=${this.attempt}`) });
        // sin «ready» en 60 s (el motor gráfico se colgó al arrancar): se prueba el otro o se avisa
        clearTimeout(this.startTimer);
        const at = this.attempt;
        this.startTimer = window.setTimeout(() => { if (!this.ready && this.attempt === at)
            this.failed("sin respuesta del motor gráfico"); }, 60000);
    }
    // Si un motor gráfico falla al arrancar, se prueba el otro; si no queda ninguno, aviso con «Reintentar».
    failed(error) {
        if (!this.ready && this.attempt + 1 < this.backends.length) {
            this.attempt++;
            this.load();
            return;
        }
        if (!this.ready) {
            this.setState({ status: "failed", error });
            return;
        }
        this.toast("err", "WordCraft: " + (error || "no se pudo completar"));
    }
    post(msg, transfer) { var _a, _b; (_b = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow) === null || _b === void 0 ? void 0 : _b.postMessage(msg, location.origin, transfer || []); }
    focusDoc() {
        setTimeout(() => {
            var _a, _b, _c, _d, _e, _f, _g;
            try {
                (_a = this.frame) === null || _a === void 0 ? void 0 : _a.focus();
                (_c = (_b = this.frame) === null || _b === void 0 ? void 0 : _b.contentWindow) === null || _c === void 0 ? void 0 : _c.focus();
                (_g = (_f = (_e = (_d = this.frame) === null || _d === void 0 ? void 0 : _d.contentDocument) === null || _e === void 0 ? void 0 : _e.getElementById("wordcraft_canvas")) === null || _f === void 0 ? void 0 : _f.focus) === null || _g === void 0 ? void 0 : _g.call(_f);
            }
            catch { /* mismo origen: no falla */ }
        }, 30);
    }
    get wc() { var _a, _b; return (_b = (_a = this.frame) === null || _a === void 0 ? void 0 : _a.contentWindow) === null || _b === void 0 ? void 0 : _b.wordcraft; }
    openInApp(name, bytes) {
        if (!this.ready) {
            this.pending = { name, bytes };
            return;
        }
        this.post({ type: "wordcraft:open", version: "1", name, bytes }, [bytes]);
        this.focusDoc();
    }
    // Una hoja nueva de OpencriptG: carta, en blanco, con el logotipo en el encabezado.
    async newSheet(first = false) {
        var _a;
        try {
            const r = await fetch(ocgUrl(WC_HOJA), { cache: "force-cache" });
            if (!r.ok)
                throw new Error("HTTP " + r.status);
            this.sheets++;
            this.openInApp(this.sheets > 1 ? `Hoja OpencriptG ${this.sheets}.docx` : "Hoja OpencriptG.docx", await r.arrayBuffer());
        }
        catch (e) {
            if (!first)
                this.toast("err", "No se pudo abrir la hoja de OpencriptG: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
            else
                void ((_a = this.wc) === null || _a === void 0 ? void 0 : _a.execute("file.new", {}));
        }
    }
    // ── El logotipo, siempre ──
    startWatch() { clearInterval(this.watchTimer); this.watchTimer = window.setInterval(() => void this.watch(), 1500); void this.watch(); }
    async watch() {
        const wc = this.wc;
        if (!(wc === null || wc === void 0 ? void 0 : wc.execute) || this.stamping || this.state.sending)
            return;
        let list;
        try {
            list = await wc.execute("view.switchWindows", {});
        }
        catch {
            return;
        } // sin documento abierto (página de inicio)
        const docs = (list === null || list === void 0 ? void 0 : list.documents) || [];
        const act = docs.find(d => d.active);
        if (!act)
            return;
        if (act.title !== this.state.doc || docs.length !== this.state.docs)
            this.setState({ doc: act.title, docs: docs.length });
        this.tick++;
        // documento nuevo: enseguida; el activo: cada ~6 s, por si se borró el logotipo
        if (this.checked.has(act.id) && (act.id === this.activeId ? this.tick % 4 : 1) !== 0) {
            this.activeId = act.id;
            return;
        }
        this.activeId = act.id;
        const ok = await this.ensureLogo(!this.checked.has(act.id));
        if (ok)
            this.checked.add(act.id);
    }
    async logoData() {
        if (this.logoB64)
            return this.logoB64;
        const png = await fetch(ocgUrl(WC_LOGO), { cache: "force-cache" }).then(r => r.arrayBuffer());
        return (this.logoB64 = obB64Bytes(new Uint8Array(png)));
    }
    /** Pone el logotipo en cada encabezado del documento activo que no lo tenga (y crea el encabezado si no hay). */
    async ensureLogo(fresh) {
        var _a, _b, _c, _d, _e;
        const wc = this.wc;
        if (!(wc === null || wc === void 0 ? void 0 : wc.docInspect) || this.stamping)
            return false;
        this.stamping = true;
        try {
            if (fresh)
                await new Promise(r => setTimeout(r, 300)); // un documento recién abierto tarda un instante en estar listo
            const info = await wc.docInspect({ text: false });
            const secs = ((info === null || info === void 0 ? void 0 : info.sections) || []).map((x) => x.props);
            if (!secs.length)
                return false;
            let stamped = 0;
            // Sin encabezado: se crea el que muestra la página (con el cursor dentro) y se le pone el logotipo antes de cerrarlo (un
            // encabezado que se cierra vacío desaparece).
            const create = async (page) => {
                await wc.execute("insert.createHeader", { page });
                await wc.execute("insert.picture", { data: await this.logoData(), width: 202, alt: WC_MARK });
                await wc.execute("insert.closeHeader", {});
                stamped++;
            };
            if (((_a = secs[0].headers) === null || _a === void 0 ? void 0 : _a.default) == null && ((_b = secs[0].headers) === null || _b === void 0 ? void 0 : _b.first) == null)
                await create(0);
            else if (secs[0].titlePage && ((_c = secs[0].headers) === null || _c === void 0 ? void 0 : _c.default) == null && (info.pages || 1) > 1)
                await create(1);
            // Los encabezados que usan las secciones (normal, primera página y pares): se le pone el logotipo arriba al que no lo tenga.
            const ids = new Set();
            for (const sp of secs)
                for (const k of ["default", "first", "even"])
                    if (typeof ((_d = sp.headers) === null || _d === void 0 ? void 0 : _d[k]) === "number")
                        ids.add(sp.headers[k]);
            for (const part of ids) {
                let para;
                try {
                    para = (_e = (await wc.request("document.paragraph", { path: [0], story: { part } }))) === null || _e === void 0 ? void 0 : _e.paragraph;
                }
                catch {
                    continue;
                } // parte sin párrafos
                if (((para === null || para === void 0 ? void 0 : para.objects) || []).some((o) => o.type === "image" && o.alt === WC_MARK))
                    continue;
                const empty = !((para === null || para === void 0 ? void 0 : para.text) || "").replace(/\s/g, "") && !((para === null || para === void 0 ? void 0 : para.objects) || []).length;
                await wc.execute("caret.set", { pos: { story: { part }, path: [0], off: 0 } });
                await wc.execute("insert.picture", { data: await this.logoData(), width: 202, alt: WC_MARK });
                if (!empty)
                    await wc.execute("text.newParagraph", {}); // lo que ya tenía el encabezado queda debajo del logotipo
                await wc.execute("insert.closeHeader", {});
                stamped++;
            }
            if (stamped)
                this.toast("ok", stamped > 1 ? `Logotipo de OpencriptG añadido a ${stamped} encabezados` : "Logotipo de OpencriptG añadido al encabezado");
            return true;
        }
        catch {
            return false;
        }
        finally {
            this.stamping = false;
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
    // «Enviar» (cabecera): el documento tal como está ahora —con el logotipo comprobado justo antes—, convertido a PDF por WordCraft.
    async outboxCurrent() {
        var _a, _b;
        const wc = this.wc;
        if (!this.ready || !(wc === null || wc === void 0 ? void 0 : wc.execute))
            throw new Error("WordCraft todavía está cargando");
        let list = null;
        try {
            list = await wc.execute("view.switchWindows", {});
        }
        catch {
            list = null;
        }
        if (!((_a = list === null || list === void 0 ? void 0 : list.documents) === null || _a === void 0 ? void 0 : _a.some((d) => d.active)))
            throw new Error("No hay ningún documento abierto en WordCraft");
        for (let i = 0; i < 20 && this.stamping; i++)
            await new Promise(r => setTimeout(r, 150));
        if (!(await this.ensureLogo(false)))
            throw new Error("No se pudo comprobar el logotipo de OpencriptG en el documento");
        this.setState({ sending: true });
        const got = new Promise(resolve => {
            this.capture = resolve;
            setTimeout(() => { if (this.capture === resolve) {
                this.capture = null;
                resolve(null);
            } }, 60000);
        });
        try {
            const title = String(((_b = list.documents.find((d) => d.active)) === null || _b === void 0 ? void 0 : _b.title) || "Documento").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Documento";
            try {
                await wc.execute("file.exportPdf", { path: title + ".pdf" });
            } // en la web, path solo da nombre al PDF
            catch (e) {
                this.capture = null;
                throw new Error("WordCraft no pudo crear el PDF: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
            }
            const doc = await got;
            if (!doc)
                throw new Error("WordCraft no entregó el PDF del documento");
            return { kind: "file", name: title + ".pdf", data: obB64Bytes(new Uint8Array(doc.bytes)), title };
        }
        finally {
            this.setState({ sending: false });
        }
    }
    // ── Insertar cuenta (solo en el panel): las cuentas activas de la plataforma; la elegida se escribe donde está el cursor ──
    // Activas = no eliminadas ni bloqueadas (GET /api/admin/accounts, la misma lista que usa «Enviar», con la sesión del administrador).
    async loadAccounts() {
        this.setState({ accOpen: !this.state.accOpen, accQ: "", libOpen: false });
        if (this.state.accs && !this.state.accErr)
            return;
        this.setState({ accs: null, accErr: "" });
        try {
            const r = await fetch("/api/admin/accounts", { credentials: "same-origin", cache: "no-store" });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok)
                throw new Error(d.error || `No se pudieron leer las cuentas (HTTP ${r.status}).`);
            this.setState({ accs: (d.accounts || []).filter((a) => !a.banned && a.email) });
        }
        catch (e) {
            this.setState({ accs: [], accErr: (e === null || e === void 0 ? void 0 : e.message) || "No se pudieron leer las cuentas" });
        }
    }
    accText(a) {
        if (this.state.accFmt === "email")
            return { text: String(a.email), paragraphs: false };
        const ts = (n) => { const v = Number(n) || 0; return v ? new Date(v > 1e12 ? v : v * 1000).toLocaleDateString("es", { day: "2-digit", month: "long", year: "numeric" }) : "—"; };
        return { paragraphs: true, text: [`Cuenta: ${a.email}`, `ID: ${a.id}`, `Plan: ${a.pro ? "Pro" : "Gratis"}`, `Acceso: ${WC_VIA[a.provider] || a.provider}`, `Alta: ${ts(a.createdAt)}`].join("\n") };
    }
    // Se escribe en el documento activo, en el punto del cursor (o en lugar de lo seleccionado), como si se tecleara.
    async insertAccount(a) {
        var _a, _b, _c;
        const wc = this.wc;
        if (!(wc === null || wc === void 0 ? void 0 : wc.execute))
            return;
        this.setState({ inserting: a.id });
        try {
            for (let i = 0; i < 20 && this.stamping; i++)
                await new Promise(r => setTimeout(r, 150));
            let list = null;
            try {
                list = await wc.execute("view.switchWindows", {});
            }
            catch {
                list = null;
            }
            if (!((_a = list === null || list === void 0 ? void 0 : list.documents) === null || _a === void 0 ? void 0 : _a.some((d) => d.active)))
                throw new Error("Abre o crea un documento primero");
            const t = this.accText(a);
            if (t.paragraphs) {
                // la ficha va en párrafos propios: si el cursor está en medio de un texto, empieza en una línea nueva
                const sel = (_b = (await wc.docInspect({ text: false }).catch(() => null))) === null || _b === void 0 ? void 0 : _b.selection;
                if (sel && (((_c = sel.focus) === null || _c === void 0 ? void 0 : _c.off) || 0) > 0)
                    await wc.execute("text.newParagraph", {});
                await wc.execute("text.insert", { text: t.text, paragraphs: true });
            }
            else
                await wc.execute("text.insert", { text: t.text });
            this.setState({ accOpen: false, inserting: "" });
            this.toast("ok", `Insertado en el documento: ${a.email}`);
            this.focusDoc();
        }
        catch (e) {
            this.setState({ inserting: "" });
            this.toast("err", "No se pudo insertar: " + ((e === null || e === void 0 ? void 0 : e.message) || e));
        }
    }
    renderAccounts() {
        const s = this.state;
        const q = s.accQ.trim().toLowerCase();
        const all = s.accs || [];
        const list = all.filter((a) => (!s.accPro || a.pro) && (!q || String(a.email).toLowerCase().includes(q) || String(a.id).startsWith(q)));
        const esc = (e) => { if (e.key === "Escape") {
            e.nativeEvent.ocgHandled = true;
            e.preventDefault();
            this.setState({ accOpen: false });
            this.focusDoc();
        } };
        return h("div", { className: "pc-lib wc-acc", role: "dialog", "aria-label": "Insertar cuenta activa", onKeyDown: esc }, h("div", { className: "wc-acc-head" }, h("strong", null, "Cuentas activas"), s.accs ? h("span", null, `${all.length}`) : null, h("small", null, "Se escribe donde está el cursor")), h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: true, value: s.accQ, placeholder: "Buscar por correo o ID", "aria-label": "Buscar cuenta",
            onChange: (e) => this.setState({ accQ: e.target.value }), onKeyDown: (e) => { if (e.key === "Enter" && list[0] && !s.inserting) {
                e.preventDefault();
                void this.insertAccount(list[0]);
            } } })), h("div", { className: "wc-acc-opts" }, h("div", { className: "wc-seg", role: "radiogroup", "aria-label": "Qué se escribe" }, [["email", "Correo"], ["ficha", "Ficha completa"]].map(([k, l]) => h("button", { key: k, type: "button", role: "radio", "aria-checked": s.accFmt === k, className: s.accFmt === k ? "on" : "", onClick: () => this.setState({ accFmt: k }) }, l))), h("button", { type: "button", className: "ob-chip" + (s.accPro ? " on" : ""), "aria-pressed": s.accPro, onClick: () => this.setState({ accPro: !s.accPro }) }, "Solo Pro")), s.accFmt === "ficha" ? h("div", { className: "wc-acc-preview", "aria-hidden": "true" }, "Cuenta · ID · Plan · Acceso · Alta, una por línea") : null, h("div", { className: "pc-lib-list", role: "listbox", "aria-label": "Cuentas" }, s.accs === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Cargando cuentas…")
            : s.accErr ? h("div", { className: "vs-noresult" }, ic("info"), h("strong", null, "No se pudieron leer las cuentas"), h("span", null, s.accErr), h("button", { className: "vs-btn", onClick: () => { this.setState({ accOpen: false, accs: null }); void this.loadAccounts(); } }, ic("refresh", "small-icon"), "Reintentar"))
                : !list.length ? h("div", { className: "vs-noresult" }, ic("user"), h("strong", null, all.length ? "Sin resultados" : "No hay cuentas activas"))
                    : list.slice(0, 150).map((a) => h("button", { key: a.id, role: "option", className: "ob-row", disabled: !!s.inserting, title: `Insertar ${a.email}`, onClick: () => void this.insertAccount(a) }, h("span", { className: "ob-av", "aria-hidden": "true" }, String(a.email).slice(0, 1).toUpperCase()), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, a.email), h("small", { className: "truncate" }, `${WC_VIA[a.provider] || a.provider} · ${a.lastSignIn ? "entró " + relTime(new Date((a.lastSignIn > 1e12 ? a.lastSignIn : a.lastSignIn * 1000)).toISOString()) : "sin entrar aún"}`)), a.pro ? h("span", { className: "wc-pro" }, "Pro") : null, s.inserting === a.id ? h("span", { className: "vs-spin" }) : ic("plus", "small-icon wc-acc-add")))));
    }
    async loadLib() {
        this.setState({ libOpen: !this.state.libOpen, libQ: "", accOpen: false });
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
    // Un documento del laboratorio, leído por trozos (/api/outbox read), se abre en WordCraft (en su propia ventana de la app;
    // el vigilante le pone el logotipo si no lo tiene).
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
    renderStage() {
        const s = this.state;
        let cover = null;
        if (s.status === "download" || s.status === "starting") {
            const pct = s.status === "starting" ? 100 : s.pct;
            cover = h("div", { className: "wc-cover", role: "status", "aria-live": "polite" }, h("img", { className: "wc-cover-mark", src: ocgUrl(WC_LOGO), alt: "OpencriptG" }), h("strong", null, s.status === "starting" ? "Abriendo WordCraft…" : wcLoaded ? "Descargando WordCraft…" : "Preparando WordCraft…"), h("span", { className: "wc-bar", role: "progressbar", "aria-label": "Descarga de WordCraft", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct }, h("i", { style: { width: Math.max(3, pct) + "%" } })), h("small", null, s.status === "starting" ? "Arrancando el motor de documentos" : `${pct} % de unos 22 MB · solo la primera vez: después abre al momento`));
        }
        else if (s.status === "nogpu" || s.status === "failed") {
            cover = h("div", { className: "wc-cover wc-cover-err", role: "alert" }, h("span", { className: "wc-cover-ic" }, ic("info")), h("strong", null, s.status === "nogpu" ? "Este navegador tiene apagados los gráficos acelerados" : "WordCraft no pudo arrancar en este navegador"), h("p", null, "WordCraft dibuja las páginas con la tarjeta gráfica (WebGL2 o WebGPU). Para activarla:"), h("ol", null, h("li", null, h("b", null, "Chrome o Edge: "), "Configuración › Sistema › activa «Usar aceleración de gráficos cuando esté disponible» y reinicia el navegador."), h("li", null, h("b", null, "Firefox: "), "Ajustes › General › Rendimiento › activa la aceleración por hardware."), h("li", null, "Actualiza el navegador y el controlador de la tarjeta gráfica si sigue sin abrir.")), s.error ? h("small", { className: "wc-cover-code" }, s.error) : null, h("button", { className: "vs-btn vs-primary", onClick: () => void this.boot() }, ic("refresh", "small-icon"), "Reintentar"));
        }
        return h("div", { className: "pc-stage wc-stage" }, cover, s.sending ? h("div", { className: "wc-sending", role: "status" }, h("span", { className: "vs-spin" }), "Creando el PDF del documento…") : null, s.src ? h("iframe", { key: s.src, className: "pc-frame", title: "WordCraft", src: s.src, ref: (el) => { this.frame = el; }, allow: "clipboard-read; clipboard-write" }) : null);
    }
    render() {
        const s = this.state;
        const q = s.libQ.trim().toLowerCase();
        const on = s.status === "ready";
        const lib = (s.lib || []).filter((f) => !q || f.name.toLowerCase().includes(q) || (f.tool || "").toLowerCase().includes(q));
        const bar = h("div", { className: "pc-bar" }, h("button", { className: "vs-btn vs-primary", disabled: !on, onClick: () => void this.newSheet() }, ic("plus", "small-icon"), "Nueva hoja"), h("div", { className: "pc-lib-wrap" }, h("button", { className: "vs-btn", "aria-expanded": s.libOpen, disabled: !on, onClick: () => void this.loadLib() }, ic("folder", "small-icon"), "Abrir del laboratorio"), s.libOpen ? h("div", { className: "pc-lib", role: "dialog", "aria-label": "Documentos del laboratorio", onKeyDown: (e) => { if (e.key === "Escape") {
                e.nativeEvent.ocgHandled = true;
                e.preventDefault();
                this.setState({ libOpen: false });
            } } }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { autoFocus: true, value: s.libQ, placeholder: "Buscar documento por nombre o herramienta", "aria-label": "Buscar documento", onChange: (e) => this.setState({ libQ: e.target.value }) })), h("div", { className: "pc-lib-list", role: "listbox" }, s.lib === null ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Buscando documentos…")
            : !lib.length ? h("div", { className: "vs-noresult" }, ic("file"), h("strong", null, s.lib.length ? "Sin resultados" : "Aún no hay documentos en el laboratorio"), h("span", null, "Lo que guardes con Archivo › Guardar en WordCraft aparece aquí (.docx, .odt, .rtf, .md o .txt)."))
                : lib.slice(0, 100).map((f) => h("button", { key: f.path, role: "option", className: "ob-row", disabled: !!s.opening, onClick: () => void this.openFromLab(f) }, h("span", { className: "ob-ico" }, (f.name.split(".").pop() || "DOC").toUpperCase().slice(0, 4)), h("span", { className: "ob-t" }, h("strong", { className: "truncate" }, f.name), h("small", { className: "truncate" }, `${f.tool || "Laboratorio"} · ${obSize(f.size)}`)), s.opening === f.path ? h("span", { className: "vs-spin" }) : null)))) : null), OCG_WEB ? h("div", { className: "pc-lib-wrap" }, h("button", { className: "vs-btn", "aria-expanded": s.accOpen, disabled: !on, title: "Escribe en el documento, donde está el cursor, una cuenta activa de la plataforma", onClick: () => void this.loadAccounts() }, ic("user", "small-icon"), "Insertar cuenta"), s.accOpen ? this.renderAccounts() : null) : null, s.doc ? h("span", { className: "wc-doc", title: `${s.doc}${s.docs > 1 ? ` · ${s.docs} documentos abiertos (Vista › Cambiar ventanas)` : ""}` }, h("img", { src: ocgUrl(WC_LOGO), alt: "", "aria-hidden": "true" }), h("span", { className: "truncate" }, s.doc), s.docs > 1 ? h("small", null, `+${s.docs - 1}`) : null) : null, h("span", { className: "pc-hint wc-hint", title: "El logotipo de OpencriptG va en el encabezado de todo documento, también en los de Archivo › Nuevo. Enviar lo manda en PDF al buzón de la cuenta." }, ic("check", "small-icon"), h("span", { className: "truncate" }, "Logotipo de OpencriptG en todo documento · ", h("b", null, "Enviar"), " lo manda en PDF")), s.last ? h("button", { className: "vs-btn", onClick: () => void this.download(), title: s.last.path }, ic("download", "small-icon"), OCG_WEB ? "Descargar " + s.last.name : "Mostrar " + s.last.name) : null);
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "WordCraft 0.18 · Rust → WebAssembly"), h("span", { className: "eoc-engine on" }, "Word (.docx), ODT, RTF, Markdown"), h("span", { className: "eoc-engine on" }, "Exporta a PDF"), s.status === "ready" ? h("span", { className: "eoc-engine on" }, this.backends[this.attempt] === "webgl" ? "Gráficos WebGL2" : "Gráficos WebGPU") : null);
        return this.shell({ cls: "pc-dialog wc-dialog", icon: "pen", tag: "DOC", title: "WordCraft", id: "wc-title", desc: "Escribe y edita documentos como en Word, con el logotipo de OpencriptG en cada hoja. La app original dentro de OpencriptG.", engines, body: h("div", { className: "pc-wrap" }, bar, this.renderStage()) });
    }
}
