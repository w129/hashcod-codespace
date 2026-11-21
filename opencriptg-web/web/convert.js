"use strict";
// Convertidor de archivos. Arquitectura y selector radial («donut») inspirados en Filee (KnifeLemon/Filee, MIT):
// los formatos de destino posibles se muestran en un anillo agrupado por tipo; solo aparecen los que el archivo
// admite y los que piden un motor no instalado salen atenuados con el motivo. Cola de archivos, rutas de varios
// pasos y motores opcionales (FFmpeg, LibreOffice, Pandoc, Ghostscript, ImageMagick, calibre, Filee).
// Estilo adaptado a los tokens .vs-* / .dm-* del proyecto (patrones de Watermelon UI / Beautiful UI).
const CV_KIND_COLOR = { image: "#3987e5", vector: "#8b6cf0", document: "#e0a33a", text: "#4caf7d", sheet: "#2fa37a", slides: "#e2734a", data: "#5ab0c8", ebook: "#c76fa8", audio: "#d9b03a", video: "#e5534b", archive: "#8a8f98", other: "#6f747c" };
const CV_LOSSY = new Set(["jpg", "webp", "avif", "jxl", "mp3", "ogg", "opus", "m4a", "aac", "mp4", "mkv", "webm", "mov", "gif"]);
const CV_RESIZE = new Set(["image", "video"]);
function cvSize(n) { return n >= 1073741824 ? (n / 1073741824).toFixed(2) + " GB" : n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
// Selector radial: cada grupo ocupa un arco proporcional a sus formatos; cada formato es una porción.
function cvDonut(o) {
    const items = [];
    o.groups.forEach((g) => g.items.forEach((it) => items.push({ ...it, kind: g.kind, group: g.name })));
    const S = 340, C = S / 2, R1 = 78, R2 = 158, n = Math.max(1, items.length);
    const gap = n > 1 ? 0.012 : 0;
    const arc = (a0, a1, r1, r2) => {
        const p = (a, r) => `${(C + r * Math.cos(a)).toFixed(2)} ${(C + r * Math.sin(a)).toFixed(2)}`;
        const large = a1 - a0 > Math.PI ? 1 : 0;
        return `M${p(a0, r2)}A${r2} ${r2} 0 ${large} 1 ${p(a1, r2)}L${p(a1, r1)}A${r1} ${r1} 0 ${large} 0 ${p(a0, r1)}Z`;
    };
    let a = -Math.PI / 2;
    const step = (Math.PI * 2) / n;
    const slices = items.map((it, i) => {
        var _a;
        const a0 = a + gap, a1 = a + step - gap;
        a += step;
        const mid = (a0 + a1) / 2, lr = (R1 + R2) / 2;
        const col = CV_KIND_COLOR[it.kind] || CV_KIND_COLOR.other;
        const on = o.value === it.format;
        return h("g", { key: it.format, className: "cv-slice" + (it.ok ? "" : " off") + (on ? " on" : ""), role: "button", tabIndex: it.ok ? 0 : -1, "aria-label": `${it.format.toUpperCase()}${it.ok ? "" : " — necesita " + it.needs}`,
            onClick: () => it.ok && !o.busy && o.onPick(it.format), onKeyDown: (e) => { if ((e.key === "Enter" || e.key === " ") && it.ok) {
                e.preventDefault();
                o.onPick(it.format);
            } } }, h("title", null, it.ok ? `${it.group}: ${it.format.toUpperCase()}${((_a = it.steps) === null || _a === void 0 ? void 0 : _a.length) > 1 ? " · " + it.steps.length + " pasos" : ""}` : `${it.format.toUpperCase()} necesita ${it.needs}`), h("path", { d: arc(a0, a1, R1, R2), fill: on ? col : "transparent", stroke: col, strokeOpacity: it.ok ? 0.85 : 0.25, strokeWidth: 1.2, className: "cv-slice-bg", style: { "--c": col } }), h("text", { x: C + lr * Math.cos(mid), y: C + lr * Math.sin(mid), textAnchor: "middle", dominantBaseline: "central", className: "cv-slice-t", style: { fontSize: n > 28 ? "9px" : n > 18 ? "10px" : "11.5px" } }, it.format.toUpperCase()));
    });
    return h("svg", { className: "cv-donut", viewBox: `0 0 ${S} ${S}`, role: "group", "aria-label": "Formatos de destino" }, slices, h("circle", { cx: C, cy: C, r: R1 - 8, className: "cv-hub" }), h("text", { x: C, y: C - 9, textAnchor: "middle", className: "cv-hub-t" }, (o.from || "?").toUpperCase()), h("text", { x: C, y: C + 12, textAnchor: "middle", className: "cv-hub-s" }, o.value ? "→ " + o.value.toUpperCase() : "elige destino"));
}
class ConverterStudio extends ToolDialog {
    constructor(props) {
        super(props);
        this.fileIn = null;
        this.running = false;
        this.state = { ...this.state, files: [], sel: "", targets: {}, engines: null, target: "", quality: 85, maxSide: 0, all: true, drag: false, results: [], showEngines: false };
    }
    componentDidMount() { super.componentDidMount(); void this.loadEngines(false); }
    async loadEngines(toast) {
        try {
            const r = await api("/api/convert", "POST", { action: "engines" });
            this.setState({ engines: r.engines });
            if (toast)
                this.toast("ok", "Motores detectados de nuevo");
            if (this.state.sel)
                void this.loadTargets(this.cur());
        }
        catch (e) {
            this.setState({ engines: [] });
        }
    }
    cur() { return this.state.files.find((f) => f.key === this.state.sel); }
    setFile(key, patch) { this.setState((s) => ({ files: s.files.map((f) => f.key === key ? { ...f, ...patch } : f) })); }
    async addFiles(list) {
        const arr = Array.from(list).slice(0, 100);
        for (const f of arr) {
            if (f.size > 2 * 1073741824) {
                this.toast("err", f.name + ": supera 2 GB");
                continue;
            }
            const key = Date.now() + "-" + Math.random().toString(36).slice(2) + "-" + f.name;
            this.setState((s) => ({ files: [...s.files, { key, name: f.name, size: f.size, status: "up", msg: "Subiendo…" }], sel: s.sel || key }));
            try {
                const r = await fetch(ocgUrl("/api/convert/upload"), { method: "POST", headers: { "X-OpencriptG-Token": sessionToken, "X-File-Name": encodeURIComponent(f.name), "Content-Type": "application/octet-stream" }, body: f });
                const v = await r.json();
                if (!r.ok)
                    throw new Error(v.error || "HTTP " + r.status);
                this.setFile(key, { id: v.id, format: v.format, kind: v.kind, status: "ready", msg: v.format ? v.format.toUpperCase() : "?" });
                void this.loadTargets({ format: v.format }); // con React 19 el estado aún no está aplicado: se pasa el formato
            }
            catch (e) {
                this.setFile(key, { status: "err", msg: (e === null || e === void 0 ? void 0 : e.message) || "Error al subir" });
            }
        }
    }
    async loadTargets(f) {
        if (!f || !f.format)
            return;
        if (this.state.targets[f.format])
            return;
        try {
            const r = await api("/api/convert", "POST", { action: "targets", name: "x." + f.format });
            this.setState((s) => ({ targets: { ...s.targets, [f.format]: r } }));
        }
        catch (e) {
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudieron calcular los formatos");
        }
    }
    pick(key) { this.setState({ sel: key, target: "" }); void this.loadTargets(this.state.files.find((f) => f.key === key)); }
    remove(key) {
        const f = this.state.files.find((x) => x.key === key);
        if (f === null || f === void 0 ? void 0 : f.id)
            void api("/api/convert", "POST", { action: "delete", id: f.id }).catch(() => { });
        this.setState((s) => { var _a; const files = s.files.filter((x) => x.key !== key); return { files, sel: s.sel === key ? (((_a = files[0]) === null || _a === void 0 ? void 0 : _a.key) || "") : s.sel }; });
    }
    async run() {
        const s = this.state;
        const f = this.cur();
        if (!f || !s.target || this.running)
            return;
        const batch = s.all ? s.files.filter((x) => x.format === f.format && x.status !== "up" && x.status !== "err" && x.id) : [f];
        this.running = true;
        this.setState({ busy: true });
        let ok = 0;
        for (const x of batch) {
            this.setFile(x.key, { status: "run", msg: `→ ${s.target.toUpperCase()}…` });
            try {
                const r = await api("/api/convert", "POST", { action: "convert", id: x.id, target: s.target, quality: CV_LOSSY.has(s.target) ? Number(s.quality) : 0, maxSide: Number(s.maxSide) || 0 });
                ok++;
                this.setFile(x.key, { status: "done", msg: `${s.target.toUpperCase()} · ${cvSize(r.size)} · ${(r.ms / 1000).toFixed(1)} s` });
                this.setState((st) => ({ results: [{ ...r, src: x.name, rk: Date.now() + Math.random() }, ...st.results].slice(0, 60) }));
            }
            catch (e) {
                this.setFile(x.key, { status: "err", msg: (e === null || e === void 0 ? void 0 : e.message) || "Error" });
            }
        }
        this.running = false;
        this.setState({ busy: false });
        if (ok)
            this.toast("ok", ok === 1 ? "Convertido · guardado en codes/convertidos" : `${ok} archivos convertidos · codes/convertidos`);
    }
    async reveal(r) { try {
        await revealSavedFile(r.saved.path, "");
        this.toast("ok", "Carpeta abierta");
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir la carpeta");
    } }
    async download(r) { try {
        await downloadVaultFile(r.saved.path, r.name);
    }
    catch (e) {
        this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo descargar");
    } }
    renderEngines() {
        const s = this.state;
        const es = s.engines || [];
        const ext = es.filter(e => !e.builtin), inb = es.filter(e => e.builtin);
        return h("div", { className: "cv-engines" }, h("div", { className: "cv-eng-head" }, h("strong", null, "Motores"), h("button", { className: "eoc-link", onClick: () => void this.loadEngines(true) }, "Volver a detectar")), h("div", { className: "cv-eng-list" }, inb.map(e => h("div", { key: e.id, className: "cv-eng on", title: e.formats }, h("i", null), h("span", null, h("strong", null, e.name), h("small", null, e.formats))))), h("div", { className: "cv-eng-sub" }, "Opcionales (se usan si están instalados en este equipo)"), h("div", { className: "cv-eng-list" }, ext.map(e => h("div", { key: e.id, className: "cv-eng" + (e.available ? " on" : ""), title: e.path || e.formats }, h("i", null), h("span", null, h("strong", null, e.name, e.available ? h("em", null, "instalado") : null), h("small", null, e.formats), !e.available && e.hint ? h("code", { className: "cv-hint" }, e.hint, h("button", { className: "vs-copy", "aria-label": "Copiar comando", onClick: () => void this.copy(e.hint, "Comando copiado: pégalo en PowerShell") }, ic("copy", "small-icon"))) : null)))), h("p", { className: "pi-hint" }, ic("info", "small-icon"), "Como en Filee, también se aprovechan los motores que Filee haya descargado (carpeta Filee\\engines) y el propio Filee si está instalado. OpencriptG no descarga nada por su cuenta."));
    }
    render() {
        var _a;
        const s = this.state;
        const f = this.cur();
        const t = (f === null || f === void 0 ? void 0 : f.format) ? s.targets[f.format] : null;
        const chosen = (_a = t === null || t === void 0 ? void 0 : t.groups) === null || _a === void 0 ? void 0 : _a.flatMap((g) => g.items).find((it) => it.format === s.target);
        const same = f ? s.files.filter((x) => x.format === f.format && x.id).length : 0;
        const drop = h("div", { className: "dm-drop cv-drop" + (s.drag ? " over" : ""), tabIndex: 0, role: "button", "aria-label": "Añadir archivos", onClick: () => { var _a; return (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click(); },
            onKeyDown: (e) => { var _a; if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                (_a = this.fileIn) === null || _a === void 0 ? void 0 : _a.click();
            } },
            onDragOver: (e) => { e.preventDefault(); if (!s.drag)
                this.setState({ drag: true }); }, onDragLeave: () => this.setState({ drag: false }),
            onDrop: (e) => { var _a; e.preventDefault(); this.setState({ drag: false }); if ((_a = e.dataTransfer.files) === null || _a === void 0 ? void 0 : _a.length)
                void this.addFiles(e.dataTransfer.files); } }, h("input", { type: "file", multiple: true, hidden: true, ref: (el) => { this.fileIn = el; }, onChange: (e) => { var _a; if ((_a = e.target.files) === null || _a === void 0 ? void 0 : _a.length)
                void this.addFiles(e.target.files); e.target.value = ""; } }), ic("upload"), h("strong", null, "Suelta archivos aquí"), h("small", null, "Imágenes, documentos, hojas, datos, audio, vídeo, libros y comprimidos · hasta 2 GB"));
        const queue = s.files.length ? h("div", { className: "cv-queue" }, s.files.map((x) => h("div", { key: x.key, className: "cv-q " + x.status + (s.sel === x.key ? " sel" : ""), role: "button", tabIndex: 0, onClick: () => this.pick(x.key), onKeyDown: (e) => { if (e.key === "Enter")
                this.pick(x.key); } }, h("span", { className: "cv-fmt", style: { "--c": CV_KIND_COLOR[x.kind] || CV_KIND_COLOR.other } }, (x.format || "…").toUpperCase().slice(0, 5)), h("span", { className: "dm-q-t" }, h("strong", { className: "truncate" }, x.name), h("small", { className: "truncate" }, `${cvSize(x.size)} · ${x.msg}`)), x.status === "up" || x.status === "run" ? h("span", { className: "vs-spin" }) : h("button", { className: "vs-copy", "aria-label": "Quitar", onClick: (e) => { e.stopPropagation(); this.remove(x.key); } }, ic("x", "small-icon"))))) : null;
        const center = !f ? h("div", { className: "sh-empty" }, h("span", { className: "sh-empty-ic" }, ic("refresh")), h("h3", null, "Convierte cualquier archivo"), h("p", null, "Añade archivos a la izquierda y elige el formato de destino en el anillo. Las conversiones que necesitan varios pasos se encadenan solas, y todo se hace en este equipo."))
            : !f.format || !t ? h("div", { className: "cv-wait" }, h("span", { className: "vs-spin big" }), h("span", null, f.status === "err" ? f.msg : "Preparando…"))
                : h("div", { className: "cv-center" }, h("div", { className: "cv-file" }, h("strong", { className: "truncate" }, f.name), h("small", null, `${(t.from || "").toUpperCase()} · ${cvSize(f.size)}`)), t.groups.length ? cvDonut({ from: t.from, groups: t.groups, value: s.target, onPick: (v) => this.setState({ target: v }), busy: s.busy }) : h("p", { className: "pi-warn" }, ic("info", "small-icon"), "No hay conversiones para este formato con los motores disponibles."), h("div", { className: "cv-legend" }, t.groups.map((g) => h("span", { key: g.kind }, h("i", { style: { background: CV_KIND_COLOR[g.kind] } }), g.name))), chosen ? h("div", { className: "cv-route" }, h("span", null, "Ruta:"), [t.from, ...chosen.steps.map((x) => x.to)].map((x, i) => h("b", { key: i }, x.toUpperCase())).reduce((acc, el, i) => i ? [...acc, h("em", { key: "a" + i }, "→"), el] : [el], []), h("small", null, Array.from(new Set(chosen.steps.map((x) => x.engineName))).join(" + "))) : null, s.target ? h("div", { className: "cv-opts" }, CV_LOSSY.has(s.target) ? h("div", { className: "cl-field" }, h("label", null, "Calidad"), h("input", { type: "range", min: 30, max: 100, step: 1, value: s.quality, className: "qr-range", onChange: (e) => this.setState({ quality: Number(e.target.value) }) }), h("span", { className: "qr-scale" }, s.quality + " %")) : null, CV_RESIZE.has(t.kind) ? h("div", { className: "cl-field" }, h("label", null, "Lado máximo"), h("select", { className: "cv-sel", value: s.maxSide, onChange: (e) => this.setState({ maxSide: Number(e.target.value) }) }, [[0, "Sin cambiar"], [3840, "3840 px (4K)"], [1920, "1920 px"], [1280, "1280 px"], [800, "800 px"], [512, "512 px"], [256, "256 px"]].map(([v, l]) => h("option", { key: v, value: v }, l)))) : null, same > 1 ? h("label", { className: "mt-chk" }, h("input", { type: "checkbox", checked: s.all, onChange: (e) => this.setState({ all: e.target.checked }) }), `Convertir los ${same} archivos ${(t.from || "").toUpperCase()} de la lista`) : null, h("button", { className: "vs-primary cv-go", disabled: s.busy, onClick: () => void this.run() }, s.busy ? h("span", { className: "vs-spin" }) : ic("refresh", "small-icon"), s.busy ? "Convirtiendo…" : `Convertir a ${s.target.toUpperCase()}`)) : null);
        const results = s.results.length ? h("div", { className: "cv-results" }, h("div", { className: "cv-eng-head" }, h("strong", null, `Resultados (${s.results.length})`)), s.results.map((r) => h("div", { key: r.rk, className: "cv-res" }, r.preview ? h("img", { src: r.preview, alt: "", className: "cv-thumb" }) : h("span", { className: "cv-fmt big", style: { "--c": CV_KIND_COLOR[r.kind] || CV_KIND_COLOR.other } }, r.format.toUpperCase()), h("span", { className: "dm-q-t" }, h("strong", { className: "truncate", title: r.name }, r.name), h("small", { className: "truncate" }, `${cvSize(r.size)} · desde ${r.src}`), r.text ? h("pre", { className: "cv-text" }, r.text.slice(0, 220)) : null), h("div", { className: "cv-res-btns" }, h("button", { className: "vs-btn", onClick: () => void this.reveal(r), title: "Abrir carpeta" }, ic("folder", "small-icon")), h("button", { className: "vs-btn", onClick: () => void this.download(r), title: "Descargar" }, ic("save", "small-icon")))))) : null;
        const nExt = (s.engines || []).filter((e) => !e.builtin && e.available).length, nTot = (s.engines || []).filter((e) => !e.builtin).length;
        const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Rutas de varios pasos · Dijkstra"), h("span", { className: "eoc-engine on" }, "Motores Go integrados"), h("button", { className: "eoc-engine" + (nExt ? " on" : ""), onClick: () => this.setState({ showEngines: !s.showEngines }) }, `Motores externos · ${nExt}/${nTot}`), h("span", { className: "eoc-engine on" }, "Sin conexión · nada se sube"));
        return this.shell({ cls: "eoc-dialog cv-dialog", icon: "refresh", tag: "CONV", title: "Convertidor de archivos", id: "cv-title", desc: "Convierte imágenes, documentos, hojas, datos, audio, vídeo, libros y comprimidos entre formatos, en este equipo. Inspirado en Filee.", engines,
            body: h("div", { className: "cv-wrap" }, h("div", { className: "cv-left" }, drop, queue), h("div", { className: "cv-mid" }, center), h("div", { className: "cv-right" }, s.showEngines || !s.results.length ? this.renderEngines() : null, results)) });
    }
}
