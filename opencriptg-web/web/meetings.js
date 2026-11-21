"use strict";
// Reuniones: notas de reunión locales y cifradas (idea de Yogurt, MIT). Graba o sube audio, lo transcribe
// con el motor de voz local (Izwi) a través del servidor, y genera notas en Markdown con resumen, tareas y
// acuerdos. Permite preguntar a todas tus reuniones. Nada sale del equipo.
// Patrones de referencia: grabador con onda y temporizador, lista/detalle y chat de consulta
// (Watermelon UI / Beautiful UI), adaptados a los tokens .vs-* / .dm-* del proyecto.
const MEET_ACCEPT = ".mp3,.wav,.m4a,.aac,.ogg,.oga,.webm,.flac,.mp4";
const MEET_REC_MIME = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
function secs(n) { n = Math.max(0, Math.round(n)); const m = Math.floor(n / 60), s = n % 60; return m + ":" + (s < 10 ? "0" : "") + s; }
class MeetingsStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.fileIn = null;
        this.rec = null;
        this.chunks = [];
        this.stream = null;
        this.recTimer = 0;
        this.state = { ...this.state, tab: "new", izwi: null, list: null, cur: null, q: "", drag: false, recording: false, elapsed: 0, processing: "", paste: "", title: "", ask: null, asking: false, askedQ: "", confirmDel: 0, editing: false, draft: "", renaming: false, names: {} };
    }
    componentDidMount() { super.componentDidMount(); void this.checkIzwi(); void this.loadList(); }
    componentWillUnmount() { super.componentWillUnmount(); this.stopTracks(); clearInterval(this.recTimer); }
    async checkIzwi() { try {
        const r = await api("/api/meetings", "POST", { action: "status" });
        this.setState({ izwi: r });
    }
    catch {
        this.setState({ izwi: { available: false } });
    } }
    async loadList() { try {
        const r = await api("/api/meetings", "POST", { action: "list", q: this.state.q });
        this.setState({ list: r.meetings });
    }
    catch (e) {
        this.setState({ list: [], listErr: e === null || e === void 0 ? void 0 : e.message });
    } }
    stopTracks() { var _a; (_a = this.stream) === null || _a === void 0 ? void 0 : _a.getTracks().forEach(t => t.stop()); this.stream = null; }
    // ── grabación ──
    async startRec() {
        if (this.state.recording)
            return;
        try {
            this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        }
        catch {
            this.toast("err", "No se pudo acceder al micrófono. Da permiso al programa.");
            return;
        }
        const mime = MEET_REC_MIME.find(m => { var _a, _b; return (_b = (_a = window.MediaRecorder) === null || _a === void 0 ? void 0 : _a.isTypeSupported) === null || _b === void 0 ? void 0 : _b.call(_a, m); }) || "";
        this.chunks = [];
        this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
        this.rec.ondataavailable = (e) => { var _a; if ((_a = e.data) === null || _a === void 0 ? void 0 : _a.size)
            this.chunks.push(e.data); };
        this.rec.onstop = () => void this.finishRec();
        this.rec.start(1000);
        this.setState({ recording: true, elapsed: 0 });
        clearInterval(this.recTimer);
        this.recTimer = window.setInterval(() => this.setState((s) => ({ elapsed: s.elapsed + 1 })), 1000);
    }
    stopRec() { if (this.rec && this.state.recording) {
        this.rec.stop();
        clearInterval(this.recTimer);
        this.setState({ recording: false });
    } }
    cancelRec() { this.chunks = []; if (this.rec && this.state.recording)
        try {
            this.rec.stop();
        }
        catch { } ; clearInterval(this.recTimer); this.stopTracks(); this.setState({ recording: false, elapsed: 0 }); }
    async finishRec() {
        var _a;
        this.stopTracks();
        const blob = new Blob(this.chunks, { type: ((_a = this.rec) === null || _a === void 0 ? void 0 : _a.mimeType) || "audio/webm" });
        this.chunks = [];
        if (blob.size < 1200) {
            this.setState({ elapsed: 0 });
            this.toast("err", "La grabación es demasiado corta");
            return;
        }
        await this.transcribe(blob, blob.type);
    }
    readB64(b) { return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => bad(new Error("No se pudo leer el audio")); r.readAsDataURL(b); }); }
    async transcribe(blob, mime) {
        if (blob.size > 200 * 1048576) {
            this.toast("err", "El audio supera 200 MB");
            return;
        }
        this.setState({ processing: "Transcribiendo con el motor de voz local…", elapsed: 0 });
        try {
            const audio = await this.readB64(blob);
            const r = await api("/api/meetings", "POST", { action: "transcribe", audio, mime, title: this.state.title.trim(), language: "auto", saveAudio: this.state.saveAudio !== false });
            this.afterCreate(r, "Reunión transcrita y guardada");
        }
        catch (e) {
            this.setState({ processing: "" });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo transcribir");
        }
    }
    async uploadFile(f) {
        if (!/\.(mp3|wav|m4a|aac|ogg|oga|webm|flac|mp4)$/i.test(f.name)) {
            this.toast("err", "Formato de audio no admitido");
            return;
        }
        await this.transcribe(f, f.type || "audio/mpeg");
    }
    async importText() {
        const text = this.state.paste.trim();
        if (!text) {
            this.toast("err", "Pega la transcripción");
            return;
        }
        this.setState({ processing: "Generando notas…" });
        try {
            const r = await api("/api/meetings", "POST", { action: "importText", text, title: this.state.title.trim() });
            this.afterCreate(r, "Notas generadas");
            this.setState({ paste: "" });
        }
        catch (e) {
            this.setState({ processing: "" });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo procesar");
        }
    }
    afterCreate(r, msg) {
        this.setState((s) => ({ processing: "", title: "", tab: "library", cur: { meeting: r.meeting, markdown: r.markdown, notes: r.notes }, list: [r.meeting, ...(s.list || [])], editing: false, renaming: false }));
        this.toast("ok", msg);
    }
    async open(id) {
        this.setState({ tab: "library", editing: false, renaming: false, confirmDel: 0 });
        try {
            const r = await api("/api/meetings", "POST", { action: "get", id });
            this.setState({ cur: { meeting: r.meeting, markdown: r.meeting.markdown, notes: r.meeting.notes || null, transcript: r.meeting.transcript || null, hasAudio: r.meeting.hasAudio } });
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir");
        }
    }
    async remove(id) {
        if (this.state.confirmDel !== id) {
            this.setState({ confirmDel: id });
            return;
        }
        try {
            await api("/api/meetings", "POST", { action: "delete", id });
            this.setState((s) => { var _a; return ({ list: (s.list || []).filter((x) => x.id !== id), cur: ((_a = s.cur) === null || _a === void 0 ? void 0 : _a.meeting.id) === id ? null : s.cur, confirmDel: 0 }); });
            this.toast("ok", "Reunión borrada");
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo borrar");
        }
    }
    async exportMeeting(id, format, mode) {
        try {
            const r = await api("/api/meetings", "POST", { action: "export", id, format, mode });
            if (mode === "folder") {
                try {
                    await revealSavedFile(r.saved.path, "");
                    this.toast("ok", "Guardado en " + r.saved.path);
                }
                catch {
                    this.toast("ok", "Guardado en " + r.saved.path);
                }
                return;
            }
            if (!r.cancelled)
                this.toast("ok", "Guardado en " + r.saved);
        }
        catch (e) {
            if (mode === "saveas") {
                await this.exportMeeting(id, format, "downloads");
                return;
            }
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo exportar");
        }
    }
    async saveEdit() {
        const cur = this.state.cur;
        if (!cur)
            return;
        try {
            const r = await api("/api/meetings", "POST", { action: "saveNotes", id: cur.meeting.id, markdown: this.state.draft });
            this.setState((s) => ({ editing: false, cur: { ...s.cur, markdown: s.draft, meeting: r.meeting }, list: (s.list || []).map((x) => x.id === r.meeting.id ? r.meeting : x) }));
            this.toast("ok", "Notas guardadas");
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo guardar");
        }
    }
    async applyNames() {
        const cur = this.state.cur;
        if (!cur)
            return;
        try {
            const r = await api("/api/meetings", "POST", { action: "renameSpeakers", id: cur.meeting.id, names: this.state.names });
            this.setState((s) => ({ renaming: false, names: {}, cur: { ...s.cur, meeting: r.meeting, markdown: r.markdown, notes: r.notes }, list: (s.list || []).map((x) => x.id === r.meeting.id ? r.meeting : x) }));
            this.toast("ok", "Hablantes renombrados");
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo renombrar");
        }
    }
    async doAsk() {
        var _a;
        const q = (_a = this.state.q2) === null || _a === void 0 ? void 0 : _a.trim();
        if (!q)
            return;
        this.setState({ asking: true, askedQ: q });
        try {
            const r = await api("/api/meetings", "POST", { action: "ask", q });
            this.setState({ asking: false, ask: r });
        }
        catch (e) {
            this.setState({ asking: false });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo consultar");
        }
    }
    izwiPill() {
        var _a;
        const z = this.state.izwi;
        if (!z)
            return h("span", { className: "mt-izwi" }, h("span", { className: "vs-spin" }), "Comprobando voz…");
        if (z.available)
            return h("span", { className: "mt-izwi on", title: z.url }, h("i", null), "Motor de voz conectado" + (((_a = z.models) === null || _a === void 0 ? void 0 : _a.length) ? " · " + z.models.length + " modelos" : ""));
        return h("span", { className: "mt-izwi off", title: z.url }, h("i", null), "Sin motor de voz — abre Izwi para grabar y transcribir");
    }
    renderNew() {
        var _a;
        const s = this.state;
        const izwi = (_a = s.izwi) === null || _a === void 0 ? void 0 : _a.available;
        if (s.processing)
            return h("div", { className: "mt-proc" }, h("span", { className: "vs-spin big" }), h("strong", null, s.processing), h("small", null, "El audio se procesa en tu equipo; no sale de aquí."));
        if (s.recording)
            return h("div", { className: "mt-rec" }, h("div", { className: "mt-rec-dot" }), h("div", { className: "mt-rec-time" }, secs(s.elapsed)), h("div", { className: "mt-wave" }, Array.from({ length: 28 }, (_, i) => h("i", { key: i, style: { animationDelay: (i * 0.06) + "s" } }))), h("div", { className: "mt-rec-btns" }, h("button", { className: "vs-primary", onClick: () => this.stopRec() }, ic("check", "small-icon"), "Parar y transcribir"), h("button", { className: "vs-btn", onClick: () => this.cancelRec() }, "Cancelar")));
        return h("div", { className: "mt-new" }, h("input", { className: "mt-title", value: s.title, maxLength: 120, placeholder: "Título de la reunión (opcional)", "aria-label": "Título", onChange: (e) => this.setState({ title: e.target.value }) }), h("div", { className: "mt-actions" }, h("button", { className: "mt-big" + (izwi ? "" : " dis"), disabled: !izwi, onClick: () => void this.startRec() }, h("span", { className: "mt-big-ic" }, ic("more", "small-icon")), h("strong", null, "Grabar reunión"), h("small", null, izwi ? "Micrófono · se transcribe al parar" : "Necesita el motor de voz")), h("button", { className: "mt-big" + (izwi ? "" : " dis"), disabled: !izwi, onClick: () => { var _a; return (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click(); } }, h("span", { className: "mt-big-ic" }, ic("folder", "small-icon")), h("strong", null, "Subir audio"), h("small", null, "MP3 · WAV · M4A · OGG · WEBM"))), h("input", { type: "file", accept: MEET_ACCEPT, hidden: true, ref: (el) => { this.fileIn = el; }, onChange: (e) => { var _a; const f = (_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0]; if (f)
                void this.uploadFile(f); e.target.value = ""; } }), h("label", { className: "mt-chk" }, h("input", { type: "checkbox", checked: s.saveAudio !== false, onChange: (e) => this.setState({ saveAudio: e.target.checked }) }), "Guardar también el audio (cifrado)"), h("div", { className: "mt-or" }, h("span", null, "o pega una transcripción")), h("textarea", { className: "mt-paste", value: s.paste, rows: 5, placeholder: "Pega aquí el texto de la reunión. Si lleva marcas de hablante (Ana: …) también se reconocen.", onChange: (e) => this.setState({ paste: e.target.value }) }), h("button", { className: "vs-btn", disabled: !s.paste.trim(), onClick: () => void this.importText() }, ic("file", "small-icon"), "Generar notas del texto"), izwi ? null : h("p", { className: "mt-note" }, ic("info", "small-icon"), "Para grabar o subir audio, abre Izwi (u otro servidor de voz) en tu equipo. Pegar una transcripción funciona sin él."));
    }
    renderNotes(cur) {
        var _a, _b;
        const n = cur.notes;
        if (this.state.editing)
            return h("div", { className: "mt-edit" }, h("textarea", { className: "mt-edit-ta", value: this.state.draft, onChange: (e) => this.setState({ draft: e.target.value }) }), h("div", { className: "mt-edit-btns" }, h("button", { className: "vs-primary", onClick: () => void this.saveEdit() }, "Guardar"), h("button", { className: "vs-btn", onClick: () => this.setState({ editing: false }) }, "Cancelar")));
        const tasks = ((_a = n === null || n === void 0 ? void 0 : n.actions) === null || _a === void 0 ? void 0 : _a.length) ? h("div", { className: "mt-card" }, h("h4", null, ic("check", "small-icon"), "Tareas (" + n.actions.length + ")"), h("ul", { className: "mt-tasks" }, n.actions.map((a, i) => h("li", { key: i }, h("span", { className: "mt-chkbox" }), a.owner ? h("strong", null, a.owner + ": ") : null, a.text)))) : null;
        const dec = ((_b = n === null || n === void 0 ? void 0 : n.decisions) === null || _b === void 0 ? void 0 : _b.length) ? h("div", { className: "mt-card" }, h("h4", null, ic("shield", "small-icon"), "Acuerdos"), h("ul", null, n.decisions.map((d, i) => h("li", { key: i }, d)))) : null;
        return h("div", { className: "mt-notes" }, h("div", { className: "dm-md mt-md" }, mdRender(cur.markdown || "")), (tasks || dec) ? h("div", { className: "mt-cards" }, tasks, dec) : null);
    }
    renderDetail() {
        var _a;
        const s = this.state;
        const cur = s.cur;
        if (!cur)
            return h("div", { className: "sh-empty" }, h("span", { className: "sh-empty-ic" }, ic("more")), h("h3", null, "Tus reuniones"), h("p", null, "Graba o sube el audio de una reunión y aquí tendrás sus notas: resumen, tareas y acuerdos, con la transcripción completa. Todo cifrado en tu equipo."));
        const m = cur.meeting;
        const speakers = (((_a = cur.transcript) === null || _a === void 0 ? void 0 : _a.segments) ? Array.from(new Set(cur.transcript.segments.map((x) => x.speaker).filter(Boolean))) : m.speakers) || [];
        return h("div", { className: "mt-detail" }, h("div", { className: "mt-dhead" }, h("div", { style: { minWidth: 0 } }, h("h3", { className: "truncate" }, m.title), h("div", { className: "mt-meta" }, h("span", null, relTime(m.ts)), m.duration ? h("span", null, secs(m.duration)) : null, h("span", null, (m.words || 0).toLocaleString("es") + " palabras"), m.audioBytes ? h("span", null, "audio guardado") : null)), h("div", { className: "mt-dbtns" }, h("button", { className: "vs-btn", title: "Editar notas", onClick: () => this.setState({ editing: true, draft: cur.markdown }) }, ic("settings", "small-icon"), "Editar"), speakers.length ? h("button", { className: "vs-btn", onClick: () => this.setState({ renaming: !s.renaming, names: {} }) }, ic("user", "small-icon"), "Hablantes") : null, h("button", { className: "vs-btn", onClick: () => void this.exportMeeting(m.id, "md", "saveas") }, ic("save", "small-icon"), ".md"), h("button", { className: "vs-btn", onClick: () => void this.exportMeeting(m.id, "md", "folder") }, ic("folder", "small-icon"), "Carpeta"), h("button", { className: "vs-btn icon-only" + (s.confirmDel === m.id ? " danger" : ""), onClick: () => void this.remove(m.id), onBlur: () => this.setState({ confirmDel: 0 }), title: "Borrar", "aria-label": "Borrar" }, s.confirmDel === m.id ? "¿Borrar?" : ic("x", "small-icon")))), s.renaming ? h("div", { className: "mt-names" }, speakers.map((sp) => h("label", { key: sp, className: "mt-name" }, h("span", null, sp), h("input", { placeholder: "Nombre real", onChange: (e) => this.setState((st) => ({ names: { ...st.names, [sp]: e.target.value } })) }))), h("button", { className: "vs-primary", onClick: () => void this.applyNames() }, "Aplicar")) : null, this.renderNotes(cur));
    }
    renderLibrary() {
        const s = this.state;
        const q = s.q.trim().toLowerCase();
        const list = (s.list || []).filter((x) => !q || x.title.toLowerCase().includes(q) || (x.speakers || []).join(" ").toLowerCase().includes(q));
        return h("aside", { className: "mt-side" }, h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar reuniones…", onChange: (e) => this.setState({ q: e.target.value }) })), !s.list ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" })) : !list.length ? h("div", { className: "vs-noresult" }, ic("more"), h("strong", null, s.list.length ? "Sin resultados" : "Aún no hay reuniones"), h("span", null, s.list.length ? "Prueba con otro nombre." : "Graba o sube una en la pestaña «Nueva».")) :
            h("div", { className: "mt-list" }, list.map((x) => {
                var _a, _b;
                return h("button", { key: x.id, className: "mt-item" + (((_a = s.cur) === null || _a === void 0 ? void 0 : _a.meeting.id) === x.id ? " on" : ""), onClick: () => void this.open(x.id) }, h("span", { className: "dm-q-t" }, h("strong", { className: "truncate" }, x.title), h("small", { className: "truncate" }, `${relTime(x.ts)}${x.actions ? " · " + x.actions + " tareas" : ""}${((_b = x.speakers) === null || _b === void 0 ? void 0 : _b.length) ? " · " + x.speakers.length + " hablantes" : ""}`)));
            })));
    }
    renderAsk() {
        var _a;
        const s = this.state;
        const a = s.ask;
        return h("div", { className: "mt-ask" }, h("div", { className: "mt-ask-bar" }, h("input", { className: "mt-ask-in", value: s.q2 || "", placeholder: "Pregunta a todas tus reuniones: ¿qué se decidió sobre…?", onKeyDown: (e) => { if (e.key === "Enter")
                void this.doAsk(); }, onChange: (e) => this.setState({ q2: e.target.value }) }), h("button", { className: "vs-primary", disabled: s.asking || !(s.q2 || "").trim(), onClick: () => void this.doAsk() }, s.asking ? h("span", { className: "vs-spin" }) : ic("search", "small-icon"), "Preguntar")), s.asking ? h("div", { className: "mt-proc" }, h("span", { className: "vs-spin big" }), h("strong", null, "Buscando en tus reuniones…")) :
            !a ? h("p", { className: "mt-note" }, ic("info", "small-icon"), "Busca en todas tus reuniones a la vez. Si tienes un modelo local, redacta la respuesta; si no, te muestra los fragmentos que coinciden. La pregunta no se guarda.") :
                h("div", { className: "mt-ans" }, a.mode === "model" && a.answer ? h("div", { className: "mt-answer" }, h("div", { className: "dm-md" }, mdRender(a.answer)), h("span", { className: "mt-badge" }, "Redactado por el modelo local")) :
                    a.mode === "extractive" ? h("p", { className: "mt-hint" }, ic("info", "small-icon"), "Sin modelo local: estos son los fragmentos que mejor responden. Abre Izwi con un modelo de chat para una respuesta redactada.") :
                        !((_a = a.sources) === null || _a === void 0 ? void 0 : _a.length) ? h("p", { className: "mt-hint" }, "No encontré nada relacionado en tus reuniones.") : null, (a.sources || []).map((src) => h("button", { key: src.id, className: "mt-src", onClick: () => { this.setState({ tab: "library" }); void this.open(src.id); } }, h("strong", null, src.title), h("small", null, relTime(src.ts)), h("p", null, "…" + src.snippet + "…")))));
    }
    render() {
        const s = this.state;
        const left = h("div", { className: "mt-left" }, segmented([["new", "Nueva"], ["library", `Biblioteca${s.list ? " · " + s.list.length : ""}`], ["ask", "Preguntar"]], s.tab, (v) => { this.setState({ tab: v }); if (v === "library")
            void this.loadList(); }), s.tab === "new" ? this.renderNew() : s.tab === "ask" ? h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Pregunta a la derecha; las fuentes te llevan a cada reunión.") : this.renderLibrary());
        const right = h("div", { className: "mt-right" }, s.tab === "ask" ? this.renderAsk() : this.renderDetail());
        const engines = h("div", { className: "eoc-engines" }, this.izwiPill(), h("span", { className: "eoc-engine on" }, "Resumen · tareas · acuerdos"), h("span", { className: "eoc-engine on" }, "Preguntar a tus reuniones"), h("span", { className: "eoc-engine on" }, "SQLite cifrada · sin conexión"));
        return this.shell({ cls: "eoc-dialog mt-dialog", icon: "more", tag: "REC", title: "Reuniones", id: "mt-title", desc: "Graba o sube el audio de una reunión y obtén notas con resumen, tareas y acuerdos. Se transcribe y se guarda cifrado en tu equipo.", engines, body: h("div", { className: "mt-wrap" }, left, right) });
    }
}
