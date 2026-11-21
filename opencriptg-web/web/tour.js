"use strict";
// 7 · Tour guiado — recorrido de bienvenida con foco (spotlight) sobre cada zona del IDE.
// Adaptación del tour de opencriptG v10 con el estilo de los diálogos de animate-ui (entrada suave, foco
// gestionado, teclado) y tokens del proyecto. Respeta «reducir movimiento».
const TOUR_STEPS = [
    { sel: ".topbrand", title: "Bienvenido a OpencriptG", text: "Un laboratorio criptográfico que funciona solo en tu equipo. Este recorrido dura un minuto; puedes salir con Esc." },
    { sel: ".menu-strip", title: "Menús en una lámina", text: "Todos los menús viven en esta lámina. Si no caben, deslízala con la rueda del ratón, arrástrala o usa las flechas de los bordes." },
    { sel: '.menu-trigger[data-tour="Herramientas"]', title: "Herramientas", text: "Información técnica de los 10.100 códigos, Generador por lotes, Historial cifrado, QR Vault y Notas cifradas." },
    { sel: '.menu-trigger[data-tour="Sesión"]', title: "Sesiones", text: "Guarda la consola, el archivo abierto y el explorador en una sesión cifrada y retómala cuando quieras." },
    { sel: ".rail", title: "Barra lateral", text: "Accesos rápidos: explorador, búsqueda, visualizador de códigos, autopruebas, terminal y verificación." },
    { sel: ".explorer", title: "Explorador", text: "Los archivos .coffee que generas. Pulsa uno para abrirlo en el editor." },
    { sel: ".workarea", title: "Consola de operación", text: "Escribe «help» para ver los comandos. «cr in (carpeta)» elige dónde se exportan tus códigos." },
    { sel: ".right-panel", title: "Code Criptográficos", text: "Los 10.100 códigos Hashcod. Pulsa uno para generarlo; queda guardado y en el historial. El botón ⓘ abre su ficha técnica." },
    { sel: "", title: "¡Listo!", text: "Puedes repetir este recorrido cuando quieras desde Ayuda → Tour guiado." },
];
class TourOverlay extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { i: 0, rect: null };
        this.card = null;
        this.onKey = (e) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                this.props.onClose();
            }
            else if (e.key === "ArrowRight" || e.key === "Enter") {
                e.preventDefault();
                this.go(1);
            }
            else if (e.key === "ArrowLeft") {
                e.preventDefault();
                this.go(-1);
            }
        };
        this.measure = () => {
            var _a;
            const st = TOUR_STEPS[this.state.i];
            const el = st.sel ? document.querySelector(st.sel) : null;
            if (el) {
                (_a = el.scrollIntoView) === null || _a === void 0 ? void 0 : _a.call(el, { block: "nearest", inline: "center" });
                const r = el.getBoundingClientRect();
                this.setState({ rect: r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null });
            }
            else
                this.setState({ rect: null });
        };
    }
    componentDidMount() { window.addEventListener("keydown", this.onKey, true); window.addEventListener("resize", this.measure); this.measure(); setTimeout(() => { var _a; return (_a = this.card) === null || _a === void 0 ? void 0 : _a.focus(); }, 60); }
    componentWillUnmount() { window.removeEventListener("keydown", this.onKey, true); window.removeEventListener("resize", this.measure); }
    go(d) { const i = this.state.i + d; if (i < 0)
        return; if (i >= TOUR_STEPS.length) {
        this.props.onClose();
        return;
    } this.setState({ i }, () => { var _a; this.measure(); (_a = this.card) === null || _a === void 0 ? void 0 : _a.focus(); }); }
    render() {
        const s = this.state, st = TOUR_STEPS[s.i], r = s.rect;
        const pad = 6;
        const vw = window.innerWidth, vh = window.innerHeight;
        const cw = Math.min(340, vw - 32);
        let cx = vw / 2 - cw / 2, cy = vh / 2 - 90;
        if (r) {
            cy = r.y + r.h + pad + 12;
            if (cy + 200 > vh)
                cy = Math.max(16, r.y - pad - 12 - 200);
            cx = Math.min(Math.max(16, r.x + r.w / 2 - cw / 2), vw - cw - 16);
        }
        return h("div", { className: "tour-root", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-title" }, h("div", { className: "tour-shade" + (r ? "" : " full"), style: r ? { left: (r.x - pad) + "px", top: (r.y - pad) + "px", width: (r.w + 2 * pad) + "px", height: (r.h + 2 * pad) + "px" } : undefined }), h("div", { className: "tour-card", key: s.i, tabIndex: -1, ref: (el) => this.card = el, style: { left: cx + "px", top: cy + "px", width: cw + "px" } }, h("div", { className: "tour-step" }, `${s.i + 1} / ${TOUR_STEPS.length}`), h("h3", { id: "tour-title" }, st.title), h("p", null, st.text), h("div", { className: "tour-dots", "aria-hidden": "true" }, TOUR_STEPS.map((_, k) => h("i", { key: k, className: k === s.i ? "on" : k < s.i ? "done" : "" }))), h("div", { className: "tour-btns" }, h("button", { className: "tour-skip", onClick: () => this.props.onClose() }, s.i === TOUR_STEPS.length - 1 ? "Cerrar" : "Saltar"), h("div", { style: { display: "flex", gap: "6px" } }, s.i > 0 ? h("button", { className: "vs-btn", onClick: () => this.go(-1) }, "Anterior") : null, h("button", { className: "vs-btn primary", onClick: () => this.go(1) }, s.i === TOUR_STEPS.length - 1 ? "Empezar" : "Siguiente")))));
    }
}
