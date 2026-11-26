"use strict";
// ── MRN: mini redes neuronales creadas en OpencriptG, cifradas con el code elegido y asignadas a una cuenta (solo en el panel) ──
// Plataforma (hashcod-mrn-lib.php):  POST /api/admin/mrn  build · store · envelope · delete · assign · rag-add · rag-delete · rag-propose
// OpencriptG (cmd/desktop/mrn.go):   POST /api/mrn        codes · seal · open      (el code nunca sale de OpencriptG)
// Flujo: roles y skills (con propuestas del RAG, cada una con su cita) → la plataforma entrena la MRN A-02 sin publicarla → OpencriptG
// la cifra (Argon2id + AES-256-GCM) → la plataforma guarda solo el sobre. Asignar: OpencriptG la descifra → la plataforma comprueba que
// es la del sobre y la activa en la cuenta (con la prueba de la llave de hardware si está armada).
// Patrones: editor de tarjetas con chips (Watermelon UI), lista con estado y acciones por fila + panel lateral (Beautiful UI).
const MR_API = "/api/admin/mrn";
async function mrFetch(body, headers = {}) {
    const r = await fetch(MR_API, body ? { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", ...headers }, body: JSON.stringify(body) }
        : { credentials: "same-origin", cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (r.status === 428 && d.code === "action_proof_required") {
        const e = new Error(d.error);
        e.proof = true;
        throw e;
    }
    if (!r.ok || d.ok === false)
        throw new Error(d.error || `Las MRN respondieron HTTP ${r.status}`);
    return d;
}
// Prueba de acción del administrador (la llave de hardware), como center-empty-state-build/admin/adminPasskey.js
const mrB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const mrUnB64u = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function mrDevice(route, body) {
    const r = await fetch("/api/admin-device/" + route, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok)
        throw new Error(d.error || "No se pudo completar la prueba de la llave.");
    return d;
}
async function mrActionProof(action, target) {
    const o = await mrDevice("action-challenge", { action, target });
    if (!o.required)
        return "";
    let cred;
    try {
        cred = await navigator.credentials.get({ publicKey: { challenge: mrUnB64u(o.challenge), rpId: o.rpId, timeout: 120000, userVerification: "required",
                allowCredentials: (o.allowCredentials || []).map((id) => ({ type: "public-key", id: mrUnB64u(id) })) } });
    }
    catch (e) {
        throw new Error((e === null || e === void 0 ? void 0 : e.name) === "NotAllowedError" || (e === null || e === void 0 ? void 0 : e.name) === "AbortError" ? "No se usó la llave de hardware (se canceló o se agotó el tiempo)." : (e === null || e === void 0 ? void 0 : e.message) || "La llave de hardware no respondió.");
    }
    const r = await mrDevice("action", { token: o.token, id: mrB64u(cred.rawId), clientDataJSON: mrB64u(cred.response.clientDataJSON), authenticatorData: mrB64u(cred.response.authenticatorData), signature: mrB64u(cred.response.signature) });
    return r.actionToken;
}
const MR_TEXT = /\.(md|markdown|txt|csv|tsv|json|ya?ml|html?)$/i;
function mrReadFile(f, asText) {
    return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ko(new Error("No se pudo leer " + f.name)); asText ? r.readAsText(f) : r.readAsDataURL(f); });
}
const mrNewRole = (nombre = "") => ({ key: Math.random().toString(36).slice(2), nombre, skills: [], draft: "" });
class MrnStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.alive = true;
        this.state = { ...this.state, tab: "crear", data: null, err: "", codes: null, codeId: "", name: "", roles: [mrNewRole(), mrNewRole()], epocas: 400,
            prop: {}, proposing: false, step: "", upl: null, accs: null, assignFor: null, accQ: "", working: "", confirm: "" };
    }
    componentDidMount() { super.componentDidMount(); void this.load(); void this.loadCodes(); }
    componentWillUnmount() { super.componentWillUnmount(); this.alive = false; }
    async load() {
        try {
            const d = await mrFetch();
            if (this.alive)
                this.setState({ data: d, err: "" });
        }
        catch (e) {
            if (this.alive)
                this.setState({ data: { items: [], docs: [], runtime: false, rag: { engine: "—" } }, err: (e === null || e === void 0 ? void 0 : e.message) || "Las MRN no responden" });
        }
    }
    async loadCodes() {
        try {
            const r = await api("/api/mrn", "POST", { action: "codes" });
            if (this.alive)
                this.setState((s) => { var _a, _b; return ({ codes: r.codes || [], codeId: s.codeId || ((_b = (_a = r.codes) === null || _a === void 0 ? void 0 : _a[0]) === null || _b === void 0 ? void 0 : _b.id) || "" }); });
        }
        catch {
            if (this.alive)
                this.setState({ codes: [] });
        }
    }
    setRole(key, patch) { this.setState((s) => ({ roles: s.roles.map((r) => r.key === key ? { ...r, ...patch } : r) })); }
    addSkills(key, text) {
        const r = this.state.roles.find((x) => x.key === key);
        if (!r)
            return;
        const add = text.split(/[,;\n]/).map(x => x.trim().toLowerCase()).filter(x => x && x.length <= 60 && !r.skills.includes(x));
        if (add.length)
            this.setRole(key, { skills: [...r.skills, ...add].slice(0, 64), draft: "" });
        else
            this.setRole(key, { draft: "" });
    }
    // ── RAG ──
    async upload(files) {
        var _a;
        const list = Array.from(files || []);
        if (!list.length)
            return;
        for (let i = 0; i < list.length; i++) {
            const f = list[i];
            this.setState({ upl: { name: f.name, i: i + 1, n: list.length } });
            try {
                if (f.size > 25 * 1048576)
                    throw new Error("supera 25 MB");
                let text;
                if (MR_TEXT.test(f.name))
                    text = await mrReadFile(f, true);
                else {
                    const r = await api("/api/docs", "POST", { action: "convert", name: f.name, data: await mrReadFile(f, false) });
                    text = ((_a = r.doc) === null || _a === void 0 ? void 0 : _a.markdown) || "";
                } // Documentos → Markdown
                const d = await mrFetch({ action: "rag-add", name: f.name, text });
                this.toast("ok", `${f.name}: ${d.doc.chunks} fragmento${d.doc.chunks === 1 ? "" : "s"}${d.doc.ragflow ? " · en RAGFlow" : ""}`);
            }
            catch (e) {
                this.toast("err", `${f.name}: ${(e === null || e === void 0 ? void 0 : e.message) || e}`);
            }
        }
        this.setState({ upl: null });
        void this.load();
    }
    async removeDoc(d) {
        try {
            await mrFetch({ action: "rag-delete", id: d.id });
            this.toast("ok", `${d.name} quitado`);
            void this.load();
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo quitar");
        }
    }
    async propose() {
        const roles = this.state.roles.map((r) => r.nombre.trim()).filter(Boolean);
        if (!roles.length) {
            this.toast("err", "Escribe primero el nombre de los roles");
            return;
        }
        this.setState({ proposing: true });
        try {
            const r = await mrFetch({ action: "rag-propose", roles });
            const prop = {};
            for (const x of r.roles)
                prop[x.rol.toLowerCase()] = x;
            this.setState({ prop });
            const n = r.roles.reduce((a, x) => a + x.skills.length, 0);
            this.toast(n ? "ok" : "err", n ? `${n} skills propuestas desde los documentos` : "Los documentos no hablan de estos roles todavía");
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo consultar el RAG");
        }
        finally {
            if (this.alive)
                this.setState({ proposing: false });
        }
    }
    // ── crear: entrenar → cifrar → guardar ──
    async create() {
        var _a;
        const s = this.state;
        // Se entrena con lo que hay: un rol sin skills escritas usa las propuestas de los documentos (las mismas que se ven en pantalla).
        const filled = [];
        const named = s.roles.filter((r) => r.nombre.trim());
        const roles = named.map((r) => {
            var _a;
            const nombre = r.nombre.trim();
            if (r.skills.length)
                return { nombre, skills: r.skills };
            const sugg = (((_a = s.prop[nombre.toLowerCase()]) === null || _a === void 0 ? void 0 : _a.skills) || []).map((x) => x.skill);
            if (sugg.length)
                filled.push(nombre);
            return { nombre, skills: sugg.slice(0, 64) };
        });
        if (roles.length < 2) {
            this.toast("err", `Hacen falta al menos 2 roles con nombre (hay ${roles.length})`);
            return;
        }
        const empty = roles.filter((r) => !r.skills.length).map((r) => `«${r.nombre}»`);
        if (empty.length) {
            this.toast("err", `${empty.join(", ")} sin skills: escribe alguna o pulsa «Proponer skills desde documentos»`);
            return;
        }
        if (filled.length)
            this.setState((st) => ({ roles: st.roles.map((r) => !r.skills.length && filled.includes(r.nombre.trim()) ? { ...r, skills: roles.find((x) => x.nombre === r.nombre.trim()).skills } : r) }));
        if (!s.codeId) {
            this.toast("err", "Elige el code con el que se cifrará la MRN");
            return;
        }
        try {
            this.setState({ step: "train" });
            const built = await mrFetch({ action: "build", roles, epocas: s.epocas });
            this.setState({ step: "seal" });
            const sealed = await api("/api/mrn", "POST", { action: "seal", codeId: s.codeId, name: s.name.trim() || roles.map((r) => r.nombre).join(" · ").slice(0, 80), model_base64: built.model_base64, metadata: built.metadata });
            this.setState({ step: "store" });
            const md = built.metadata || {};
            const usedRag = Object.keys(s.prop).length > 0;
            const st = await mrFetch({ action: "store", envelope: sealed.envelope, summary: { roles: roles.map((r) => r.nombre), skills: Object.keys(md.skills_map || {}).length, precision: md.precision_entrenamiento, arquitectura: md.arquitectura, rag: usedRag } });
            this.toast("ok", `MRN «${st.item.name}» entrenada y guardada cifrada · precisión ${Math.round(((_a = md.precision_entrenamiento) !== null && _a !== void 0 ? _a : 0) * 100)} %${filled.length ? ` · ${filled.length === 1 ? "1 rol" : filled.length + " roles"} con las skills de los documentos` : ""}`);
            this.setState({ tab: "guardadas", name: "", roles: [mrNewRole(), mrNewRole()], prop: {} });
            void this.load();
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo crear la MRN");
        }
        finally {
            if (this.alive)
                this.setState({ step: "" });
        }
    }
    // ── asignar ──
    async openAssign(it) {
        this.setState({ assignFor: it, accQ: "" });
        if (this.state.accs === null) {
            try {
                const r = await fetch("/api/admin/accounts", { credentials: "same-origin", cache: "no-store" });
                const d = await r.json();
                if (this.alive)
                    this.setState({ accs: (d.accounts || []).filter((a) => !a.banned && a.email) });
            }
            catch {
                if (this.alive)
                    this.setState({ accs: [] });
            }
        }
    }
    async assign(it, acc) {
        this.setState({ working: it.id });
        try {
            const env = await mrFetch({ action: "envelope", id: it.id });
            const plain = await api("/api/mrn", "POST", { action: "open", envelope: env.envelope }); // descifrada aquí, con el code
            const body = { action: "assign", id: it.id, owner: acc.id, email: acc.email, model_base64: plain.model_base64, metadata_json: JSON.stringify(plain.metadata) };
            let r;
            try {
                r = await mrFetch(body);
            }
            catch (e) {
                if (!e.proof)
                    throw e;
                r = await mrFetch(body, { "X-Hashcod-Admin-Action": await mrActionProof("minired-assign", acc.id) });
            }
            this.toast("ok", `«${it.name}» activa en ${acc.email} · ${(r.roles || []).length} roles`);
            this.setState({ assignFor: null });
            void this.load();
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo asignar");
        }
        finally {
            if (this.alive)
                this.setState({ working: "" });
        }
    }
    async remove(it) {
        if (this.state.confirm !== it.id) {
            this.setState({ confirm: it.id });
            return;
        }
        try {
            await mrFetch({ action: "delete", id: it.id });
            this.toast("ok", `«${it.name}» eliminada`);
            this.setState({ confirm: "" });
            void this.load();
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo eliminar");
        }
    }
    // ── vistas ──
    renderRole(r, i) {
        const s = this.state;
        const p = s.prop[r.nombre.trim().toLowerCase()];
        const sugg = p ? p.skills.filter((x) => !r.skills.includes(x.skill)) : [];
        return h("div", { key: r.key, className: "mr-role" }, h("div", { className: "mr-role-h" }, h("span", { className: "mr-num" }, String(i + 1)), h("input", { className: "mr-in", value: r.nombre, maxLength: 80, placeholder: i === 0 ? "Rol, p. ej. Desarrollador backend" : "Otro rol", "aria-label": `Nombre del rol ${i + 1}`, onChange: (e) => this.setRole(r.key, { nombre: e.target.value }) }), s.roles.length > 2 ? h("button", { type: "button", className: "nt-x", "aria-label": "Quitar rol", onClick: () => this.setState((st) => ({ roles: st.roles.filter((x) => x.key !== r.key) })) }, ic("x", "small-icon")) : null), h("div", { className: "mr-chips" }, r.skills.map((sk) => h("span", { key: sk, className: "mr-chip" }, sk, h("button", { type: "button", "aria-label": `Quitar ${sk}`, onClick: () => this.setRole(r.key, { skills: r.skills.filter((x) => x !== sk) }) }, "×"))), h("input", { className: "mr-chip-in", value: r.draft, placeholder: r.skills.length ? "Otra skill…" : "Skills: escribe y pulsa Enter", "aria-label": `Skills del rol ${i + 1}`,
            onChange: (e) => { const v = e.target.value; if (/[,;]$/.test(v))
                this.addSkills(r.key, v);
            else
                this.setRole(r.key, { draft: v }); },
            onKeyDown: (e) => { if (e.key === "Enter") {
                e.preventDefault();
                this.addSkills(r.key, r.draft);
            }
            else if (e.key === "Backspace" && !r.draft && r.skills.length)
                this.setRole(r.key, { skills: r.skills.slice(0, -1) }); },
            onBlur: () => r.draft.trim() && this.addSkills(r.key, r.draft) })), p ? h("div", { className: "mr-sugg" }, h("small", null, ic("spark", "small-icon"), sugg.length ? r.skills.length ? `Propuestas de los documentos (${p.motor}) · pulsa para añadir` : `Propuestas de los documentos (${p.motor}) · se usan al entrenar si no añades otras` : p.skills.length ? "Todas las propuestas ya están añadidas" : "Los documentos no dicen nada de este rol"), sugg.length ? h("div", { className: "mr-chips" }, sugg.map((x) => h("button", { key: x.skill, type: "button", className: "mr-chip sugg", title: `«…${x.cita}…»\n— ${x.docs.join(", ")}`, onClick: () => this.setRole(r.key, { skills: [...r.skills, x.skill].slice(0, 64) }) }, ic("plus", "small-icon"), x.skill))) : null, sugg.length > 1 ? h("button", { type: "button", className: "nt-link", onClick: () => this.setRole(r.key, { skills: [...r.skills, ...sugg.map((x) => x.skill)].slice(0, 64) }) }, "Añadir todas") : null) : null);
    }
    renderCrear() {
        var _a, _b;
        const s = this.state;
        const d = s.data;
        const docs = (d === null || d === void 0 ? void 0 : d.docs) || [];
        const busy = !!s.step;
        const steps = [["train", "Entrenando la MRN A-02"], ["seal", "Cifrando con tu code"], ["store", "Guardando el sobre"]];
        const at = steps.findIndex(x => x[0] === s.step);
        const codes = s.codes;
        const main = h("div", { className: "mr-main" }, h("label", { className: "nt-field" }, h("span", null, "Nombre de la MRN"), h("input", { value: s.name, maxLength: 80, placeholder: "p. ej. Equipo de plataforma 2026", onChange: (e) => this.setState({ name: e.target.value }) })), h("div", { className: "mr-roles" }, s.roles.map((r, i) => this.renderRole(r, i))), h("div", { className: "mr-row" }, h("button", { type: "button", className: "vs-btn", disabled: s.roles.length >= 64, onClick: () => this.setState((st) => ({ roles: [...st.roles, mrNewRole()] })) }, ic("plus", "small-icon"), "Añadir rol"), h("button", { type: "button", className: "vs-btn", disabled: s.proposing || !docs.length, title: docs.length ? "Busca en los documentos las skills de cada rol" : "Sube primero documentos", onClick: () => void this.propose() }, s.proposing ? h("span", { className: "vs-spin" }) : ic("spark", "small-icon"), "Proponer skills desde documentos")));
        const side = h("div", { className: "nt-side" }, h("div", { className: "nt-form" }, h("strong", { className: "nt-form-t" }, ic("file", "small-icon"), "Documentos para el RAG"), h("p", { className: "nt-muted" }, "Descripciones de puestos, CV o catálogos de roles: de ellos salen las skills que se proponen, cada una con su cita."), docs.length ? h("ul", { className: "mr-docs" }, docs.map((x) => h("li", { key: x.id }, h("span", { className: "truncate", title: x.name }, x.name), h("small", null, `${x.chunks} frag.${x.ragflow ? " · RAGFlow" : ""}${x.ragflowError ? " · RAGFlow falló" : ""}`), h("button", { type: "button", className: "nt-x", "aria-label": `Quitar ${x.name}`, onClick: () => void this.removeDoc(x) }, ic("x", "small-icon"))))) : null, h("label", { className: "vs-btn mr-up" + (s.upl ? " busy" : "") }, s.upl ? [h("span", { key: "s", className: "vs-spin" }), `${s.upl.i}/${s.upl.n} · ${s.upl.name}`] : [ic("plus", "small-icon"), "Subir documentos"], h("input", { type: "file", multiple: true, hidden: true, disabled: !!s.upl, accept: ".md,.txt,.csv,.json,.yaml,.yml,.html,.htm,.pdf,.docx,.doc,.odt,.rtf,.pptx,.xlsx,.epub", onChange: (e) => { void this.upload(e.target.files); e.target.value = ""; } })), h("small", { className: "nt-hint" }, `Motor: ${((_a = d === null || d === void 0 ? void 0 : d.rag) === null || _a === void 0 ? void 0 : _a.engine) || "—"}${((_b = d === null || d === void 0 ? void 0 : d.rag) === null || _b === void 0 ? void 0 : _b.ragflow) ? "" : " (RAGFlow se activa solo si el servidor tiene RAGFLOW_URL y su clave)"}`)), h("div", { className: "nt-form" }, h("strong", { className: "nt-form-t" }, ic("lock", "small-icon"), "Cifrar con el code"), codes === null ? h("div", { className: "nt-muted" }, h("span", { className: "vs-spin" }), " Leyendo el historial…")
            : !codes.length ? h("p", { className: "nt-muted" }, "No hay codes de 128 bits o más en el historial. Genera uno en Herramientas › Generador por lotes.")
                : h("select", { className: "mr-in", value: s.codeId, "aria-label": "Code con el que se cifra", onChange: (e) => this.setState({ codeId: e.target.value }) }, codes.map((c) => h("option", { key: c.id, value: c.id }, `${c.label || c.tool}${c.variant ? " · " + c.variant : ""} · huella ${c.fp}`))), h("small", { className: "nt-hint" }, "Argon2id + AES-256-GCM. El code no sale de OpencriptG: a la plataforma solo llega el sobre cifrado."), busy ? h("ol", { className: "mr-steps" }, steps.map(([k, t], i) => h("li", { key: k, className: i < at ? "done" : i === at ? "on" : "" }, i < at ? ic("check", "small-icon") : i === at ? h("span", { className: "vs-spin" }) : h("span", { className: "mr-dot" }), t))) : null, h("button", { type: "button", className: "vs-btn vs-primary", disabled: busy || !s.codeId || !(d === null || d === void 0 ? void 0 : d.runtime), onClick: () => void this.create() }, busy ? h("span", { className: "vs-spin dark" }) : ic("lock", "small-icon"), "Entrenar y guardar cifrada"), d && !d.runtime ? h("small", { className: "nt-hint bad" }, "El servicio de mini redes no responde ahora.") : null));
        return h("div", { className: "nt-wrap" }, main, side);
    }
    renderGuardadas() {
        var _a;
        const s = this.state;
        const items = ((_a = s.data) === null || _a === void 0 ? void 0 : _a.items) || [];
        if (s.data === null)
            return h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" }), "Cargando…");
        if (!items.length)
            return h("div", { className: "cg-empty" }, h("span", { className: "cg-empty-ic" }, ic("lock")), h("strong", null, "Aún no hay MRN cifradas"), h("p", null, "Crea una en «Crear»: se entrena, se cifra con el code que elijas y aquí podrás asignarla a una cuenta."));
        const list = h("div", { className: "nt-list", role: "list" }, items.map((it) => {
            var _a, _b;
            return h("div", { key: it.id, className: "nt-dest" + (((_a = s.assignFor) === null || _a === void 0 ? void 0 : _a.id) === it.id ? " on" : ""), role: "listitem" }, h("div", { className: "nt-dest-head" }, h("span", { className: "nt-svc", "aria-hidden": "true" }, "MRN"), h("div", { className: "nt-dest-t" }, h("strong", { className: "truncate" }, it.name), h("small", null, `${it.arquitectura || "MRN"} · ${it.roles.length} roles · ${it.skills} skills${it.precision != null ? ` · precisión ${Math.round(it.precision * 100)} %` : ""}${it.rag ? " · con RAG" : ""}`)), h("span", { className: "nt-state ok", title: `Huella del code ${it.code.fp}` }, ic("lock", "small-icon"), it.code.label || "cifrada")), h("div", { className: "nt-chips" }, it.roles.slice(0, 12).map((r) => h("span", { key: r, className: "nt-chip on" }, r))), ((_b = it.assignments) === null || _b === void 0 ? void 0 : _b.length) ? h("small", { className: "nt-muted" }, ic("user", "small-icon"), "Asignada a " + it.assignments.slice(-3).map((a) => a.email).join(", ") + ` · ${relTime(it.assignments[it.assignments.length - 1].at)}`) : null, h("div", { className: "nt-dest-acts" }, h("button", { type: "button", className: "vs-btn vs-primary", disabled: !!s.working, onClick: () => void this.openAssign(it) }, s.working === it.id ? h("span", { className: "vs-spin dark" }) : ic("user", "small-icon"), "Asignar a cuenta"), h("button", { type: "button", className: "vs-btn" + (s.confirm === it.id ? " nt-danger" : ""), onClick: () => void this.remove(it), onBlur: () => s.confirm === it.id && this.setState({ confirm: "" }) }, ic("x", "small-icon"), s.confirm === it.id ? "¿Eliminar? Pulsa otra vez" : "Eliminar")));
        }));
        const af = s.assignFor;
        const q = s.accQ.trim().toLowerCase();
        const accs = (s.accs || []).filter((a) => !q || a.email.toLowerCase().includes(q)).slice(0, 200);
        const side = h("div", { className: "nt-side" }, af ? h("div", { className: "nt-form" }, h("div", { className: "nt-pick-h" }, h("strong", { className: "nt-form-t" }, ic("user", "small-icon"), `Asignar «${af.name}»`), h("button", { type: "button", className: "nt-x", "aria-label": "Cerrar", onClick: () => this.setState({ assignFor: null }) }, ic("x", "small-icon"))), h("p", { className: "nt-muted" }, "OpencriptG la descifra con su code y la cuenta pasa a usarla en sus predicciones. Su MRN anterior queda en el registro."), h("div", { className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.accQ, placeholder: "Buscar cuenta por correo", "aria-label": "Buscar cuenta", onChange: (e) => this.setState({ accQ: e.target.value }) })), s.accs === null ? h("div", { className: "nt-muted" }, h("span", { className: "vs-spin" }), " Cargando cuentas…")
            : !accs.length ? h("p", { className: "nt-muted" }, "Sin cuentas activas que coincidan.")
                : h("div", { className: "mr-accs", role: "list" }, accs.map((a) => h("button", { key: a.id, type: "button", className: "mr-acc", disabled: !!s.working, onClick: () => void this.assign(af, a) }, h("span", { className: "mr-av", "aria-hidden": "true" }, a.email.slice(0, 1).toUpperCase()), h("span", { className: "truncate" }, a.email), ic("right", "small-icon")))))
            : h("div", { className: "nt-form" }, h("strong", { className: "nt-form-t" }, ic("shield", "small-icon"), "Cómo se protege"), h("p", { className: "nt-muted" }, "En la plataforma solo está el sobre cifrado: sin el code de OpencriptG no se puede leer. Al asignar, se comprueba que la MRN descifrada es exactamente la del sobre (SHA-256) y, si la doble entrada está armada, se pide tu llave de hardware.")));
        return h("div", { className: "nt-wrap" }, h("div", { className: "nt-main" }, list), side);
    }
    render() {
        var _a, _b, _c, _d;
        const s = this.state;
        const n = (_b = (_a = s.data) === null || _a === void 0 ? void 0 : _a.items) === null || _b === void 0 ? void 0 : _b.length;
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "MRN A-02 · 25 puertas"), h("span", { className: "eoc-engine on" }, "Argon2id + AES-256-GCM"), h("span", { className: "eoc-engine on" }, `RAG: ${((_d = (_c = s.data) === null || _c === void 0 ? void 0 : _c.rag) === null || _d === void 0 ? void 0 : _d.engine) || "—"}`));
        const body = h("div", { className: "mr-wrap" }, segmented([["crear", "Crear"], ["guardadas", `Guardadas${n != null ? ` · ${n}` : ""}`]], s.tab, v => this.setState({ tab: v })), s.err ? h("div", { className: "nt-banner bad" }, ic("info", "small-icon"), s.err) : null, s.tab === "crear" ? this.renderCrear() : this.renderGuardadas());
        return this.shell({ cls: "eoc-dialog nt-dialog mr-dialog", icon: "layers", tag: "MRN", title: "Mini redes neuronales", id: "mr-title", noOutbox: true,
            desc: "Crea MRN con skills sacadas de tus documentos (RAG), guárdalas cifradas con el code que elijas y asígnalas a una cuenta.", engines, body });
    }
}
