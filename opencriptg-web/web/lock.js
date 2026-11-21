"use strict";
// Pantalla de acceso. La validación ocurre en el servidor; esta vista solo envía el archivo elegido.
// Zona de soltar y estados inspirados en Cult UI halo-dropzone / Watermelon UI, adaptados a los tokens .lk-*.
class LockGate extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { busy: false, error: "", drag: false, fileName: "", shake: 0, q: "", pick: null, value: "", show: false, saving: false, saved: "" };
        this.fileInput = null;
    }
    async send(text, name) {
        this.setState({ busy: true, error: "", fileName: name });
        try {
            const r = await api("/api/lock/unlock", "POST", { text });
            ocgSavePass(r);
            this.setState({ busy: false });
            this.props.onStage(r.stage);
        }
        catch (e) {
            this.setState({ busy: false, error: (e === null || e === void 0 ? void 0 : e.message) || "No se pudo comprobar", shake: this.state.shake + 1 });
        }
    }
    readFile(f) {
        if (!f)
            return;
        if (f.size > 64 * 1024) {
            this.setState({ error: "Ese archivo no es un code de acceso.", shake: this.state.shake + 1 });
            return;
        }
        const rd = new FileReader();
        rd.onload = () => void this.send(String(rd.result || ""), f.name);
        rd.onerror = () => this.setState({ error: "No se pudo leer el archivo" });
        rd.readAsText(f);
    }
    async choose(it) {
        const gen = window.OCG_GEN;
        if (!gen)
            return;
        this.setState({ pick: it, value: "", error: "", q: "" });
        try {
            this.setState({ value: String(await gen.generate(it.id, 32, {})) });
        }
        catch (e) {
            this.setState({ error: (e === null || e === void 0 ? void 0 : e.message) || "No se pudo generar" });
        }
    }
    async create(mode) {
        const s = this.state;
        if (!s.pick || !s.value)
            return;
        this.setState({ saving: true, error: "" });
        try {
            const r = await api("/api/lock/create", "POST", { value: s.value, codeId: s.pick.id, variant: s.pick.variant, label: s.pick.label, mode });
            if (r.cancelled) {
                this.setState({ saving: false, error: "Elige dónde guardar tu code para continuar." });
                return;
            }
            ocgSavePass(r);
            this.setState({ saving: false, saved: r.saved });
        }
        catch (e) {
            if (mode === "saveas" && /solo está disponible en Windows/.test((e === null || e === void 0 ? void 0 : e.message) || ""))
                return this.create("downloads");
            this.setState({ saving: false, error: (e === null || e === void 0 ? void 0 : e.message) || "No se pudo crear" });
        }
    }
    brand() {
        return h("div", { className: "lk-brand" }, h("img", { src: ocgUrl("/opencriptg-mark.png"), alt: "OpencriptG" }), h("span", { className: "brand-words" }, h("span", { className: "brand-name" }, "OpencriptG"), h("span", { className: "brand-by" }, "by Hashcod")));
    }
    renderLocked() {
        const s = this.state;
        return h("div", { className: "lk-card", key: "locked" }, this.brand(), h("h1", null, "Acceso protegido"), h("p", { className: "lk-sub" }, "Para entrar, abre tu code de acceso."), h("div", { className: "lk-drop" + (s.drag ? " drag" : "") + (s.busy ? " busy" : "") + (s.error ? " err" : ""), key: "d" + s.shake, role: "button", tabIndex: 0, "aria-label": "Elegir code de acceso",
            onClick: () => { var _a; return (_a = this.fileInput) === null || _a === void 0 ? void 0 : _a.click(); }, onKeyDown: (e) => { var _a; if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                (_a = this.fileInput) === null || _a === void 0 ? void 0 : _a.click();
            } },
            onDragOver: (e) => { e.preventDefault(); if (!s.drag)
                this.setState({ drag: true }); }, onDragLeave: () => this.setState({ drag: false }),
            onDrop: (e) => { var _a, _b; e.preventDefault(); this.setState({ drag: false }); this.readFile((_b = (_a = e.dataTransfer) === null || _a === void 0 ? void 0 : _a.files) === null || _b === void 0 ? void 0 : _b[0]); } }, h("span", { className: "lk-halo", "aria-hidden": "true" }), h("span", { className: "lk-drop-icon" }, s.busy ? h("span", { className: "vs-spin" }) : ic("lock")), h("strong", null, s.busy ? "Comprobando…" : "Arrastra aquí tu code de acceso"), h("small", null, s.fileName && !s.busy ? s.fileName : "o pulsa para elegir el archivo .coffee")), h("input", { type: "file", accept: ".coffee,text/plain", className: "lk-file", ref: (el) => this.fileInput = el, onChange: (e) => { var _a; const f = (_a = e.target.files) === null || _a === void 0 ? void 0 : _a[0]; e.target.value = ""; this.readFile(f); }, "aria-hidden": "true", tabIndex: -1 }), s.error ? h("p", { className: "lk-error", role: "alert" }, ic("info", "small-icon"), s.error) : h("p", { className: "lk-note" }, ic("shield", "small-icon"), "Se comprueba en este equipo; el archivo no sale de él."));
    }
    renderCreate() {
        const s = this.state;
        const all = this.props.index();
        const q = s.q.trim().toLowerCase();
        const hits = q ? all.filter(x => x.hay.includes(q)).slice(0, 8) : [];
        const quick = ["aes256", "chacha20", "xchacha", "sha256", "hmac_sha256", "x25519"].map(id => all.find(x => x.id === id)).filter(Boolean);
        if (s.saved)
            return h("div", { className: "lk-card", key: "done" }, this.brand(), h("div", { className: "lk-ok" }, ic("check")), h("h1", null, "Code de acceso creado"), h("p", { className: "lk-sub" }, "Desde ahora solo este archivo abre OpencriptG. Guárdalo en un lugar seguro y haz una copia."), h("div", { className: "lk-path" }, ic("folder", "small-icon"), h("code", { title: s.saved }, s.saved)), h("button", { className: "lk-primary", onClick: () => this.props.onStage("open") }, "Entrar en OpencriptG"));
        return h("div", { className: "lk-card wide", key: "create" }, this.brand(), h("h1", null, "Crea tu code de acceso"), h("p", { className: "lk-sub" }, "Elige cualquier code de los 10.100. Se generará uno nuevo y se guardará donde tú digas: será la llave para entrar a partir de ahora."), h("div", { className: "lk-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar entre los 10.100 códigos…", "aria-label": "Buscar código", onChange: (e) => this.setState({ q: e.target.value }), onKeyDown: (e) => { if (e.key === "Enter" && hits[0])
                void this.choose(hits[0]); } })), q ? h("div", { className: "lk-results" }, hits.length ? hits.map(x => h("button", { key: x.id, className: "lk-result", onClick: () => void this.choose(x) }, h("span", { className: "vs-variant" }, x.variant), h("span", { className: "truncate" }, x.label), h("small", { className: "truncate" }, x.catLabel))) : h("p", { className: "lk-note" }, "Sin resultados"))
            : h("div", { className: "lk-chips" }, quick.map((x) => { var _a; return h("button", { key: x.id, className: "lk-chip" + (((_a = s.pick) === null || _a === void 0 ? void 0 : _a.id) === x.id ? " on" : ""), onClick: () => void this.choose(x) }, x.label); })), s.pick ? h("div", { className: "lk-code" }, h("div", { className: "lk-code-top" }, h("span", { className: "vs-variant" }, s.pick.variant), h("strong", { className: "truncate" }, s.pick.label), h("button", { className: "lk-mini", onClick: () => void this.choose(s.pick), title: "Generar otro" }, ic("refresh", "small-icon")), h("button", { className: "lk-mini", onClick: () => this.setState({ show: !s.show }), title: s.show ? "Ocultar" : "Mostrar" }, ic(s.show ? "lock" : "search", "small-icon"))), h("code", null, s.value ? (s.show ? s.value : s.value.slice(0, 4) + "•".repeat(Math.min(36, Math.max(0, s.value.length - 4)))) : "Generando…")) : null, s.error ? h("p", { className: "lk-error", role: "alert" }, ic("info", "small-icon"), s.error) : h("p", { className: "lk-note" }, ic("info", "small-icon"), "Sin este archivo no podrás entrar. Guárdalo fuera de este equipo (memoria USB, gestor de contraseñas…)."), h("button", { className: "lk-primary", disabled: !s.value || s.saving, onClick: () => void this.create("saveas") }, s.saving ? h("span", { className: "vs-spin dark" }) : ic("save", "small-icon"), s.saving ? "Guardando…" : "Crear y guardar…"));
    }
    render() {
        return h("div", { className: "lk-screen" }, h("div", { className: "lk-bg", "aria-hidden": "true" }, h(HeroDitheringVisual)), this.props.stage === "create" ? this.renderCreate() : this.renderLocked(), h("footer", { className: "lk-foot" }, "OpencriptG Desktop v10.1.0 · laboratorio criptográfico local"));
    }
}
