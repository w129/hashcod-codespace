"use strict";
var _a;
const h = React.createElement;
let hcCache = null;
let sessionToken = "";
// Modo web (dentro del admin de Hashcod): el servidor indica el prefijo público en <meta name="ocg-base">.
const OCG_BASE = (((_a = document.querySelector('meta[name="ocg-base"]')) === null || _a === void 0 ? void 0 : _a.content) || "").replace(/\/+$/, "");
const OCG_WEB = OCG_BASE !== "";
function ocgUrl(p) { return p.startsWith("/") && !p.startsWith("//") ? OCG_BASE + p : p; }
// En la web no se abre ninguna carpeta del servidor: los avisos lo dicen así.
function ocgMsg(t) { return OCG_WEB ? t.replace(/carpeta abierta con el archivo seleccionado/g, "descargado en tu equipo").replace(/carpeta abierta/g, "descargado en tu equipo").replace(/Carpeta abierta/g, "Descargado en tu equipo") : t; }
// En la web, «guardar» entrega el archivo al navegador: el servidor responde con __download.
function ocgDownload(u) { const a = document.createElement("a"); a.href = u; a.rel = "noopener"; a.download = ""; document.body.appendChild(a); a.click(); a.remove(); }
// Sesión de 24 h en el panel: el servidor entrega un pase al desbloquear (cmd/desktop/lock.go). Si el servidor se reinicia (un
// despliegue), cambia el token de sesión y vuelve a estar bloqueado: se recupera el token, se reanuda con el pase y se repite la
// petición, sin volver a pedir el code de acceso hasta que pasen 24 h.
const OCG_PASS_KEY = "ocg.resume";
function ocgSavePass(r) { if (!(r === null || r === void 0 ? void 0 : r.pass))
    return; try {
    localStorage.setItem(OCG_PASS_KEY, JSON.stringify({ pass: r.pass, until: r.passUntil }));
}
catch { } }
function ocgPass() { try {
    const v = JSON.parse(localStorage.getItem(OCG_PASS_KEY) || "null");
    if ((v === null || v === void 0 ? void 0 : v.pass) && Date.parse(v.until) > Date.now())
        return v.pass;
    localStorage.removeItem(OCG_PASS_KEY);
}
catch { } return ""; }
let ocgRecovering = null;
function ocgRecover() {
    return ocgRecovering || (ocgRecovering = (async () => {
        try {
            const s = await fetch(ocgUrl("/api/session"), { cache: "no-store" }).then(r => r.json());
            if (s === null || s === void 0 ? void 0 : s.token)
                sessionToken = s.token;
            const h = { "X-OpencriptG-Token": sessionToken, "Content-Type": "application/json" };
            const st = await fetch(ocgUrl("/api/lock/status"), { headers: h, cache: "no-store" }).then(r => r.json());
            if ((st === null || st === void 0 ? void 0 : st.stage) === "open")
                return true;
            const pass = ocgPass();
            if (!pass)
                return false;
            const r = await fetch(ocgUrl("/api/lock/resume"), { method: "POST", headers: h, body: JSON.stringify({ pass }), cache: "no-store" });
            if (!r.ok) {
                try {
                    localStorage.removeItem(OCG_PASS_KEY);
                }
                catch { }
            }
            return r.ok;
        }
        catch {
            return false;
        }
        finally {
            setTimeout(() => { ocgRecovering = null; }, 0);
        }
    })());
}
async function api(path, method = "GET", data, retried = false) {
    const headers = { "X-OpencriptG-Token": sessionToken };
    if (method === "POST")
        headers["Content-Type"] = "application/json";
    const r = await fetch(ocgUrl(path), { method, headers, body: data ? JSON.stringify(data) : undefined, cache: "no-store" });
    const value = await r.json().catch(() => ({}));
    if (!retried && !path.startsWith("/api/lock/") && (r.status === 423 || (r.status === 403 && value.error === "token de sesión inválido"))) {
        if (await ocgRecover())
            return api(path, method, data, true);
        if (r.status === 423) {
            location.reload();
            throw new Error("La sesión de OpencriptG terminó: vuelve a entrar con tu code de acceso");
        }
    }
    if (!r.ok)
        throw new Error(value.error || `HTTP ${r.status}`);
    if (value && typeof value.__download === "string")
        ocgDownload(value.__download);
    return value;
}
const svgPaths = {
    barcode: "M3 5v14M6 5v14M10 5v14M13 5v14M15 5v14M19 5v14M21 5v14", scan: "M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M3 12h18",
    camera: "M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Zm8 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", printer: "M7 9V3h10v6M7 17H4v-7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7h-3M7 14h10v7H7v-7Z",
    tag: "M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9Zm5-4.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z", upload: "M12 16V4m0 0-5 5m5-5 5 5M4 17v3h16v-3",
    file: "M6 3h9l5 5v13H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm9 0v6h6",
    files: "M15 3H5a2 2 0 0 0-2 2v12M9 7h10a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z",
    folder: "M3 7h6l2 2h10v11H3V7Z",
    search: "m21 21-4.35-4.35M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z", pen: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z", download: "M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3", send: "M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z",
    branch: "M6 3v12a4 4 0 0 0 4 4h5M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
    play: "m7 4 14 8-14 8V4Z", terminal: "M4 4h16v16H4V4Zm3 4 4 4-4 4m6 0h4", grid: "M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h7v7h-7v-7Z", flask: "M9 3h6m-5 0v6l-6 10a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3L14 9V3M8 16h8", shield: "M12 2 20 6v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6l8-4Zm-3 10 2 2 4-4", layers: "m12 2 9 5-9 5-9-5 9-5Zm-9 10 9 5 9-5M3 17l9 5 9-5", db: "M12 3c-5 0-9 2-9 4s4 4 9 4 9-2 9-4-4-4-9-4Zm-9 4v10c0 3 4 4 9 4s9-1 9-4V7m-18 5c0 3 4 4 9 4s9-1 9-4", lock: "M5 11h14v11H5V11Zm3 0V8a4 4 0 0 1 8 0v3m-4 5v2", key: "M8 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12Zm4-2 9 9m-3-3 2-2", plus: "M12 4v16M4 12h16", refresh: "M20 11a8 8 0 0 0-14-5L4 8m0-5v5h5M4 13a8 8 0 0 0 14 5l2-2m0 5v-5h-5", chevron: "m6 9 6 6 6-6", right: "m9 5 7 7-7 7", settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM4 12l2-1 .5-2-1-2 2-2 2 1 2-.5L12 3l2 2 2 .5 2-1 2 2-1 2 .5 2 2 1-2 2-.5 2 1 2-2 2-2-1-2 .5-2 2-2-2-2-.5-2 1-2-2 1-2-.5-2-2-2Z", copy: "M8 8h13v13H8V8ZM3 16V3h13", clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5v5l3 2", chart: "M4 20V12m5 8V4m5 16v-7m5 7V9M2 22h20", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9v-1c0-4 3-6 8-6s8 2 8 6v1", x: "M5 5l14 14M19 5 5 19", more: "M5 12h.01M12 12h.01M19 12h.01", save: "M4 3h14l3 3v15H4V3Zm3 0v7h10V3M7 21v-8h11v8", code: "m9 18-6-6 6-6m6 0 6 6-6 6", check: "M5 12l4 4L19 6", hash: "M10 3 7 21m10-18-3 18M4 9h16M3 15h16", spark: "m12 2 2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4L12 2Z", info: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 9v6m0-9h.01"
};
function ic(name, extra = "") { return h("svg", { className: "icon " + extra, viewBox: "0 0 24 24", role: "img", "aria-label": name }, h("path", { d: svgPaths[name] || svgPaths.info })); }
function iconButton(name, label, fn) { return h("button", { className: "icon-btn", title: label, "aria-label": label, onClick: fn }, ic(name, "small-icon")); }
const desktopShaderProps = { colorFront: [1, 1, 1, 1], colorBack: [0, 0, 0, 0], size: 2, speed: 1, scale: 0.6 };
const mobileShaderProps = { colorFront: [1, 1, 1, 1], colorBack: [0, 0, 0, 0], size: 2, speed: 0.85, scale: 0.52 };
const DITHER_FRAG = `precision highp float;
uniform vec2 u_resolution;uniform float u_pixelRatio;uniform float u_time;uniform float u_pxSize;uniform float u_scale;
uniform vec4 u_colorFront;uniform vec4 u_colorBack;
#define TWO_PI 6.28318530718
float bayer4(vec2 p){vec2 q=mod(floor(p),4.0);vec2 lo=mod(q,2.0);vec2 hi=floor(q/2.0);
  return (4.0*mod(2.0*lo.x+3.0*lo.y,4.0)+mod(2.0*hi.x+3.0*hi.y,4.0))/16.0;}
void main(){
  float t=.5*u_time;
  float px=u_pxSize*u_pixelRatio;
  vec2 pxUV=(gl_FragCoord.xy-.5*u_resolution)/px;
  vec2 cell=(floor(pxUV)+.5)*px;
  vec2 uv=cell/u_resolution;
  float box=min(u_resolution.x,u_resolution.y);
  uv*=u_resolution/box; uv/=u_scale;
  float l=length(uv);
  float angle=6.*atan(uv.y,uv.x)+4.*t;
  float offset=1./pow(max(l,1e-6),1.2)+angle/TWO_PI;
  float shape=mix(0.,fract(offset),smoothstep(0.,1.,pow(l,1.2)));
  float res=step(.5,shape+bayer4(pxUV)-.5);
  vec3 fg=u_colorFront.rgb*u_colorFront.a;float fo=u_colorFront.a*res;
  vec3 col=fg*res+u_colorBack.rgb*u_colorBack.a*(1.-fo);
  gl_FragColor=vec4(col,fo+u_colorBack.a*(1.-fo));
}`;
function cpuDither(ctx, w, hgt, ratio, time, p) {
    const px = Math.max(1, p.size * ratio), t = .5 * time, box = Math.min(w, hgt);
    ctx.clearRect(0, 0, w, hgt);
    const [r, g, b, a] = p.colorFront;
    ctx.fillStyle = `rgba(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0},${a})`;
    const cols = Math.ceil(w / px / 2) + 1, rows = Math.ceil(hgt / px / 2) + 1;
    for (let j = -rows; j < rows; j++)
        for (let i = -cols; i < cols; i++) {
            const x = (i + .5) * px / box / p.scale, y = (j + .5) * px / box / p.scale, l = Math.hypot(x, y);
            const off = 1 / Math.pow(Math.max(l, 1e-6), 1.2) + (6 * Math.atan2(y, x) + 4 * t) / (Math.PI * 2);
            const s = Math.pow(l, 1.2), mid = s >= 1 ? 1 : s * s * (3 - 2 * s), shape = mid * (off - Math.floor(off));
            const qi = ((i % 4) + 4) % 4, qj = ((j % 4) + 4) % 4;
            const by = (4 * ((2 * (qi & 1) + 3 * (qj & 1)) % 4) + ((2 * (qi >> 1) + 3 * (qj >> 1)) % 4)) / 16;
            if (shape + by - .5 >= .5)
                ctx.fillRect(w / 2 + i * px, hgt / 2 - (j + 1) * px, px, px);
        }
}
class DitheringShader extends React.Component {
    constructor() {
        super(...arguments);
        this.canvas = null;
        this.gl = null;
        this.program = null;
        this.buf = null;
        this.u = {};
        this.frame = 0;
        this.last = 0;
        this.elapsed = 0;
        this.stopped = false;
        this.visible = true;
        this.io = null;
        this.mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
        this.tick = (now) => {
            this.frame = 0;
            if (this.stopped)
                return;
            const dt = this.last ? Math.min(now - this.last, 64) : 0;
            this.last = now;
            if (!(this.mq && this.mq.matches))
                this.elapsed += dt / 1000 * this.props.shader.speed;
            this.draw();
            this.schedule();
        };
        this.schedule = () => { if (this.stopped || this.frame || document.hidden || !this.visible || (this.mq && this.mq.matches))
            return; this.frame = requestAnimationFrame(this.tick); };
        this.wake = () => { this.last = 0; this.draw(); this.schedule(); };
    }
    componentDidMount() {
        this.initGL();
        window.addEventListener('resize', this.wake);
        document.addEventListener('visibilitychange', this.wake);
        if (this.mq && this.mq.addEventListener)
            this.mq.addEventListener('change', this.wake);
        if ('IntersectionObserver' in window && this.canvas) {
            this.io = new IntersectionObserver(e => { this.visible = e[0].isIntersecting; this.wake(); });
            this.io.observe(this.canvas);
        }
        this.wake();
    }
    componentWillUnmount() {
        var _a;
        this.stopped = true;
        if (this.frame)
            cancelAnimationFrame(this.frame);
        (_a = this.io) === null || _a === void 0 ? void 0 : _a.disconnect();
        window.removeEventListener('resize', this.wake);
        document.removeEventListener('visibilitychange', this.wake);
        if (this.mq && this.mq.removeEventListener)
            this.mq.removeEventListener('change', this.wake);
        const gl = this.gl;
        if (gl) {
            if (this.buf)
                gl.deleteBuffer(this.buf);
            if (this.program)
                gl.deleteProgram(this.program);
        }
    }
    initGL() {
        const c = this.canvas;
        if (!c)
            return;
        const gl = (c.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true }) || c.getContext('experimental-webgl'));
        if (!gl)
            return;
        const sh = (type, src) => {
            const s = gl.createShader(type);
            if (!s)
                return null;
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                console.warn('OpencriptG shader:', gl.getShaderInfoLog(s));
                gl.deleteShader(s);
                return null;
            }
            return s;
        };
        const vs = sh(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'), fs = sh(gl.FRAGMENT_SHADER, DITHER_FRAG);
        if (!vs || !fs)
            return;
        const pr = gl.createProgram();
        if (!pr)
            return;
        gl.attachShader(pr, vs);
        gl.attachShader(pr, fs);
        gl.linkProgram(pr);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
            gl.deleteProgram(pr);
            return;
        }
        const buf = gl.createBuffer();
        gl.useProgram(pr);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(pr, 'a');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        for (const n of ['u_resolution', 'u_pixelRatio', 'u_time', 'u_pxSize', 'u_scale', 'u_colorFront', 'u_colorBack'])
            this.u[n] = gl.getUniformLocation(pr, n);
        this.gl = gl;
        this.program = pr;
        this.buf = buf;
    }
    draw() {
        const c = this.canvas;
        if (!c)
            return;
        const r = c.getBoundingClientRect();
        if (!r.width || !r.height)
            return;
        const p = this.props.shader;
        // Igual que ShaderMount de Paper: renderiza al menos a 2x para que la trama Bayer sea nítida.
        const ratio = Math.min(Math.max(window.devicePixelRatio || 1, 2), p.maxDpr || 3);
        const w = Math.round(r.width * ratio), hh = Math.round(r.height * ratio);
        if (c.width !== w || c.height !== hh) {
            c.width = w;
            c.height = hh;
        }
        const gl = this.gl;
        if (gl && this.program) {
            gl.viewport(0, 0, w, hh);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform2f(this.u.u_resolution, w, hh);
            gl.uniform1f(this.u.u_pixelRatio, ratio);
            gl.uniform1f(this.u.u_time, this.elapsed);
            gl.uniform1f(this.u.u_pxSize, p.size);
            gl.uniform1f(this.u.u_scale, p.scale);
            gl.uniform4fv(this.u.u_colorFront, p.colorFront);
            gl.uniform4fv(this.u.u_colorBack, p.colorBack);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            c.dataset.renderer = 'webgl';
        }
        else {
            const ctx = c.getContext('2d');
            if (ctx) {
                cpuDither(ctx, w, hh, ratio, this.elapsed, p);
                c.dataset.renderer = 'canvas2d';
            }
        }
    }
    render() { return h('canvas', { className: 'hero-dithering-canvas', ref: (el) => { this.canvas = el; }, 'aria-hidden': 'true' }); }
}
const realMark = (cls, alt) => h('img', { src: ocgUrl('/opencriptg-original.svg'), className: 'ocg-mark ' + cls, alt, draggable: false });
function HeroDitheringRoot(props) { return h('main', { className: 'hero hero-dithering-root', 'data-slot': 'hero-dithering-root', 'aria-label': 'OpencriptG — portada' }, h('h1', { className: 'sr-only' }, 'OpencriptG — The cryptography laboratory'), props.children); }
function HeroDitheringContainer(props) { return h('div', { className: 'hero-dithering-container', 'data-slot': 'hero-dithering-container' }, props.children); }
function HeroDitheringContent(props) { return h('section', { className: 'hero-copy', 'data-slot': 'hero-dithering-content' }, props.children); }
function HeroDitheringHeading() { return h('div', { className: 'hero-heading-wrap', 'data-slot': 'hero-dithering-heading-wrap' }, h('h2', { className: 'hero-title', 'data-slot': 'hero-dithering-heading' }, 'The cryptography', h('span', null, 'laboratory'))); }
function HeroDitheringDescription() { return h('div', { className: 'hero-description-wrap', 'data-slot': 'hero-dithering-description-wrap' }, h('p', { className: 'hero-description', 'data-slot': 'hero-dithering-description' }, 'A laboratory where, through advanced mathematics, the future of tokenizing your AI-generated creations is being built—providing you with enhanced security.')); }
function HeroDitheringActions(props) { return h('div', { className: 'hero-actions', 'data-slot': 'hero-dithering-cta-wrap' }, h('button', { type: 'button', className: 'hero-cta', 'data-slot': 'hero-dithering-cta', onClick: props.enter }, 'Log in to the software', ic('right', 'hero-cta-arrow'))); }
function HeroDitheringVisual() { return h('div', { className: 'hero-visual', 'data-slot': 'hero-dithering-visual' }, h('div', { className: 'hero-visual-disc', 'data-slot': 'hero-dithering-desktop' }, h(DitheringShader, { shader: desktopShaderProps }))); }
function HeroDitheringMobileVisual() { return h('div', { className: 'hero-mobile-visual', 'data-slot': 'hero-dithering-mobile', 'aria-hidden': 'true' }, h('div', { className: 'hero-mobile-fade' }), h(DitheringShader, { shader: mobileShaderProps })); }
// Solo se monta un canvas WebGL a la vez (escritorio o móvil) para no duplicar contextos GPU.
class ResponsiveVisual extends React.Component {
    constructor() {
        super(...arguments);
        this.mq = window.matchMedia("(min-width: 981px)");
        this.state = { wide: this.mq.matches };
        this.on = () => this.setState({ wide: this.mq.matches });
    }
    componentDidMount() { this.mq.addEventListener ? this.mq.addEventListener('change', this.on) : this.mq.addListener(this.on); }
    componentWillUnmount() { this.mq.removeEventListener ? this.mq.removeEventListener('change', this.on) : this.mq.removeListener(this.on); }
    render() { return this.state.wide ? this.props.desktop : this.props.mobile; }
}
function Landing(props) {
    return h(HeroDitheringRoot, null, h(HeroDitheringContainer, null, h(HeroDitheringContent, null, h('div', { className: 'hero-brand' }, realMark('brand-original', 'Icono OpencriptG'), h('span', { className: 'brand-words' }, h('span', { className: 'brand-name' }, 'OpencriptG'), h('span', { className: 'brand-by' }, 'by Hashcod'))), h(HeroDitheringHeading), h(HeroDitheringDescription), h(HeroDitheringActions, { enter: props.enter }), h('div', { className: 'hero-divider' }), h('div', { className: 'hero-credit' }, ic('layers'), h('span', { className: 'hero-credit-divider', 'aria-hidden': 'true' }), h('div', { className: 'hero-credit-text' }, 'Software created by Hashcod Codespace for ', h('span', { className: 'hero-mark' }, realMark('', 'Icono OpencriptG'), h('strong', null, 'OpencriptG')), ' to generate cryptographic code of the highest possible quality and validate it with independent engines in Go, Rust and Python', '.'))), h(ResponsiveVisual, { desktop: h(HeroDitheringVisual), mobile: null })), h(ResponsiveVisual, { desktop: null, mobile: h(HeroDitheringMobileVisual) }));
}
// Helpers del Visualizador: interpretan los .coffee del catálogo y de las plantillas.
function fmtSize(n) { return n < 1024 ? n + " B" : (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB"; }
function detectEncoding(v) {
    const s = v.trim();
    if (s.includes("\n"))
        return /^[A-Z0-9_.]+=/m.test(s) ? "Paquete clave=valor" : "Texto multilínea";
    if (/^[0-9a-f]+$/i.test(s))
        return `Hexadecimal · ${s.length * 4} bits`;
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(s) && s.length % 4 === 0)
        return `Base64 · ${Math.floor(s.length * 3 / 4) - (s.match(/=/g) || []).length} bytes`;
    if (/^[A-Za-z0-9_-]+$/.test(s))
        return "Base64url / alfanumérico";
    return "Texto";
}
function parseCoffeeCode(src) {
    var _a;
    const fields = {};
    let title = "", preset = "", generated = "";
    for (const line of src.split("\n")) {
        const c = /^#\s*(.*)$/.exec(line);
        if (c) {
            const t = c[1];
            if (!title && /^OpencriptG/.test(t))
                title = t.replace(/^OpencriptG\s*·\s*/, "");
            const p = /^OCG-PRESET:\s*(\S+)/.exec(t);
            if (p)
                preset = p[1];
            const g = /^Generado:\s*(\S+)/.exec(t);
            if (g)
                generated = g[1].replace("T", " ").replace(/\.\d+Z$/, " UTC");
            continue;
        }
        const m = /^\s{2}([A-Za-z_]\w*):\s*(".*")\s*$/.exec(line);
        if (m) {
            try {
                fields[m[1]] = JSON.parse(m[2].replace(/\\#\{/g, "#{"));
            }
            catch (e) {
                fields[m[1]] = m[2];
            }
        }
    }
    const value = (_a = fields.value) !== null && _a !== void 0 ? _a : null;
    const kv = [];
    if (value && value.includes("\n"))
        for (const l of value.split("\n")) {
            const k = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(l);
            if (k)
                kv.push([k[1], k[2]]);
        }
    // Si hay líneas que no son clave=valor (p. ej. un dibujo), se muestra el valor completo.
    const kvOnly = value !== null && kv.length >= 3 && value.split("\n").filter(l => l.trim()).every(l => /^[A-Z][A-Z0-9_]*=/.test(l) || /^HASHCOD\./.test(l));
    return { fields, value, kv: kvOnly ? kv : [], title, preset, generated, secret: /material secreto/.test(src) };
}
class App extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { view: "boot", lockStage: "locked", menu: "", cmd: "", logs: [], catalog: [], search: "", files: [], expanded: { "codes": true }, editorPath: "", editorText: "", editorDirty: false, tab: "Terminal", active: "files", lastStatus: "Workspace local", history: [], historyAt: 0, loading: false, backendMode: "Comprobando...", catOpen: {}, catLimit: {}, viewer: { open: false, sel: "", text: "", q: "", tab: "code", err: "", loading: false }, vault: "", eoc: "", dvc: "", cev: "", pull: false, iad: "", vb: false, tool: "", toolArg: null, notes: false, sess: "", sessName: "", tour: false, menuPos: null, cl: "" };
        this.consoleDiv = null;
        this.input = null;
        this.searchInput = null;
    }
    componentDidMount() { void this.bootstrap(); }
    async bootstrap() { try {
        const s = await fetch(ocgUrl("/api/session")).then(r => r.json());
        sessionToken = s.token;
        const lk = await api("/api/lock/status");
        if (lk.stage === "locked" && ocgPass() && await ocgRecover()) {
            this.setState({ view: "landing" });
            await this.loadAll();
            return;
        }
        if (lk.stage !== "open") {
            this.setState({ view: "lock", lockStage: lk.stage });
            return;
        }
        this.setState({ view: "landing" });
        await this.loadAll();
    }
    catch (err) {
        this.setState({ view: "landing", lastStatus: "Conexión no disponible: " + err.message });
    } }
    async loadAll() { try {
        const [cat, files, health] = await Promise.all([api("/api/catalog"), api("/api/files"), api("/api/health")]);
        this.setState({ catalog: cat.items || [], files: files.files || [], lastStatus: "Motor local conectado", backendMode: health.engine || "Go local" });
    }
    catch (err) {
        this.setState({ lastStatus: "Conexión no disponible: " + err.message });
    } }
    sessionSnapshot() { const st = this.state; return { v: 1, app: "OpencriptG", created: new Date().toISOString(), logs: st.logs.slice(-300), history: st.history.slice(-100), editorPath: st.editorPath, editorText: st.editorDirty ? st.editorText : "", editorDirty: st.editorDirty, expanded: st.expanded, search: st.search, tab: st.tab, catOpen: st.catOpen }; }
    applySession(d, name) { if (!d || d.app !== "OpencriptG") {
        this.setState({ lastStatus: "Ese archivo no es una sesión de OpencriptG" });
        return;
    } this.setState({ logs: Array.isArray(d.logs) ? d.logs : [], history: Array.isArray(d.history) ? d.history : [], historyAt: 0, expanded: d.expanded || { codes: true }, search: d.search || "", tab: d.tab || "Terminal", catOpen: d.catOpen || {}, sessName: name, editorPath: "", editorText: "", editorDirty: false, lastStatus: "Sesión «" + name + "» abierta" }, () => { if (d.editorPath) {
        if (d.editorDirty && d.editorText)
            this.setState({ editorPath: d.editorPath, editorText: d.editorText, editorDirty: true });
        else
            void this.openFile(d.editorPath);
    } }); }
    newSession() { const st = this.state; if ((st.logs.length || st.editorDirty) && !window.confirm("¿Empezar una sesión nueva? Se limpiará la consola" + (st.editorDirty ? " y se perderán los cambios sin guardar del editor" : "") + "."))
        return; this.setState({ logs: [], history: [], historyAt: 0, editorPath: "", editorText: "", editorDirty: false, search: "", sessName: "", lastStatus: "Sesión nueva" }); }
    async quickSaveSession() { if (!this.state.sessName) {
        this.setState({ sess: "save" });
        return;
    } try {
        await api("/api/sessions", "POST", { action: "save", name: this.state.sessName, data: this.sessionSnapshot() });
        this.setState({ lastStatus: "Sesión «" + this.state.sessName + "» guardada (cifrada)" });
        void this.refreshFiles();
    }
    catch (e) {
        this.setState({ lastStatus: "No se pudo guardar la sesión: " + ((e === null || e === void 0 ? void 0 : e.message) || e) });
    } }
    async refreshFiles() { try {
        const r = await api("/api/files");
        this.setState({ files: r.files || [] });
    }
    catch (err) {
        this.setState({ lastStatus: err.message });
    } }
    async run(raw) {
        const command = (raw !== null && raw !== void 0 ? raw : this.state.cmd).trim();
        if (!command)
            return;
        this.setState({ cmd: "", loading: true, history: [...this.state.history, command], historyAt: this.state.history.length + 1 });
        if (command === "clear" || command === "cls") {
            this.setState({ logs: [], loading: false });
            return;
        }
        {
            const vm = /^ocg\s+(?:view|ver)\b\s*(.*)$/i.exec(command);
            if (vm) {
                this.setState({ loading: false });
                this.openViewer(vm[1].trim() || undefined);
                return;
            }
        }
        const local = this.hcCommand(command);
        if (local !== null) {
            if (local)
                this.setState((st) => ({ logs: [...st.logs, { cmd: command, out: local, ok: !local.startsWith("✕") }].slice(-250), loading: false }));
            else
                this.setState({ loading: false });
            setTimeout(() => { var _a, _b; (_a = this.consoleDiv) === null || _a === void 0 ? void 0 : _a.scrollTo(0, this.consoleDiv.scrollHeight); (_b = this.input) === null || _b === void 0 ? void 0 : _b.focus(); }, 0);
            return;
        }
        try {
            const r = await api("/api/command", "POST", { command });
            const extra = /^(help|ayuda)$/i.test(command) ? "\n\nCatálogo Hashcod (10.100 códigos):\nocg codes                      Resumen por categoría\nocg codes <texto>              Buscar códigos\nocg code <id|HCV-00001|n>      Generar y guardar en codes/catalog/\nocg view [ruta]                Abrir el visualizador de códigos" : "";
            this.setState((st) => ({ logs: [...st.logs, { cmd: command, out: r.output + extra, ok: r.ok }].slice(-250), lastStatus: r.ok ? "Operación completada" : "Error de operación", loading: false }));
            if (r.changed)
                await this.refreshFiles();
            if (r.path && r.path.endsWith(".coffee"))
                await this.openFile(r.path);
        }
        catch (err) {
            this.setState((st) => ({ logs: [...st.logs, { cmd: command, out: err.message, ok: false }], loading: false, lastStatus: "Error de conexión" }));
        }
        setTimeout(() => { var _a, _b; (_a = this.consoleDiv) === null || _a === void 0 ? void 0 : _a.scrollTo(0, this.consoleDiv.scrollHeight); (_b = this.input) === null || _b === void 0 ? void 0 : _b.focus(); }, 0);
    }
    async openFile(path) { if (!path.endsWith(".coffee") && !path.endsWith(".json") && !path.endsWith(".md")) {
        this.setState({ lastStatus: "Archivo no editable en este prototipo" });
        return;
    } try {
        const r = await api("/api/read?path=" + encodeURIComponent(path));
        this.setState({ editorPath: path, editorText: r.text, editorDirty: false });
    }
    catch (err) {
        this.setState({ lastStatus: err.message });
    } }
    async saveEditor() { if (!this.state.editorPath)
        return; try {
        const r = await api("/api/save", "POST", { path: this.state.editorPath, text: this.state.editorText });
        this.setState({ editorDirty: false, lastStatus: r.external ? "Guardado (también en la carpeta de salida)" : "Archivo guardado" });
        await this.refreshFiles();
    }
    catch (err) {
        this.setState({ lastStatus: err.message });
    } }
    doAction(id) { var _a; this.setState({ menu: "" }); switch (id) {
        case "cev-key":
        case "cev-cipher":
        case "cev-basis":
        case "cev-geometry":
        case "cev-spectrum":
        case "cev-statistics":
        case "cev-verify":
            this.setState({ cev: id.slice(4) });
            break;
        case "dvc-construct":
        case "dvc-analysis":
        case "dvc-fingerprint":
        case "dvc-consistency":
            this.setState({ dvc: id.slice(4) });
            break;
        case "eoc-logic":
            this.setState({ eoc: "logic" });
            break;
        case "eoc-bits":
            this.setState({ eoc: "bits" });
            break;
        case "eoc-matrix":
            this.setState({ eoc: "matrix" });
            break;
        case "vault-encrypt":
            this.setState({ vault: "encrypt" });
            break;
        case "vault-blank":
            this.setState({ vault: "blank" });
            break;
        case "vault-name":
            this.setState({ vault: "name" });
            break;
        case "new":
            void this.run("ocg gen sha256 example_" + String(Date.now()).slice(-5));
            break;
        case "token":
            void this.run("ocg gen token token_" + String(Date.now()).slice(-5));
            break;
        case "save":
            void this.saveEditor();
            break;
        case "copy":
            (_a = navigator.clipboard) === null || _a === void 0 ? void 0 : _a.writeText(this.state.logs.slice(-1).map((x) => x.out).join("\n"));
            break;
        case "clear":
            this.setState({ logs: [] });
            break;
        case "count":
            if (this.state.editorPath)
                void this.run("ocg count " + this.state.editorPath);
            else
                this.setState({ lastStatus: "Selecciona un archivo para contarlo" });
            break;
        case "iad-ed":
        case "iad-calc":
        case "iad-attack":
            this.setState({ iad: id.slice(4) });
            break;
        case "vb":
            this.setState({ vb: true });
            break;
        case "docs":
            this.setState({ docs: true });
            break;
        case "sheets":
            this.setState({ sheets: true });
            break;
        case "meet":
            this.setState({ meet: true });
            break;
        case "conv":
            this.setState({ conv: true });
            break;
        case "pdf":
            this.setState({ pdf: true });
            break;
        case "psot":
            this.setState({ psot: true });
            break;
        case "consigna":
            this.setState({ consigna: true });
            break;
        case "avisos":
            this.setState({ avisos: true });
            break;
        case "mrn":
            this.setState({ mrn: true });
            break;
        case "word":
            this.setState({ word: true });
            break;
        case "lb-new":
            this.setState({ lbl: {} });
            break;
        case "lb-scan":
            this.setState({ scan: true });
            break;
        case "cl-scene":
        case "cl-prompt":
        case "cl-design":
        case "cl-reference":
        case "cl-verify":
            this.setState({ cl: id.slice(3) });
            break;
        case "tool-info":
        case "tool-batch":
        case "tool-history":
        case "tool-qr":
        case "tool-db":
            this.setState({ tool: id.slice(5), toolArg: null });
            break;
        case "tool-notes":
            this.setState({ notes: true });
            break;
        case "sess-new":
            this.newSession();
            break;
        case "sess-open":
            this.setState({ sess: "open" });
            break;
        case "sess-save":
            void this.quickSaveSession();
            break;
        case "sess-saveas":
            this.setState({ sess: "save" });
            break;
        case "tour":
            this.setState({ tour: true });
            break;
        case "pull-inyec":
        case "vars":
            this.setState({ pull: true });
            break;
        case "varslist":
            void this.run("ocg variables list");
            break;
        default: void this.run(id);
    } }
    inputKey(evt) { if (evt.key === "Enter") {
        evt.preventDefault();
        void this.run();
    } if (evt.key === "ArrowUp") {
        evt.preventDefault();
        const n = Math.max(0, this.state.historyAt - 1);
        this.setState({ historyAt: n, cmd: this.state.history[n] || "" });
    } if (evt.key === "ArrowDown") {
        evt.preventDefault();
        const n = Math.min(this.state.history.length, this.state.historyAt + 1);
        this.setState({ historyAt: n, cmd: this.state.history[n] || "" });
    } }
    groupMenu(label, icon, entries) { const isOn = this.state.menu === label; return h("div", { className: "menu-group", key: label }, h("button", { className: "menu-trigger" + (isOn ? " on" : ""), "data-tour": label, "aria-expanded": isOn, "aria-haspopup": "menu", onClick: (evt) => { if (evt.currentTarget.dataset.dragged === "1")
            return; if (label === "Documentos" && !isOn)
            wcWarm(); const r = evt.currentTarget.getBoundingClientRect(); this.setState({ menu: isOn ? "" : label, menuPos: { left: Math.max(8, Math.min(r.left, window.innerWidth - 260)), top: r.bottom + 4 } }); } }, ic(icon, "small-icon"), h("span", null, label), ic("chevron", "small-icon")), isOn ? ReactDOM.createPortal(h("div", { className: "menu-popup", role: "menu", onClick: (evt) => evt.stopPropagation(), style: this.state.menuPos ? { position: "fixed", left: this.state.menuPos.left + "px", top: this.state.menuPos.top + "px" } : undefined }, entries.map((it) => h("button", { key: it.label, role: "menuitem", onClick: () => this.doAction(it.action) }, ic("right", "small-icon"), h("span", { className: "menu-item-l" }, it.label, it.hint ? h("small", null, it.hint) : null)))), document.body) : null); }
    selectNav(name) { var _a, _b, _c; this.setState({ active: name }); switch (name) {
        case "search":
            (_a = this.searchInput) === null || _a === void 0 ? void 0 : _a.focus();
            break;
        case "files":
            void this.refreshFiles();
            break;
        case "branch":
            this.openViewer();
            break;
        case "run":
            void this.run("ocg test");
            break;
        case "terminal":
            (_b = this.input) === null || _b === void 0 ? void 0 : _b.focus();
            break;
        case "catalog":
            (_c = this.searchInput) === null || _c === void 0 ? void 0 : _c.focus();
            break;
        case "keys":
            void this.run("ocg keygen ed25519");
            break;
        case "verify":
            void this.run("ocg test");
            break;
        case "settings":
            void this.run("status");
            break;
        default: break;
    } }
    renderTree() { const byParent = {}; for (const f of this.state.files) {
        const idx = f.path.lastIndexOf("/");
        const parent = idx < 0 ? "" : f.path.slice(0, idx);
        (byParent[parent] || (byParent[parent] = [])).push(f);
    } const render = (parent, depth) => { const f = (byParent[parent] || []).slice().sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)); const rows = []; for (const x of f) {
        const expanded = !!this.state.expanded[x.path];
        const selected = this.state.editorPath === x.path;
        rows.push(h("button", { key: x.path, className: "tree-row" + (selected ? " selected" : ""), style: { paddingLeft: (depth * 14 + 6) + "px" }, title: x.path, onClick: () => x.dir ? this.setState((st) => ({ expanded: { ...st.expanded, [x.path]: !expanded } })) : void this.openFile(x.path) }, x.dir ? ic(expanded ? "chevron" : "right", "tree-chevron") : h("span", { className: "tree-chevron" }), ic(x.dir ? "folder" : "file"), h("span", { className: "truncate" }, x.name)));
        if (x.dir && expanded)
            rows.push(...render(x.path, depth + 1));
    } return rows; }; return h("div", { className: "explorer-list" }, h("button", { className: "tree-row tree-root" }, ic("chevron", "tree-chevron"), ic("folder"), "OpencriptG"), ...render("", 1)); }
    // ── Catálogo Hashcod de 10,100 códigos (opencryptg/data de w129/hashcod-codespace) ──
    // Se carga offline desde /ocg/catalog.js y /ocg/generators.js; la generación usa Web Crypto
    // (CSPRNG del sistema) dentro de esta ventana local y el resultado se guarda como .coffee.
    hcIndex() {
        if (hcCache)
            return hcCache;
        const out = [];
        const cats = Array.isArray(window.OCG_CATALOG) ? window.OCG_CATALOG : [];
        for (const c of cats)
            for (const t of (c.types || [])) {
                const label = String(t.originalLabel || t.label || t.id), variant = String(t.hashcodVariant || "");
                out.push({ id: String(t.id), label, variant, cat: String(c.id), catLabel: String(c.label), std: String(t.std || ""), engine: String(t.engine || ""), entropy: String(t.entropy || ""), about: typeof aboutEs === "function" ? aboutEs(String(t.about || "")) : String(t.about || ""),
                    hay: (label + " " + t.id + " " + variant + " " + (t.std || "") + " " + (t.badge || "") + " " + c.label).toLowerCase() });
            }
        hcCache = out;
        return out;
    }
    hcFind(q) {
        const k = q.trim().toLowerCase();
        if (!k)
            return undefined;
        const all = this.hcIndex();
        const n = /^(?:hcv-)?0*(\d{1,5})$/.exec(k);
        if (n) {
            const i = Number(n[1]);
            if (i >= 1 && i <= all.length)
                return all[i - 1];
        }
        return all.find(x => x.id.toLowerCase() === k);
    }
    async hcGenerate(it) {
        var _a;
        const gen = window.OCG_GEN;
        if (!gen || !((_a = window.crypto) === null || _a === void 0 ? void 0 : _a.subtle)) {
            this.setState((st) => ({ logs: [...st.logs, { cmd: "ocg code " + it.id, out: "✕ Motor del catálogo no disponible (Web Crypto requiere 127.0.0.1).", ok: false }] }));
            return;
        }
        this.setState({ loading: true, lastStatus: "Generando " + it.variant + "..." });
        try {
            const value = String(await gen.generate(it.id, 32, {}));
            void api("/api/history", "POST", { action: "add", items: [{ tool: "Catálogo", type: it.id, label: it.label, variant: it.variant, value }] }).catch(() => { });
            const path = `codes/catalog/${it.cat}/${it.id}.coffee`;
            const lit = JSON.stringify(value).replace(/#\{/g, "\\#{");
            const text = [`# OpencriptG · ${it.variant} — ${it.label}`, `# Categoría: ${it.catLabel} · Estándar: ${it.std || "—"}`, `# Motor: ${it.engine || "—"} · Entropía: ${it.entropy || "—"}`,
                `# Generado: ${new Date().toISOString()} con el motor Hashcod Codespace (Web Crypto CSPRNG, local).`, `# Contiene material secreto: no lo compartas ni lo subas a repositorios.`, "",
                "module.exports =", `  id: ${JSON.stringify(it.id)}`, `  variant: ${JSON.stringify(it.variant)}`, `  name: ${JSON.stringify(it.label).replace(/#\{/g, "\\#{")}`, `  category: ${JSON.stringify(it.catLabel)}`,
                `  standard: ${JSON.stringify(it.std).replace(/#\{/g, "\\#{")}`, `  value: ${lit}`, ""].join("\n");
            let saved = "";
            let external = "", exportErr = "";
            if (text.length <= 256 * 1024) {
                try {
                    const r = await api("/api/save", "POST", { path, text, generated: true });
                    saved = path;
                    external = r.external || "";
                }
                catch (e) {
                    saved = "";
                    exportErr = (e === null || e === void 0 ? void 0 : e.message) || "";
                }
            }
            const shown = value.length > 4000 ? value.slice(0, 4000) + "\n… (" + value.length + " caracteres; completo en el archivo)" : value;
            this.setState((st) => ({ logs: [...st.logs, { cmd: "ocg code " + it.id, out: `${it.variant} · ${it.label}\n${shown}` + (saved ? `\n✓ Guardado en ${saved}` : exportErr ? `\n✕ No se guardó: ${exportErr}` : "\n(no se guardó: excede 256 KiB)") + (external ? `\n✓ Guardado también en ${external}` : ""), ok: true }].slice(-250),
                loading: false, lastStatus: it.variant + " generado" }));
            if (saved) {
                await this.refreshFiles();
                this.setState((st) => ({ expanded: { ...st.expanded, "codes/catalog": true, ["codes/catalog/" + it.cat]: true } }));
                await this.openFile(saved);
            }
        }
        catch (e) {
            this.setState((st) => ({ logs: [...st.logs, { cmd: "ocg code " + it.id, out: "✕ " + ((e === null || e === void 0 ? void 0 : e.message) || e), ok: false }], loading: false, lastStatus: "Error de generación" }));
        }
        setTimeout(() => { var _a; return (_a = this.consoleDiv) === null || _a === void 0 ? void 0 : _a.scrollTo(0, this.consoleDiv.scrollHeight); }, 0);
    }
    hcCommand(command) {
        const m = /^ocg\s+(codes?|catalogo|catálogo)\b\s*(.*)$/i.exec(command);
        if (!m)
            return null;
        const verb = m[1].toLowerCase(), arg = m[2].trim(), all = this.hcIndex();
        if (verb === "code") {
            const it = this.hcFind(arg);
            if (!arg)
                return "uso: ocg code <id | HCV-00001 | número 1-10100>";
            if (!it)
                return `✕ No existe el código "${arg}". Busca con: ocg codes <texto>`;
            void this.hcGenerate(it);
            return "";
        }
        if (!arg) {
            const by = new Map();
            all.forEach(x => by.set(x.catLabel, (by.get(x.catLabel) || 0) + 1));
            return `Catálogo Hashcod: ${all.length.toLocaleString("es")} códigos operativos\n` + [...by].map(([k, v]) => `  ${String(v).padStart(5)}  ${k}`).join("\n") + "\nGenerar: ocg code <id|HCV-n>  ·  Buscar: ocg codes <texto>";
        }
        const q = arg.toLowerCase(), hits = all.filter(x => x.hay.includes(q));
        return `${hits.length} resultado(s) para "${arg}"` + (hits.length ? "\n" + hits.slice(0, 25).map(x => `  ${x.variant}  ${x.id.padEnd(22)} ${x.label}`).join("\n") + (hits.length > 25 ? `\n  … y ${hits.length - 25} más (afina la búsqueda o usa el panel)` : "") : "");
    }
    // ── Visualizador de códigos criptográficos (.coffee del Explorador) ──
    openViewer(path) {
        var _a, _b, _c;
        const files = this.state.files.filter(f => !f.dir && f.path.endsWith(".coffee"));
        const sel = path || ((_a = this.state.viewer) === null || _a === void 0 ? void 0 : _a.sel) || this.state.editorPath || ((_c = (_b = files[0]) === null || _b === void 0 ? void 0 : _b.path) !== null && _c !== void 0 ? _c : "");
        this.setState({ viewer: { open: true, sel: "", text: "", q: "", tab: "code", err: "", loading: false }, active: "branch" }, () => { if (sel)
            void this.viewerSelect(sel); });
        void this.refreshFiles();
        setTimeout(() => { var _a; return (_a = document.querySelector(".viewer-window")) === null || _a === void 0 ? void 0 : _a.focus(); }, 0);
    }
    closeViewer() { this.setState((st) => ({ viewer: { ...st.viewer, open: false }, active: "files" })); }
    async viewerSelect(path) {
        this.setState((st) => ({ viewer: { ...st.viewer, sel: path, loading: true, err: "" } }));
        try {
            const r = await api("/api/read?path=" + encodeURIComponent(path));
            this.setState((st) => { var _a; return ({ viewer: { ...st.viewer, sel: path, text: String((_a = r.text) !== null && _a !== void 0 ? _a : ""), loading: false } }); });
        }
        catch (e) {
            this.setState((st) => ({ viewer: { ...st.viewer, sel: path, text: "", loading: false, err: (e === null || e === void 0 ? void 0 : e.message) || "No se pudo leer el archivo" } }));
        }
    }
    viewerKey(evt, list) {
        var _a;
        if (evt.key === "Escape") {
            evt.preventDefault();
            this.closeViewer();
            return;
        }
        if (evt.key !== "ArrowDown" && evt.key !== "ArrowUp")
            return;
        if (((_a = evt.target) === null || _a === void 0 ? void 0 : _a.tagName) === "TEXTAREA")
            return;
        evt.preventDefault();
        const i = list.findIndex(f => f.path === this.state.viewer.sel);
        const n = list[Math.max(0, Math.min(list.length - 1, i + (evt.key === "ArrowDown" ? 1 : -1)))];
        if (n && n.path !== this.state.viewer.sel) {
            void this.viewerSelect(n.path);
            setTimeout(() => { var _a; return (_a = document.querySelector(".viewer-file.on")) === null || _a === void 0 ? void 0 : _a.scrollIntoView({ block: "nearest" }); }, 0);
        }
    }
    renderViewer() {
        const v = this.state.viewer;
        if (!(v === null || v === void 0 ? void 0 : v.open))
            return null;
        const all = this.state.files.filter(f => !f.dir && f.path.endsWith(".coffee"));
        const q = v.q.trim().toLowerCase();
        const list = q ? all.filter(f => f.path.toLowerCase().includes(q)) : all;
        const groups = new Map();
        for (const f of list) {
            const dir = f.path.split("/").slice(0, -1).join("/") || ".";
            if (!groups.has(dir))
                groups.set(dir, []);
            groups.get(dir).push(f);
        }
        const info = parseCoffeeCode(v.text);
        const copy = (s, msg) => { var _a; (_a = navigator.clipboard) === null || _a === void 0 ? void 0 : _a.writeText(s).then(() => this.setState({ lastStatus: msg }), () => this.setState({ lastStatus: "No se pudo copiar" })); };
        const name = v.sel.split("/").pop() || "";
        let body;
        if (!all.length)
            body = h("div", { className: "viewer-empty" }, ic("files"), h("strong", null, "Todavía no hay códigos en el Explorador"), h("span", null, "Genera uno desde «Code Criptográficos» o con ", h("code", null, "ocg code aes256"), "."));
        else if (!v.sel)
            body = h("div", { className: "viewer-empty" }, ic("file"), h("strong", null, "Selecciona un código"), h("span", null, "Usa la lista de la izquierda o las flechas ↑ ↓."));
        else if (v.loading && !v.text)
            body = h("div", { className: "viewer-empty" }, h("span", { className: "viewer-spinner", "aria-hidden": "true" }), h("span", null, "Cargando…"));
        else if (v.err)
            body = h("div", { className: "viewer-empty error" }, ic("info"), h("strong", null, "No se pudo abrir"), h("span", null, v.err));
        else {
            const meta = [["Variante", info.fields.variant], ["Id", info.fields.id], ["Categoría", info.fields.category], ["Estándar", info.fields.standard], ["Preset", info.preset], ["Generado", info.generated]].filter(x => x[1]);
            const valueView = info.value === null ? null : info.kv.length >= 3 ? h("div", { className: "viewer-kv" }, info.kv.map(([k, val], i) => h("div", { className: "viewer-kv-row", key: i }, h("span", null, k), h("code", null, val)))) : h("pre", { className: "viewer-value" }, info.value);
            body = h("div", { className: "viewer-detail" }, h("div", { className: "viewer-title" }, h("div", { style: { minWidth: 0 } }, h("h3", { className: "truncate" }, info.fields.name || info.title || name), h("p", { className: "truncate" }, v.sel)), h("div", { className: "viewer-actions" }, info.value !== null ? h("button", { className: "viewer-btn primary", onClick: () => copy(info.value, "Valor copiado") }, ic("copy", "small-icon"), "Copiar valor") : null, h("button", { className: "viewer-btn", onClick: () => copy(v.text, "Código fuente copiado") }, ic("code", "small-icon"), "Copiar fuente"), h("button", { className: "viewer-btn", onClick: () => { void this.openFile(v.sel); this.closeViewer(); } }, ic("file", "small-icon"), "Abrir en editor"), info.fields.id ? h("button", { className: "viewer-btn", onClick: () => { this.closeViewer(); this.setState({ tool: "info", toolArg: { id: info.fields.id } }); } }, ic("info", "small-icon"), "Información técnica") : null)), meta.length ? h("div", { className: "viewer-meta" }, meta.map(([k, val]) => h("div", { key: k }, h("span", null, k), h("strong", { title: val }, val)))) : null, info.value !== null ? h("div", { className: "viewer-stats" }, h("span", null, `${info.value.length.toLocaleString("es")} caracteres`), h("span", null, `${info.value.split("\n").length} línea(s)`), h("span", null, detectEncoding(info.value))) : null, info.value === null ? null : h("div", { className: "viewer-tabs", role: "tablist" }, [["code", "Código"], ["source", "Fuente CoffeeScript"]].map(([id, label]) => h("button", { key: id, role: "tab", "aria-selected": v.tab === id, className: "viewer-tab" + (v.tab === id ? " on" : ""), onClick: () => this.setState((st) => ({ viewer: { ...st.viewer, tab: id } })) }, label))), v.tab === "code" && valueView ? valueView : h("pre", { className: "viewer-source" }, v.text.split("\n").map((l, i) => h("div", { key: i }, h("span", { className: "ln" }, String(i + 1)), l || " "))), info.secret ? h("div", { className: "viewer-warn" }, ic("shield", "small-icon"), "Contiene material secreto: no lo compartas ni lo subas a repositorios.") : null);
        }
        return h("div", { className: "viewer-backdrop", onMouseDown: (evt) => { if (evt.target === evt.currentTarget)
                this.closeViewer(); } }, h("section", { className: "viewer-window", role: "dialog", "aria-modal": "true", "aria-label": "Visualizador de códigos criptográficos", onKeyDown: (evt) => this.viewerKey(evt, list), tabIndex: -1 }, h("header", { className: "viewer-head" }, h("span", { className: "viewer-head-title" }, ic("branch"), "Visualizador de códigos"), h("span", { className: "viewer-count" }, `${all.length.toLocaleString("es")} archivo(s)`), h("div", { style: { marginLeft: "auto", display: "flex", gap: "4px" } }, iconButton("refresh", "Actualizar lista", () => void this.refreshFiles()), iconButton("x", "Cerrar (Esc)", () => this.closeViewer()))), h("div", { className: "viewer-body" }, h("aside", { className: "viewer-list" }, h("div", { className: "viewer-search" }, ic("search", "small-icon"), h("input", { placeholder: "Filtrar archivos…", value: v.q, "aria-label": "Filtrar archivos", onChange: (evt) => { const q = evt.target.value; this.setState((st) => ({ viewer: { ...st.viewer, q } })); } })), h("div", { className: "viewer-files" }, all.length && !list.length ? h("div", { className: "viewer-nores" }, "Sin coincidencias") : null, ...[...groups].map(([dir, fs]) => h("div", { key: dir, className: "viewer-group" }, h("div", { className: "viewer-dir" }, ic("folder", "small-icon"), h("span", { className: "truncate" }, dir.replace(/^codes\/?/, "") || "codes")), fs.map(f => h("button", { key: f.path, className: "viewer-file" + (f.path === v.sel ? " on" : ""), title: f.path, onClick: () => void this.viewerSelect(f.path) }, ic("file", "small-icon"), h("span", { className: "truncate" }, f.name), h("small", null, fmtSize(f.size)))))))), h("main", { className: "viewer-main" }, body))));
    }
    renderCatalog() {
        const all = this.hcIndex(), q = this.state.search.trim().toLowerCase();
        const hits = q ? all.filter(x => x.hay.includes(q)) : all;
        const groups = new Map();
        for (const x of hits) {
            let g = groups.get(x.cat);
            if (!g) {
                g = { label: x.catLabel, items: [] };
                groups.set(x.cat, g);
            }
            g.items.push(x);
        }
        const local = this.state.catalog.filter(i => !q || (i.name + " " + i.category + " " + i.id).toLowerCase().includes(q));
        const STEP = 60;
        const contents = [];
        groups.forEach((g, cat) => {
            const open = q ? true : !!this.state.catOpen[cat];
            const limit = this.state.catLimit[cat] || STEP;
            contents.push(h("div", { key: cat, className: "cat-group" }, h("button", { className: "catalog-label cat-toggle" + (open ? " open" : ""), "aria-expanded": open, onClick: () => this.setState((st) => ({ catOpen: { ...st.catOpen, [cat]: !open } })) }, ic(open ? "chevron" : "right", "small-icon"), h("span", { className: "truncate" }, g.label), h("span", { className: "cat-count" }, g.items.length.toLocaleString("es"))), open ? g.items.slice(0, limit).map(it => h("button", { className: "cat-row", key: it.id, title: it.about || it.label, disabled: this.state.loading, onClick: () => void this.hcGenerate(it) }, h("span", { className: "cat-icon" }, ic(cat === "hashes" ? "hash" : cat === "asymmetric" || it.id.includes("ed25519") ? "shield" : cat === "symmetric" ? "lock" : "code")), h("span", { style: { flex: 1, minWidth: 0 } }, h("strong", { className: "truncate" }, it.label), h("small", { className: "truncate" }, it.variant + (it.std ? " · " + it.std : ""))), h("span", { className: "cat-state" }, "Listo"))) : null, open && g.items.length > limit ? h("button", { className: "cat-more", onClick: () => this.setState((st) => ({ catLimit: { ...st.catLimit, [cat]: limit + STEP * 5 } })) }, `Mostrar más (${(g.items.length - limit).toLocaleString("es")} restantes)`) : null));
        });
        if (local.length)
            contents.push(h("div", { key: "__local", className: "cat-group" }, h("button", { className: "catalog-label cat-toggle" + (q || this.state.catOpen.__local ? " open" : ""), onClick: () => this.setState((st) => ({ catOpen: { ...st.catOpen, __local: !st.catOpen.__local } })) }, ic(q || this.state.catOpen.__local ? "chevron" : "right", "small-icon"), h("span", { className: "truncate" }, "Plantillas ejecutables del motor local"), h("span", { className: "cat-count" }, String(local.length))), (q || this.state.catOpen.__local) ? local.map((it) => h("button", { className: "cat-row", key: "l_" + it.id, title: it.description, onClick: () => void this.run("ocg gen " + it.id + " " + it.id.replace(/-/g, "_") + "_" + String(Date.now()).slice(-5)) }, h("span", { className: "cat-icon" }, ic("terminal")), h("span", { style: { flex: 1, minWidth: 0 } }, h("strong", { className: "truncate" }, it.name), h("small", { className: "truncate" }, it.description)), h("span", { className: "cat-state" + (it.status !== "ready" ? " pending" : "") }, it.status === "ready" ? "Listo" : "Pendiente"))) : null));
        const empty = !all.length ? "No se pudo cargar el catálogo Hashcod (web/ocg/catalog.js)." : (!hits.length && !local.length ? `Sin resultados para "${this.state.search}".` : "");
        return h("aside", { className: "right-panel" }, h("div", { className: "right-head" }, h("strong", null, "Code Criptográficos"), h("div", { style: { display: "flex", gap: "2px" } }, iconButton("info", "Información técnica de los códigos", () => this.setState({ tool: "info", toolArg: { q: this.state.search } })), iconButton("layers", "Generador por lotes", () => this.setState({ tool: "batch", toolArg: null })), iconButton("more", "Resumen del catálogo", () => void this.run("ocg codes")))), h("div", { className: "right-search" }, ic("search", "small-icon"), h("input", { placeholder: "Buscar en 10.100 códigos...", value: this.state.search, ref: (el) => this.searchInput = el, onChange: (evt) => this.setState({ search: evt.target.value }), "aria-label": "Buscar código" }), this.state.search ? h("button", { className: "search-clear", title: "Limpiar búsqueda", "aria-label": "Limpiar búsqueda", onClick: () => this.setState({ search: "" }) }, ic("x", "small-icon")) : null), h("div", { className: "cat-info" }, q ? `${hits.length.toLocaleString("es")} de ${all.length.toLocaleString("es")} códigos` : `${all.length.toLocaleString("es")} códigos Hashcod operativos · ${groups.size} categorías. Pulsa uno para generarlo y guardarlo como .coffee.`), h("div", { className: "catalog-list" }, empty ? h("div", { className: "cat-empty" }, empty) : null, ...contents), h("div", { className: "right-foot" }, "Generación local con Web Crypto (CSPRNG). Nada sale de tu equipo."));
    }
    renderRail() { const actions = [[["files", "files", "Explorador"], ["search", "search", "Buscar en catálogo"], ["branch", "branch", "Visualizador de códigos"], ["run", "play", "Ejecutar autopruebas"], ["terminal", "terminal", "Terminal"], ["catalog", "grid", "Catálogo"], ["verify", "shield", "Verificación"], ["keys", "key", "Generar claves Ed25519"], ["settings", "settings", "Configuración"]], [["info", "info", "Acerca de"]]]; return h("nav", { className: "rail", "aria-label": "Herramientas" }, ...actions.map((group, i) => h("div", { className: "rail-stack", key: i }, group.map(([name, icon, label]) => h("button", { key: name, title: label, "aria-label": label, className: this.state.active === name ? "active" : "", onClick: () => name === "info" ? this.setState({ view: "landing" }) : this.selectNav(name) }, ic(icon)))))); }
    renderStatus() { const chip = (icon, text, action) => h("button", { className: "status-chip", key: text, title: text, onClick: () => action ? this.doAction(action) : void 0 }, ic(icon), h("span", { className: "status-text" }, text)); return h("footer", { className: "statusbar" }, h("div", { className: "status-left" }, chip("branch", "main", "status"), chip("refresh", "Sync local", "status"), chip("code", "CoffeeScript", "ocg catalog"), chip("play", "Ejecutar", "ocg test"), chip("flask", "Probar", "ocg test"), chip("shield", "Verificar", "ocg test"), chip("key", "Claves", "ocg keygen ed25519")), h("div", { className: "status-right" }, h("div", { className: "status-msg", role: "status", "aria-live": "polite" }, chip("info", this.state.lastStatus)), chip("check", "UTF-8"), chip("terminal", this.state.backendMode.includes("Kotlin/JVM") ? "Kotlin + Go" : "Go local", "status"))); }
    renderIde() { var _a, _b; if (PSOT_DEEP && OCG_WEB) {
        PSOT_DEEP = false;
        setTimeout(() => this.setState({ psot: true }), 0);
    } return h("div", { className: "ide", onClick: () => { if (this.state.menu)
            this.setState({ menu: "" }); } }, h("header", { className: "topbar", onClick: (evt) => evt.stopPropagation() }, h("div", { className: "topbar-left" }, h("div", { className: "topbrand" }, h("img", { src: ocgUrl("/opencriptg-mark.png"), alt: "Icono original OpencriptG" }), h("span", { className: "brand-words" }, h("span", { className: "brand-name" }, "OpencriptG"), h("span", { className: "brand-by" }, "by Hashcod"))), h(MenuStrip, { onScroll: () => { if (!this.state.menu)
            return; const t = document.querySelector(".menu-trigger.on"), n = document.querySelector(".menu-scroll"); if (!t || !n) {
            this.setState({ menu: "" });
            return;
        } const r = t.getBoundingClientRect(), q = n.getBoundingClientRect(); if (r.right < q.left || r.left > q.right) {
            this.setState({ menu: "" });
            return;
        } this.setState({ menuPos: { left: Math.max(8, Math.min(r.left, window.innerWidth - 260)), top: r.bottom + 4 } }); } }, this.groupMenu("Archivo", "folder", [{ label: "Encrypt File Backend", action: "vault-encrypt" }, { label: "Convert to Encryption", action: "vault-blank" }, { label: "File name encryption", action: "vault-name" }]), this.groupMenu("Sesión", "clock", [{ label: "Nueva sesión", action: "sess-new" }, { label: "Abrir sesión…", action: "sess-open" }, { label: "Guardar sesión", action: "sess-save" }, { label: "Guardar sesión como…", action: "sess-saveas" }]), this.groupMenu("Herramientas", "grid", [{ label: "Información técnica", action: "tool-info", hint: "Ficha de cada uno de los 10.100 códigos" }, { label: "Generador por lotes", action: "tool-batch", hint: "10, 100 o 500 a la vez" }, { label: "Historial cifrado", action: "tool-history", hint: "Todo lo generado, con exportación" }, { label: "QR Vault", action: "tool-qr", hint: "Códigos QR verificados" }, { label: "Notas cifradas", action: "tool-notes", hint: "Editor de texto con AES-256-GCM" }, { label: "Buscador de la base de datos", action: "tool-db", hint: "Todo lo que se hizo y se generó" }]), this.groupMenu("EOC", "code", [{ label: "Change in code logic", action: "eoc-logic" }, { label: "Transact with Bits", action: "eoc-bits" }, { label: "Conversion to a matrix-based schema", action: "eoc-matrix" }]), this.groupMenu("DVC", "hash", [{ label: "Dynamic vector construction by basis", action: "dvc-construct" }, { label: "Cryptographic Basis Analysis & Mapping", action: "dvc-analysis" }, { label: "Vector Fingerprint Protocol", action: "dvc-fingerprint" }, { label: "Vector Consistency Analyzer", action: "dvc-consistency" }]), this.groupMenu("In Attack Done", "shield", [{ label: "E · D entre dos códigos", action: "iad-ed" }, { label: "Cálculo avanzado del bloque", action: "iad-calc" }, { label: "Ataque de texto conocido", action: "iad-attack" }]), this.groupMenu("CipherLine", "spark", [{ label: "Escena arquitectónica", action: "cl-scene", hint: "Grabado generado desde tu código" }, { label: "Descripción a grabado", action: "cl-prompt", hint: "Escribe la escena en español" }, { label: "Diseño a grabado (VectorCraft)", action: "cl-design", hint: "Diseña en vectorial y grábalo con tu código" }, { label: "Referencia a grabado", action: "cl-reference", hint: "Convierte una foto en grabado vectorial" }, { label: "Verificar obra", action: "cl-verify", hint: "SVG + manifiesto firmado" }]), this.groupMenu("Documentos", "file", [{ label: "WordCraft: escribir documentos", action: "word", hint: "Procesador de textos tipo Word; cada hoja con el logotipo de OpencriptG" }, { label: "Convertir a Markdown", action: "docs", hint: "PDF, Office, EPUB, HTML, imágenes (OCR)… y detecta coincidencias" }, { label: "Registros (hojas de cálculo)", action: "sheets", hint: "Tablas tipo Excel que se guardan solas y cifradas" }, { label: "Reuniones", action: "meet", hint: "Notas de reunión: graba o sube audio, resumen y tareas" }]), ...(OCG_WEB ? [this.groupMenu("PSOT", "shield", [{ label: "Emitir constancia PSOT", action: "psot", hint: "Certificado con QR, códigos de texto y códigos de barras" }])] : []), ...(OCG_WEB ? [this.groupMenu("Consigna", "lock", [{ label: "Guardar para siempre (QR)", action: "consigna", hint: "Códigos, firmas y resultados guardados sin caducidad, con un QR que los descarga" }])] : []), ...(OCG_WEB ? [this.groupMenu("MRN", "layers", [{ label: "Mini redes neuronales", action: "mrn", hint: "Crear con RAG, cifrar con un code y asignar a una cuenta" }])] : []), ...(OCG_WEB ? [this.groupMenu("Avisos", "send", [{ label: "Avisos y alertas", action: "avisos", hint: "Telegram, Discord, correo con TLS o webhook HTTPS: copias que fallan, Consigna caída, constancias y QR" }])] : []), this.groupMenu("PDF", "pen", [{ label: "PdfCraft: leer, editar y firmar", action: "pdf", hint: "La app PdfCraft tal cual: organizar, combinar, rellenar y firmar PDF" }]), this.groupMenu("Convertidor", "refresh", [{ label: "Convertir archivos", action: "conv", hint: "Imágenes, documentos, datos, audio, vídeo… entre formatos" }]), this.groupMenu("Etiquetas", "tag", [{ label: "Crear etiqueta de envío", action: "lb-new", hint: "Códigos de barras y QR con tus códigos criptográficos" }, { label: "Escáner de códigos", action: "lb-scan", hint: "Lee las barras y el QR de una etiqueta" }]), this.groupMenu("Vertical breakdown", "layers", [{ label: "Descomponer en 20 partes y derivar", action: "vb" }]), this.groupMenu("Cryptographic environment variable", "key", [{ label: "Pull inyec", action: "pull-inyec" }, { label: "Ver variables de proyecto", action: "varslist" }]), this.groupMenu("Ayuda", "info", [{ label: "Tour guiado", action: "tour" }]))), h("div", { className: "window-actions" }, iconButton("info", "Volver a portada", () => this.setState({ view: "landing" })))), h("div", { className: "layout" }, this.renderRail(), h("aside", { className: "explorer" }, h("div", { className: "section-heading" }, h("strong", null, "Explorador"), h("div", { className: "heading-actions" }, iconButton("plus", "Nuevo archivo CoffeeScript", () => void this.run("ocg gen sha256 new_" + Date.now().toString().slice(-5))), iconButton("folder", "Abrir lista de archivos", () => void this.run("ocg list")), iconButton("refresh", "Actualizar explorador", () => void this.refreshFiles()), iconButton("more", "Ayuda", () => void this.run("help")))), this.renderTree(), h("div", { className: "explorer-footer" }, "Archivos .coffee creados por comandos · espacio local")), h("main", { className: "workarea" }, h("div", { className: "main-head" }, h("span", { className: "main-title" }, ic("terminal"), "Consola de Operación"), h("div", { className: "main-head-actions" }, iconButton("copy", "Copiar resultado", () => this.doAction("copy")), iconButton("refresh", "Limpiar pantalla", () => this.doAction("clear")))), this.state.editorPath ? h("div", { className: "editor-wrap" }, h("div", { className: "editor-head" }, h("span", { className: "truncate" }, "◻ ", this.state.editorPath, this.state.editorDirty ? "  •" : ""), h("div", null, h("button", { className: "editor-btn", onClick: () => void this.saveEditor() }, "Guardar"), " ", iconButton("x", "Cerrar editor", () => this.setState({ editorPath: "", editorText: "" })))), h("textarea", { className: "editor-body", value: this.state.editorText, spellCheck: false, onChange: (evt) => this.setState({ editorText: evt.target.value, editorDirty: true }), "aria-label": "Editor de CoffeeScript" })) : null, h("section", { className: "console-body", ref: (el) => { this.consoleDiv = el; }, onClick: () => { var _a; return (_a = this.input) === null || _a === void 0 ? void 0 : _a.focus(); } }, h("div", { className: "console-banner" }, h("strong", null, "OpencriptG Desktop v10.1.0"), "   |   Laboratorio criptográfico local\nEscribe ", h("strong", null, "help"), " para ver los comandos disponibles.\nOperaciones reales; no se ejecutan comandos arbitrarios del sistema."), this.state.logs.map((line, i) => h("div", { className: "terminal-log", key: i }, h("div", { className: "terminal-command" }, h("span", { className: "prompt" }, "C:\\OpencriptG> "), line.cmd), line.out ? h("div", { className: "terminal-stdout " + (line.ok ? "success" : "error") }, line.out) : null)), h("form", { className: "terminal-form", onSubmit: (evt) => { evt.preventDefault(); void this.run(); } }, h("label", { htmlFor: "cli-input" }, "C:\\OpencriptG>"), h("input", { id: "cli-input", value: this.state.cmd, ref: (el) => this.input = el, disabled: this.state.loading, autoComplete: "off", spellCheck: false, onKeyDown: (evt) => this.inputKey(evt), onChange: (evt) => this.setState({ cmd: evt.target.value }), "aria-label": "Escribir comando OpencriptG" }))), h("div", { className: "panel-tabs" }, h("div", { className: "tabs-left" }, ["Terminal", "Output", "Problemas"].map((tab) => h("button", { key: tab, className: "tab " + (this.state.tab === tab ? "active" : ""), onClick: () => this.setState({ tab }) }, tab, tab === "Problemas" ? " 0" : ""))), h("div", null, iconButton("plus", "Nuevo código", () => void this.run("ocg gen token")), iconButton("save", "Guardar", () => void this.saveEditor()))), h("div", { className: "mini-log" }, this.state.tab === "Terminal" ? "›  OpencriptG ▯  ·  modo local" : this.state.tab === "Output" ? this.state.lastStatus : "0 problemas conocidos. Usa ocg test para verificar el motor.")), this.renderCatalog()), this.renderStatus(), this.renderViewer(), this.state.vault ? h(VaultStudio, { key: this.state.vault, mode: this.state.vault, app: this, onClose: () => this.setState({ vault: "" }) }) : null, this.state.eoc ? h(EocStudio, { key: "eoc-" + this.state.eoc, tool: this.state.eoc, app: this, onClose: () => this.setState({ eoc: "" }) }) : null, this.state.dvc ? h(DvcStudio, { key: "dvc-" + this.state.dvc, tool: this.state.dvc, app: this, onClose: () => this.setState({ dvc: "" }) }) : null, this.state.cev ? h(CevStudio, { key: "cev-" + this.state.cev, tool: this.state.cev, app: this, onClose: () => this.setState({ cev: "" }) }) : null, this.state.iad ? h(IadStudio, { key: "iad-" + this.state.iad, tool: this.state.iad, app: this, onClose: () => this.setState({ iad: "" }) }) : null, this.state.tool === "info" ? h(TechInfoDialog, { key: "ti", app: this, arg: this.state.toolArg, onClose: () => this.setState({ tool: "" }) }) : null, this.state.tool === "batch" ? h(BatchStudio, { key: "bt", app: this, arg: this.state.toolArg, onClose: () => this.setState({ tool: "" }) }) : null, this.state.tool === "history" ? h(HistoryDialog, { key: "hi", app: this, onClose: () => this.setState({ tool: "" }) }) : null, this.state.tool === "qr" ? h(QrVault, { key: "qr", app: this, arg: this.state.toolArg, onClose: () => this.setState({ tool: "" }) }) : null, this.state.tool === "db" ? h(DbSearch, { key: "dbs", app: this, onClose: () => this.setState({ tool: "" }) }) : null, this.state.notes ? h(NotesStudio, { key: "nt", app: this, onClose: () => this.setState({ notes: false }) }) : null, this.state.sess ? h(SessionDialog, { key: "ss" + this.state.sess, app: this, tab: this.state.sess, onClose: () => this.setState({ sess: "" }) }) : null, this.state.tour ? h(TourOverlay, { key: "tour", onClose: () => { try {
            localStorage.setItem("ocg.tour.v1", "1");
        }
        catch (e) { } this.setState({ tour: false }); } }) : null, this.state.cl ? h(CipherLineStudio, { key: "cl-" + this.state.cl, tool: this.state.cl, app: this, onClose: () => this.setState({ cl: "" }) }) : null, this.state.docs ? h(DocsStudio, { key: "docs", app: this, onClose: () => this.setState({ docs: false }) }) : null, this.state.sheets ? h(SheetsStudio, { key: "sheets", app: this, onClose: () => this.setState({ sheets: false }) }) : null, this.state.meet ? h(MeetingsStudio, { key: "meet", app: this, onClose: () => this.setState({ meet: false }) }) : null, this.state.conv ? h(ConverterStudio, { key: "conv", app: this, onClose: () => this.setState({ conv: false }) }) : null, this.state.pdf ? h(PdfCraftStudio, { key: "pdf", app: this, onClose: () => this.setState({ pdf: false }) }) : null, this.state.word ? h(WordCraftStudio, { key: "word", app: this, onClose: () => this.setState({ word: false }) }) : null, this.state.psot ? h(PsotStudio, { key: "psot", app: this, onClose: () => this.setState({ psot: false }) }) : null, this.state.consigna ? h(ConsignaStudio, { key: "consigna", app: this, onClose: () => this.setState({ consigna: false }) }) : null, this.state.avisos ? h(AvisosStudio, { key: "avisos", app: this, onClose: () => this.setState({ avisos: false }) }) : null, this.state.mrn ? h(MrnStudio, { key: "mrn", app: this, onClose: () => this.setState({ mrn: false }) }) : null, this.state.lbl ? h(LabelStudio, { key: "lbl-" + (((_b = (_a = this.state.lbl.signed) === null || _a === void 0 ? void 0 : _a.label) === null || _b === void 0 ? void 0 : _b.ref) || "new"), app: this, arg: this.state.lbl, onClose: () => this.setState({ lbl: null }) }) : null, this.state.scan ? h(ScannerStudio, { key: "scan", app: this, onClose: () => this.setState({ scan: false }) }) : null, this.state.vb ? h(VbStudio, { key: "vb", tool: "logic", app: this, onClose: () => this.setState({ vb: false }) }) : null, this.state.pull ? h(PullStudio, { key: "pull", tool: "logic", app: this, onClose: () => this.setState({ pull: false }) }) : null); }
    render() { if (this.state.view === "boot")
        return h("div", { className: "lk-screen boot" }, h("img", { className: "lk-boot-logo", src: ocgUrl("/opencriptg-mark.png"), alt: "OpencriptG" })); if (this.state.view === "lock")
        return h(LockGate, { stage: this.state.lockStage, index: () => this.hcIndex(), onStage: (st) => { if (st === "open") {
                this.setState({ view: "landing" });
                void this.loadAll();
            }
            else
                this.setState({ lockStage: st }); } }); return this.state.view === "landing" ? h(Landing, { enter: () => { this.setState({ view: "workspace" }); setTimeout(() => { var _a; return (_a = this.input) === null || _a === void 0 ? void 0 : _a.focus(); }, 70); setTimeout(() => { let seen = "1"; try {
            seen = localStorage.getItem("ocg.tour.v1") || "";
        }
        catch (e) { } if (!seen)
            this.setState({ tour: true }); }, 700); } }) : this.renderIde(); }
}
ReactDOM.createRoot(document.getElementById("root")).render(h(App));
