"use strict";
// ─── Menú Archivo: Encrypt File Backend · Convert to Encryption · File name encryption ───
// Núcleo criptográfico (Web Crypto) + ventanas. Diseño adaptado (sin npm/Tailwind, offline) de:
//  · animate-ui  Radix Dialog (overlay blur + entrada perspective rotateX(-20deg) scale(.8), spring)
//                y Tabs con resaltado deslizante — https://animate-ui.com (MIT)
//  · Cult UI     halo-dropzone (rim glow + border trail), halo-progress (scaleX / indeterminado),
//                copy-button, border-beam-card, halo-toast, file-icons — https://cult-ui.com (MIT)
// Cada operación genera un código NUEVO del tipo elegido entre los 10.100 del catálogo; su valor
// es el material de clave (HKDF-SHA256 → AES-256-GCM) y se guarda como .coffee en codes/keys/.
const OCGE_MAGIC = [0x4f, 0x43, 0x47, 0x45, 0x31, 0x0a]; // "OCGE1\n"
const ZW = ["​", "‌", "‍", "⁠"];
const ZW_MARK = "⁣⁣⁣";
const MAX_FILE = 64 * 1024 * 1024;
const MAX_ZW_TEXT = 4 * 1024 * 1024;
const TEXT_EXT = /\.(txt|md|markdown|json|csv|tsv|log|xml|html?|css|js|mjs|cjs|ts|tsx|jsx|coffee|py|java|go|rs|c|cc|cpp|h|hpp|cs|php|rb|sh|bat|ps1|ya?ml|toml|ini|cfg|conf|sql|env|kt|swift|lua|r|tex)$/i;
const IMG_TYPES = /^image\/(png|jpe?g|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon)$/i;
const te = new TextEncoder(), td = new TextDecoder();
function b64e(u) { let s = ""; for (let i = 0; i < u.length; i += 0x8000)
    s += String.fromCharCode.apply(null, Array.from(u.subarray(i, i + 0x8000))); return btoa(s); }
function b64d(s) { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++)
    u[i] = b.charCodeAt(i); return u; }
function b64u(u) { return b64e(u).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function b64ud(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4)
    s += "="; return b64d(s); }
function rnd(n) { const u = new Uint8Array(n); crypto.getRandomValues(u); return u; }
function hex(u) { return Array.from(u, b => b.toString(16).padStart(2, "0")).join(""); }
function u32(n) { return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]); }
function rd32(u, o) { return ((u[o] << 24) >>> 0) + (u[o + 1] << 16) + (u[o + 2] << 8) + u[o + 3]; }
function concat(parts) { let n = 0; for (const p of parts)
    n += p.length; const out = new Uint8Array(n); let o = 0; for (const p of parts) {
    out.set(p, o);
    o += p.length;
} return out; }
function fmtBytes(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB"; }
function extOf(name) { const m = /\.([A-Za-z0-9]{1,10})$/.exec(name); return m ? m[1].toLowerCase() : ""; }
function stemOf(name) { return name.replace(/\.[A-Za-z0-9]{1,10}$/, ""); }
async function vaultKeys(codeValue, salt, purpose, codeId) {
    const ikm = await crypto.subtle.importKey("raw", te.encode(codeValue), "HKDF", false, ["deriveKey", "deriveBits"]);
    const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: te.encode(`OpencriptG/${purpose}/v1|${codeId}`) }, ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const fpBits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: te.encode(`OpencriptG/fingerprint/v1|${codeId}`) }, ikm, 128);
    return { key, fp: hex(new Uint8Array(fpBits)) };
}
// Contenedor OCGE1: MAGIC | u32 headerLen | u32 ctLen | header JSON (AAD) | AES-256-GCM(u32 metaLen | meta | datos)
async function sealContainer(data, meta, code, codeValue, keyFile, purpose, wrapper) {
    const salt = rnd(32), iv = rnd(12);
    const { key, fp } = await vaultKeys(codeValue, salt, purpose, code.id);
    const header = { v: 1, purpose, alg: "AES-256-GCM", kdf: "HKDF-SHA256", code: { id: code.id, variant: code.variant, label: code.label }, keyFile, fp, salt: b64e(salt), iv: b64e(iv), created: new Date().toISOString(), wrapper };
    const hb = te.encode(JSON.stringify(header)), mb = te.encode(JSON.stringify(meta));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: hb }, key, concat([u32(mb.length), mb, data])));
    return { bytes: concat([new Uint8Array(OCGE_MAGIC), u32(hb.length), u32(ct.length), hb, ct]), header };
}
function findContainer(buf) {
    for (let i = buf.indexOf(OCGE_MAGIC[0]); i >= 0 && i <= buf.length - 14; i = buf.indexOf(OCGE_MAGIC[0], i + 1)) {
        let ok = true;
        for (let k = 1; k < 6; k++)
            if (buf[i + k] !== OCGE_MAGIC[k]) {
                ok = false;
                break;
            }
        if (!ok)
            continue;
        const hl = rd32(buf, i + 6), cl = rd32(buf, i + 10), hs = i + 14;
        if (hl > 64 * 1024 || hs + hl + cl > buf.length)
            continue;
        try {
            const hb = buf.subarray(hs, hs + hl);
            const header = JSON.parse(td.decode(hb));
            if (header && header.v === 1 && header.iv)
                return { header, hb, ct: buf.subarray(hs + hl, hs + hl + cl) };
        }
        catch (e) { /* sigue buscando */ }
    }
    return null;
}
function extractContainer(buf) {
    const direct = findContainer(buf);
    if (direct)
        return direct;
    // Texto «en blanco»: caracteres de ancho cero entre marcas.
    const text = td.decode(buf.length > 80 * 1024 * 1024 ? buf.subarray(0, 80 * 1024 * 1024) : buf);
    const a = text.indexOf(ZW_MARK), b = text.lastIndexOf(ZW_MARK);
    if (a < 0 || b <= a)
        return null;
    const body = text.slice(a + ZW_MARK.length, b);
    const vals = [];
    for (const ch of body) {
        const k = ZW.indexOf(ch);
        if (k >= 0)
            vals.push(k);
    }
    if (vals.length % 4)
        return null;
    const out = new Uint8Array(vals.length / 4);
    for (let i = 0; i < out.length; i++)
        out[i] = (vals[4 * i] << 6) | (vals[4 * i + 1] << 4) | (vals[4 * i + 2] << 2) | vals[4 * i + 3];
    return findContainer(out);
}
async function openContainer(c, codeValue) {
    const { key, fp } = await vaultKeys(codeValue, b64d(c.header.salt), c.header.purpose, c.header.code.id);
    if (fp !== c.header.fp)
        throw new Error("La clave no corresponde a este archivo (huella distinta).");
    let pt;
    try {
        pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(c.header.iv), additionalData: c.hb }, key, c.ct));
    }
    catch (e) {
        throw new Error("Autenticación AES-GCM fallida: el archivo fue modificado o está dañado.");
    }
    const ml = rd32(pt, 0);
    const meta = JSON.parse(td.decode(pt.subarray(4, 4 + ml)));
    return { meta, data: pt.subarray(4 + ml) };
}
// ── Envolturas «en blanco» (Convert to Encryption) ──
let crcTable = null;
function crc32(parts) {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++)
                c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            crcTable[n] = c >>> 0;
        }
    }
    let c = 0xffffffff;
    for (const p of parts)
        for (let i = 0; i < p.length; i++)
            c = crcTable[(c ^ p[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
async function blankPng(w, hgt, payload) {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = hgt;
    const ctx = cv.getContext("2d");
    if (!ctx)
        throw new Error("Canvas no disponible");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, hgt);
    const blob = await new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error("No se pudo crear el PNG")), "image/png"));
    const png = new Uint8Array(await blob.arrayBuffer());
    // Chunk auxiliar privado «ocGe» antes de IEND: los visores lo ignoran; aquí viaja el contenedor cifrado.
    const iend = png.length - 12;
    const type = te.encode("ocGe");
    const chunk = concat([u32(payload.length), type, payload, u32(crc32([type, payload]))]);
    return concat([png.subarray(0, iend), chunk, png.subarray(iend)]);
}
function blankPdf(payload) {
    const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<<>>>>"];
    const parts = [te.encode("%PDF-1.4\n%âãÏÓ\n")];
    const offs = [];
    let pos = parts[0].length;
    objs.forEach((o, i) => { offs.push(pos); const p = te.encode(`${i + 1} 0 obj\n${o}\nendobj\n`); parts.push(p); pos += p.length; });
    offs.push(pos);
    const head = te.encode(`4 0 obj\n<</Type/OpencriptGPayload/Length ${payload.length}>>\nstream\n`), tail = te.encode("\nendstream\nendobj\n");
    parts.push(head, payload, tail);
    pos += head.length + payload.length + tail.length;
    const xref = "xref\n0 5\n0000000000 65535 f \n" + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${pos}\n%%EOF\n`;
    parts.push(te.encode(xref));
    return concat(parts);
}
function zwEncode(payload) {
    const out = [ZW_MARK];
    for (let i = 0; i < payload.length; i++) {
        const b = payload[i];
        out.push(ZW[b >> 6] + ZW[(b >> 4) & 3] + ZW[(b >> 2) & 3] + ZW[b & 3]);
    }
    out.push(ZW_MARK);
    return out.join("");
}
function blankKindFor(f) {
    if (IMG_TYPES.test(f.type) || /\.(png|jpe?g|gif|webp|bmp|avif|ico)$/i.test(f.name))
        return "image";
    if (f.type === "application/pdf" || /\.pdf$/i.test(f.name))
        return "pdf";
    if (f.type.startsWith("text/") || TEXT_EXT.test(f.name) || f.type === "application/json")
        return "text";
    return "cover";
}
const BLANK_LABEL = { image: "Imagen en blanco (PNG, mismo tamaño)", text: "Texto en blanco (caracteres de ancho cero)", pdf: "PDF con una página en blanco", cover: "Imagen PNG en blanco (portada)" };
function nameFromCode(value, fallbackHex) {
    const firstVal = value.includes("\n") ? (value.split("\n").map(l => l.replace(/^[A-Z0-9_]+=/, "")).find(l => /[A-Za-z0-9]{8,}/.test(l)) || value) : value;
    let s = firstVal.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
    if (s.length < 8)
        s = fallbackHex;
    return s.slice(0, 48);
}
// Muestra un archivo recién guardado en el Explorador de Windows con el archivo seleccionado.
// Si «cr in» está activo se abre esa carpeta (la del usuario); si no, la del espacio de trabajo.
async function revealSavedFile(rel, external) {
    ocgNoteOutput(external || rel);
    if (external) {
        await api("/api/reveal-export", "POST", { path: external });
        return external;
    }
    await api("/api/reveal", "POST", { path: rel });
    return rel;
}
// Descarga desde el servidor local (URL HTTP con ticket). Si falla, usa un blob que se
// conserva 10 minutos (Edge puede tardar en preguntar dónde guardar o en analizar el archivo).
async function downloadVaultFile(path, name, bytes, type) {
    try {
        const r = await api("/api/download-ticket", "POST", { path, name });
        const a = document.createElement("a");
        a.href = r.url;
        a.download = name;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }
    catch (e) {
        if (bytes)
            downloadBytes(bytes, name, type);
        else
            throw e;
    }
}
function downloadBytes(bytes, name, type = "application/octet-stream") {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
}
async function vaultSave(folder, name, bytes) {
    const r = await fetch(ocgUrl(`/api/vault?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(name)}`), { method: "POST", headers: { "X-OpencriptG-Token": sessionToken, "Content-Type": "application/octet-stream" }, body: bytes, cache: "no-store" });
    const v = await r.json();
    if (!r.ok)
        throw new Error(v.error || `HTTP ${r.status}`);
    return { path: v.path, external: v.external || "" };
}
const VAULT_COPY = {
    encrypt: { title: "Encrypt File Backend", desc: "Cifra todo el contenido (backend) del archivo con un código criptográfico del catálogo.", icon: "lock", tabs: ["Cifrar", "Descifrar"] },
    blank: { title: "Convert to Encryption", desc: "El archivo se ve en blanco (frontend) pero sus datos viajan cifrados en su interior (backend).", icon: "layers", tabs: ["Convertir", "Restaurar"] },
    name: { title: "File name encryption", desc: "El nombre visible pasa a ser un código y el nombre real queda cifrado con otro código del mismo tipo.", icon: "hash", tabs: ["Encriptar nombre", "Restaurar nombre"] },
};
const QUICK_CODES = ["aes256", "chacha20", "xchacha", "x25519", "uuid4"];
class VaultStudio extends React.Component {
    constructor() {
        super(...arguments);
        this.state = { tab: 0, closing: false, q: "", codeId: "aes256", pickOpen: false, pickIdx: 0, files: [], drag: false, busy: false, step: "", progress: 0, results: [], error: "", keepExt: true, inspect: null, keyChoice: "", keyPaste: "", thumb: "", toast: null, copied: "", exporting: -1 };
        this.dragDepth = 0;
        this.toastTimer = 0;
        this.fileInput = null;
        this.tabRefs = [];
        this.onKey = (e) => { if (e.key === "Escape" && !this.state.busy) {
            e.preventDefault();
            this.close();
        } };
    }
    componentDidMount() { window.addEventListener("keydown", this.onKey); setTimeout(() => this.forceUpdate(), 30); }
    componentWillUnmount() { window.removeEventListener("keydown", this.onKey); clearTimeout(this.toastTimer); }
    close() { if (this.state.closing)
        return; this.setState({ closing: true }); setTimeout(() => this.props.onClose(), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 190); }
    toast(kind, text) { clearTimeout(this.toastTimer); this.setState({ toast: { kind, text, id: Date.now() } }); this.toastTimer = window.setTimeout(() => this.setState({ toast: null }), 3800); }
    get mode() { return this.props.mode; }
    get restoring() { return this.state.tab === 1; }
    code() { return this.props.app.hcIndex().find((x) => x.id === this.state.codeId); }
    setTab(i) { if (this.state.busy)
        return; this.setState({ tab: i, files: [], results: [], error: "", inspect: null, keyChoice: "", keyPaste: "", thumb: "" }); }
    // ── selección de archivos (halo-dropzone) ──
    async takeFiles(list) {
        if (!list || this.state.busy)
            return;
        let files = Array.from(list);
        if (!files.length)
            return;
        const multi = this.mode === "name";
        if (!multi)
            files = files.slice(0, 1);
        const big = files.find(f => f.size > MAX_FILE);
        if (big) {
            this.toast("err", `${big.name} supera 64 MB`);
            return;
        }
        this.setState({ files, results: [], error: "", inspect: null, thumb: "", keyChoice: "", keyPaste: "" });
        const f = files[0];
        if (!this.restoring && f.type.startsWith("image/") && f.size < 6 * 1024 * 1024) {
            const r = new FileReader();
            r.onload = () => this.setState({ thumb: String(r.result) });
            r.readAsDataURL(f);
        }
        if (this.restoring && this.mode !== "name")
            await this.inspectContainer(f);
        if (this.restoring && this.mode === "name")
            await this.inspectNames(files);
    }
    async inspectContainer(f) {
        const c = extractContainer(new Uint8Array(await f.arrayBuffer()));
        if (!c) {
            this.setState({ inspect: { ok: false }, error: "Este archivo no contiene datos cifrados de OpencriptG." });
            return;
        }
        let keyFound = false;
        try {
            const r = await api("/api/read?path=" + encodeURIComponent(c.header.keyFile));
            keyFound = !!parseCoffeeCode(String(r.text)).fields.value;
        }
        catch (e) {
            keyFound = false;
        }
        this.setState({ inspect: { ok: true, header: c.header, keyFound }, keyChoice: keyFound ? c.header.keyFile : "" });
    }
    async inspectNames(files) {
        const rows = [];
        for (const f of files) {
            const cands = [f.name, f.name.replace(/_\d+(\.[A-Za-z0-9]{1,10})?$/, "$1"), stemOf(f.name), stemOf(f.name).replace(/_\d+$/, "")];
            let found = "";
            for (const c of cands) {
                const p = `codes/names/${c.replace(/[^A-Za-z0-9_.-]/g, "_")}.coffee`;
                try {
                    await api("/api/read?path=" + encodeURIComponent(p));
                    found = p;
                    break;
                }
                catch (e) { /* siguiente */ }
            }
            rows.push({ name: f.name, manifest: found });
        }
        this.setState({ inspect: { ok: rows.some(r => r.manifest), rows } });
        if (!rows.some(r => r.manifest))
            this.setState({ error: "No se encontró el registro de nombre (codes/names/…) de estos archivos en este equipo." });
    }
    async newCode(it, purpose) {
        var _a;
        const gen = window.OCG_GEN;
        if (!gen)
            throw new Error("Motor del catálogo no disponible");
        const value = String(await gen.generate(it.id, 32, {}));
        const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "_");
        const keyFile = `codes/keys/${purpose}/${it.id}_${stamp}_${hex(rnd(3))}.coffee`;
        const esc = (s) => JSON.stringify(s).replace(/#\{/g, "\\#{");
        const text = [`# OpencriptG · ${it.variant} — ${it.label}`, `# Clave de ${((_a = VAULT_COPY[purpose]) === null || _a === void 0 ? void 0 : _a.title) || purpose} · Categoría: ${it.catLabel} · Estándar: ${it.std || "—"}`,
            `# Generado: ${new Date().toISOString()} con el motor Hashcod Codespace (Web Crypto CSPRNG, local).`, `# Contiene material secreto: sin este archivo no se puede descifrar. Guarda una copia segura.`, "",
            "module.exports =", `  id: ${esc(it.id)}`, `  variant: ${esc(it.variant)}`, `  name: ${esc(it.label)}`, `  category: ${esc(it.catLabel)}`, `  standard: ${esc(it.std)}`, `  purpose: ${esc(purpose)}`, `  value: ${esc(value)}`, ""].join("\n");
        const r = await api("/api/save", "POST", { path: keyFile, text, generated: true });
        return { value, keyFile, external: r.external || "" };
    }
    async keyValue(header) {
        if (this.state.keyPaste.trim())
            return this.state.keyPaste.trim();
        const path = this.state.keyChoice || header.keyFile;
        const r = await api("/api/read?path=" + encodeURIComponent(path));
        const v = parseCoffeeCode(String(r.text)).fields.value;
        if (!v)
            throw new Error("El archivo de clave no contiene un valor.");
        return v;
    }
    progress(step, p) { this.setState({ step, progress: p }); }
    async run() {
        const files = this.state.files;
        if (!files.length || this.state.busy)
            return;
        const it = this.code();
        if (!this.restoring && !it) {
            this.toast("err", "Selecciona un código del catálogo");
            return;
        }
        this.setState({ busy: true, error: "", results: [] });
        try {
            const results = [];
            if (this.mode === "encrypt" && !this.restoring)
                results.push(await this.doEncrypt(files[0], it));
            else if (this.mode === "blank" && !this.restoring)
                results.push(await this.doBlank(files[0], it));
            else if (this.mode === "name" && !this.restoring)
                for (let i = 0; i < files.length; i++)
                    results.push(await this.doName(files[i], it, i, files.length));
            else if (this.mode === "name")
                for (let i = 0; i < files.length; i++)
                    results.push(await this.doNameRestore(files[i], i, files.length));
            else
                results.push(await this.doDecrypt(files[0]));
            this.progress("Completado", 1);
            this.setState({ results, busy: false });
            await this.props.app.refreshFiles();
            const first = results[0];
            try {
                const where = await revealSavedFile(first.path, first.external);
                this.toast("ok", `${results.length > 1 ? results.length + " archivos procesados" : first.title} · carpeta abierta: ${where.split(/[\\/]/).slice(-2, -1)[0] || where}`);
            }
            catch (e) {
                this.toast("err", `Guardado en ${first.external || first.path}, pero no se pudo abrir la carpeta: ${(e === null || e === void 0 ? void 0 : e.message) || e}`);
            }
        }
        catch (e) {
            this.setState({ busy: false, error: (e === null || e === void 0 ? void 0 : e.message) || String(e), progress: 0, step: "" });
            this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "Error");
        }
    }
    async doEncrypt(f, it) {
        this.progress(`Generando ${it.variant} · ${it.label}`, .12);
        const k = await this.newCode(it, "encrypt");
        this.progress("Leyendo archivo", .3);
        const data = new Uint8Array(await f.arrayBuffer());
        this.progress("Derivando clave HKDF-SHA256 y cifrando AES-256-GCM", .55);
        const { bytes } = await sealContainer(data, { name: f.name, type: f.type, size: f.size, lastModified: f.lastModified }, it, k.value, k.keyFile, "encrypt");
        this.progress("Guardando en la bóveda", .85);
        const name = f.name + ".ocge";
        const s = await vaultSave("encrypted", name, bytes);
        return { title: "Archivo cifrado", detail: `${it.variant} · ${it.label} · AES-256-GCM`, name: s.path.split("/").pop() || name, size: bytes.length, path: s.path, external: s.external, keyFile: k.keyFile, bytes, type: "application/octet-stream" };
    }
    async doDecrypt(f) {
        this.progress("Buscando contenedor cifrado", .2);
        const c = extractContainer(new Uint8Array(await f.arrayBuffer()));
        if (!c)
            throw new Error("Este archivo no contiene datos cifrados de OpencriptG.");
        this.progress("Cargando código clave", .4);
        const value = await this.keyValue(c.header);
        this.progress("Verificando huella y descifrando", .65);
        const { meta, data } = await openContainer(c, value);
        this.progress("Guardando original", .85);
        const folder = this.mode === "blank" ? "restored" : "decrypted";
        const s = await vaultSave(folder, meta.name, data);
        return { title: "Archivo restaurado", detail: `${c.header.code.variant} · ${c.header.code.label} · integridad verificada`, name: meta.name, size: data.length, path: s.path, external: s.external, bytes: data, type: meta.type || "application/octet-stream" };
    }
    async doBlank(f, it) {
        const kind = blankKindFor(f);
        if (kind === "text" && f.size > MAX_ZW_TEXT)
            throw new Error("Para texto en blanco el límite es 4 MB; usa «Encrypt File Backend».");
        this.progress(`Generando ${it.variant} · ${it.label}`, .1);
        const k = await this.newCode(it, "blank");
        const data = new Uint8Array(await f.arrayBuffer());
        this.progress("Cifrando datos (backend)", .4);
        const { bytes } = await sealContainer(data, { name: f.name, type: f.type, size: f.size, lastModified: f.lastModified }, it, k.value, k.keyFile, "blank", kind);
        this.progress("Creando frontend en blanco", .65);
        let out, name = f.name, type = f.type || "application/octet-stream";
        if (kind === "text") {
            out = te.encode(zwEncode(bytes));
            type = "text/plain";
        }
        else if (kind === "pdf") {
            out = blankPdf(bytes);
            type = "application/pdf";
        }
        else {
            let w = 1024, hh = 1024;
            if (kind === "image") {
                try {
                    const bmp = await createImageBitmap(f);
                    w = bmp.width;
                    hh = bmp.height;
                    bmp.close();
                }
                catch (e) { /* tamaño por defecto */ }
            }
            const sc = Math.min(1, 4096 / Math.max(w, hh));
            w = Math.max(1, Math.round(w * sc));
            hh = Math.max(1, Math.round(hh * sc));
            out = await blankPng(w, hh, bytes);
            type = "image/png";
            if (extOf(f.name) !== "png")
                name = f.name + ".png";
        }
        this.progress("Guardando en la bóveda", .88);
        const s = await vaultSave("blank", name, out);
        return { title: "Convertido: frontend en blanco", detail: `${BLANK_LABEL[kind]} · datos cifrados con ${it.variant}`, name: s.path.split("/").pop() || name, size: out.length, path: s.path, external: s.external, keyFile: k.keyFile, bytes: out, type, note: kind === "cover" ? "Este tipo de archivo no tiene una versión «en blanco» propia: se entrega como imagen PNG en blanco." : undefined };
    }
    async doName(f, it, i, n) {
        const base = i / n, span = 1 / n;
        this.progress(`[${i + 1}/${n}] Generando código frontend (${it.variant})`, base + span * .15);
        const gen = window.OCG_GEN;
        const front = String(await gen.generate(it.id, 32, {}));
        const fh = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(front)))).slice(0, 32);
        const ext = extOf(f.name);
        const frontName = nameFromCode(front, fh) + (this.state.keepExt && ext ? "." + ext : "");
        this.progress(`[${i + 1}/${n}] Generando código backend y cifrando el nombre`, base + span * .45);
        const k = await this.newCode(it, "name");
        const salt = rnd(32), iv = rnd(12);
        const { key, fp } = await vaultKeys(k.value, salt, "name", it.id);
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(frontName) }, key, te.encode(f.name)));
        const backend = b64u(ct);
        this.progress(`[${i + 1}/${n}] Guardando archivo y registro`, base + span * .75);
        const data = new Uint8Array(await f.arrayBuffer());
        const s = await vaultSave("names", frontName, data);
        const savedName = s.path.split("/").pop() || frontName;
        const esc = (x) => JSON.stringify(x).replace(/#\{/g, "\\#{");
        const manifest = [`# OpencriptG · File name encryption — ${it.variant} ${it.label}`, `# Frontend: nombre visible generado con el código. Backend: nombre real cifrado (AES-256-GCM) con otro código del mismo tipo.`,
            `# Para restaurar se necesita el archivo de clave indicado en keyFile.`, "", "module.exports =", `  frontName: ${esc(savedName)}`, `  backendName: ${esc(backend)}`, `  codeId: ${esc(it.id)}`, `  variant: ${esc(it.variant)}`,
            `  keyFile: ${esc(k.keyFile)}`, `  fp: ${esc(fp)}`, `  salt: ${esc(b64u(salt))}`, `  iv: ${esc(b64u(iv))}`, `  aad: ${esc(frontName)}`, `  created: ${esc(new Date().toISOString())}`, ""].join("\n");
        await api("/api/save", "POST", { path: `codes/names/${savedName.replace(/[^A-Za-z0-9_.-]/g, "_")}.coffee`, text: manifest, generated: true });
        return { title: "Nombre encriptado", detail: `Frontend: ${it.variant} · Backend: ${backend.slice(0, 28)}…`, name: savedName, size: f.size, path: s.path, external: s.external, keyFile: k.keyFile, bytes: data, type: f.type, secretName: f.name };
    }
    async doNameRestore(f, i, n) {
        var _a;
        const row = (((_a = this.state.inspect) === null || _a === void 0 ? void 0 : _a.rows) || []).find((r) => r.name === f.name);
        if (!(row === null || row === void 0 ? void 0 : row.manifest))
            throw new Error(`Sin registro de nombre para ${f.name}`);
        this.progress(`[${i + 1}/${n}] Leyendo registro y clave`, i / n + .3 / n);
        const m = parseCoffeeCode(String((await api("/api/read?path=" + encodeURIComponent(row.manifest))).text)).fields;
        const kv = parseCoffeeCode(String((await api("/api/read?path=" + encodeURIComponent(m.keyFile))).text)).fields.value;
        if (!kv)
            throw new Error("No se encontró el código clave " + m.keyFile);
        const { key, fp } = await vaultKeys(kv, b64ud(m.salt), "name", m.codeId);
        if (fp !== m.fp)
            throw new Error("La clave no corresponde a este registro.");
        let real;
        try {
            real = td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ud(m.iv), additionalData: te.encode(m.aad || m.frontName) }, key, b64ud(m.backendName)));
        }
        catch (e) {
            throw new Error("El nombre cifrado fue alterado (AES-GCM).");
        }
        this.progress(`[${i + 1}/${n}] Guardando con su nombre real`, i / n + .8 / n);
        const data = new Uint8Array(await f.arrayBuffer());
        const s = await vaultSave("restored", real, data);
        return { title: "Nombre restaurado", detail: `${f.name} → ${real}`, name: real, size: data.length, path: s.path, external: s.external, bytes: data, type: f.type };
    }
    // Exporta sin el gestor de descargas del navegador: copia directa a Descargas o diálogo nativo
    // «Guardar como» de Windows lanzado por la app. Si nada de eso es posible, descarga por HTTP.
    async exportResult(i, mode) {
        const r = this.state.results[i];
        if (!r)
            return;
        this.setState({ exporting: i });
        try {
            const out = await api("/api/export", "POST", { path: r.path, name: r.name, mode });
            if (out.cancelled) {
                this.setState({ exporting: -1 });
                return;
            }
            const results = this.state.results.slice();
            results[i] = { ...r, saved: out.saved };
            this.setState({ results, exporting: -1 });
            this.toast("ok", mode === "saveas" ? "Archivo guardado" : "Guardado en Descargas");
        }
        catch (e) {
            this.setState({ exporting: -1 });
            if (mode === "saveas" && /solo está disponible en Windows/.test((e === null || e === void 0 ? void 0 : e.message) || "")) {
                await this.exportResult(i, "downloads");
                return;
            }
            try {
                await downloadVaultFile(r.path, r.name, r.bytes, r.type);
                this.toast("ok", "Descarga iniciada en el navegador");
            }
            catch (e2) {
                this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo guardar");
            }
        }
    }
    copy(text, id) { var _a; (_a = navigator.clipboard) === null || _a === void 0 ? void 0 : _a.writeText(text).then(() => { this.setState({ copied: id }); setTimeout(() => this.setState({ copied: "" }), 1400); }, () => this.toast("err", "No se pudo copiar")); }
    // ── UI ──
    renderTabs() {
        const labels = VAULT_COPY[this.mode].tabs;
        const el = this.tabRefs[this.state.tab];
        const hl = el ? { transform: `translateX(${el.offsetLeft - 3}px)`, width: el.offsetWidth + "px" } : { width: "0px" };
        return h("div", { className: "vs-tabs", role: "tablist" }, h("span", { className: "vs-tabs-hl", style: hl, "aria-hidden": "true" }), labels.map((l, i) => h("button", { key: l, role: "tab", "aria-selected": this.state.tab === i, ref: (b) => { this.tabRefs[i] = b; }, className: "vs-tab" + (this.state.tab === i ? " on" : ""), onClick: () => this.setTab(i), disabled: this.state.busy }, l)));
    }
    renderPicker() {
        const all = this.props.app.hcIndex();
        const it = this.code();
        const q = this.state.q.trim().toLowerCase();
        const hits = q ? all.filter(x => x.hay.includes(q)).slice(0, 40) : [];
        const choose = (x) => this.setState({ codeId: x.id, q: "", pickOpen: false, pickIdx: 0 });
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "1"), "Código criptográfico", h("small", null, `${all.length.toLocaleString("es")} disponibles`)), h("div", { className: "vs-search" + (this.state.pickOpen && q ? " open" : "") }, ic("search", "small-icon"), h("input", { value: this.state.q, placeholder: "Buscar entre los 10.100 (AES, ChaCha20, HCV-00042, UUID…)", "aria-label": "Buscar código criptográfico", disabled: this.state.busy,
            onChange: (e) => { const v = e.target.value; this.setState({ q: v, pickOpen: true, pickIdx: 0 }); },
            onKeyDown: (e) => { if (!hits.length)
                return; if (e.key === "ArrowDown") {
                e.preventDefault();
                this.setState({ pickIdx: Math.min(hits.length - 1, this.state.pickIdx + 1) });
            }
            else if (e.key === "ArrowUp") {
                e.preventDefault();
                this.setState({ pickIdx: Math.max(0, this.state.pickIdx - 1) });
            }
            else if (e.key === "Enter") {
                e.preventDefault();
                choose(hits[this.state.pickIdx]);
            } } }), q ? h("span", { className: "vs-kbd" }, `${hits.length}${hits.length === 40 ? "+" : ""}`) : null), this.state.pickOpen && q ? h("div", { className: "vs-results", role: "listbox" }, hits.length ? hits.map((x, i) => h("button", { key: x.id, role: "option", "aria-selected": i === this.state.pickIdx, className: "vs-result" + (i === this.state.pickIdx ? " on" : ""), onMouseEnter: () => this.setState({ pickIdx: i }), onClick: () => choose(x) }, h("span", { className: "vs-variant" }, x.variant), h("span", { className: "truncate", style: { flex: 1 } }, x.label), h("small", { className: "truncate" }, x.catLabel))) : h("div", { className: "vs-noresult" }, "Sin resultados")) : null, !q ? h("div", { className: "vs-chips" }, QUICK_CODES.map(id => all.find(x => x.id === id)).filter(Boolean).map((x) => h("button", { key: x.id, className: "vs-chip" + (x.id === this.state.codeId ? " on" : ""), onClick: () => choose(x), disabled: this.state.busy }, x.label))) : null, it ? h("div", { className: "vs-code-card" }, h("span", { className: "vs-beam", "aria-hidden": "true" }), h("div", { className: "vs-code-icon" }, ic("lock")), h("div", { style: { minWidth: 0, flex: 1 } }, h("div", { className: "vs-code-top" }, h("span", { className: "vs-variant" }, it.variant), h("span", { className: "vs-cat truncate" }, it.catLabel)), h("strong", { className: "truncate", title: it.label }, it.label), h("small", { className: "truncate" }, [it.std, it.entropy, it.engine].filter(Boolean).join(" · "))), h("span", { className: "vs-ready" }, ic("check", "small-icon"), "Seleccionado")) : null, it && entropyBits(it.entropy) > 0 && entropyBits(it.entropy) < 80 ? h("div", { className: "vs-warn" }, ic("info", "small-icon"), `Entropía baja (${it.entropy}): este código es débil como clave. Para proteger archivos usa uno de 128 bits o más (p. ej. AES-256 Key).`) : null);
    }
    renderDrop() {
        const files = this.state.files;
        const multi = this.mode === "name";
        const label = this.restoring ? (this.mode === "encrypt" ? "Suelta el archivo .ocge cifrado" : this.mode === "blank" ? "Suelta el archivo «en blanco» para restaurarlo" : "Suelta los archivos con nombre encriptado") : (multi ? "Suelta uno o varios archivos" : "Suelta el archivo a cifrar");
        const hint = this.restoring ? "La clave se busca automáticamente en codes/keys/" : this.mode === "blank" ? "Imágenes → PNG en blanco · Texto → texto invisible · PDF → página en blanco · Máx. 64 MB" : "Cualquier tipo de archivo · Máx. 64 MB";
        const stepN = this.restoring ? "1" : "2";
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, stepN), this.restoring ? "Archivo a restaurar" : "Archivo"), h("label", { className: "vs-drop" + (this.state.drag ? " drag" : "") + (files.length ? " has" : ""), tabIndex: 0,
            onKeyDown: (e) => { var _a; if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                (_a = this.fileInput) === null || _a === void 0 ? void 0 : _a.click();
            } },
            onDragEnter: (e) => { e.preventDefault(); this.dragDepth++; this.setState({ drag: true }); },
            onDragLeave: (e) => { e.preventDefault(); this.dragDepth = Math.max(0, this.dragDepth - 1); if (!this.dragDepth)
                this.setState({ drag: false }); },
            onDragOver: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; },
            onDrop: (e) => { e.preventDefault(); this.dragDepth = 0; this.setState({ drag: false }); void this.takeFiles(e.dataTransfer.files); } }, h("input", { type: "file", className: "sr-only", multiple: multi, tabIndex: -1, ref: (el) => { this.fileInput = el; }, onChange: (e) => { const fl = e.target.files; void this.takeFiles(fl ? Array.from(fl) : null); e.target.value = ""; } }), h("span", { className: "vs-rim", "aria-hidden": "true" }, h("i", null), h("i", null), h("i", null)), h("span", { className: "vs-trail", "aria-hidden": "true" }), h("span", { className: "vs-drop-surface" }, files.length ? h("span", { className: "vs-filelist", key: "files" }, files.slice(0, 4).map((f, i) => h("span", { className: "vs-file", key: f.name + i, style: { animationDelay: i * 60 + "ms" } }, i === 0 && this.state.thumb ? h("img", { className: "vs-thumb", src: this.state.thumb, alt: "" }) : fileBadge(f.name), h("span", { style: { minWidth: 0, flex: 1, textAlign: "left" } }, h("strong", { className: "truncate" }, f.name), h("small", null, fmtBytes(f.size) + (f.type ? " · " + f.type : ""))), h("span", { className: "vs-file-ok" }, ic("check", "small-icon")))), files.length > 4 ? h("small", { className: "vs-more" }, `+${files.length - 4} más`) : null, h("small", { className: "vs-change" }, "Pulsa o suelta para cambiar"))
            : h("span", { className: "vs-idle", key: "idle" }, h("span", { className: "vs-idle-icon" }, ic(this.restoring ? "refresh" : "plus")), h("strong", null, label), h("small", null, "o ", h("u", null, "busca en tu equipo")), h("em", null, hint)))));
    }
    renderRestoreInfo() {
        const ins = this.state.inspect;
        if (!this.restoring || !ins)
            return null;
        if (this.mode === "name")
            return ins.rows ? h("div", { className: "vs-info" }, ins.rows.map((r) => h("div", { key: r.name, className: "vs-info-row" }, ic(r.manifest ? "check" : "x", "small-icon"), h("span", { className: "truncate" }, r.name), h("small", null, r.manifest ? "registro encontrado" : "sin registro")))) : null;
        if (!ins.ok)
            return null;
        const hd = ins.header;
        const keyFiles = this.props.app.state.files.filter(f => !f.dir && f.path.startsWith("codes/keys/"));
        return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Código clave"), h("div", { className: "vs-info" }, h("div", { className: "vs-info-row" }, ic("lock", "small-icon"), h("span", null, `${hd.code.variant} · ${hd.code.label}`), h("small", null, `${hd.alg} · ${new Date(hd.created).toLocaleString("es")}`)), h("div", { className: "vs-info-row" + (ins.keyFound ? "" : " warn") }, ic(ins.keyFound ? "check" : "info", "small-icon"), h("span", { className: "truncate", title: hd.keyFile }, hd.keyFile), h("small", null, ins.keyFound ? "clave encontrada" : "no está en este equipo"))), !ins.keyFound ? h("div", { className: "vs-keypick" }, h("select", { value: this.state.keyChoice, onChange: (e) => this.setState({ keyChoice: e.target.value }), "aria-label": "Elegir archivo de clave" }, h("option", { value: "" }, "Elegir archivo de clave (codes/keys/…)"), keyFiles.map(f => h("option", { key: f.path, value: f.path }, f.path.replace("codes/keys/", "")))), h("textarea", { placeholder: "…o pega aquí el valor del código clave", value: this.state.keyPaste, rows: 2, onChange: (e) => this.setState({ keyPaste: e.target.value }), spellCheck: false })) : null);
    }
    renderAction() {
        const it = this.code();
        const files = this.state.files;
        const ins = this.state.inspect;
        const canRestore = this.restoring && files.length && (ins === null || ins === void 0 ? void 0 : ins.ok) && (this.mode === "name" || ins.keyFound || this.state.keyChoice || this.state.keyPaste.trim());
        const can = !this.state.busy && (this.restoring ? !!canRestore : !!(files.length && it));
        const verb = (this.restoring ? (this.mode === "encrypt" ? "Descifrar" : "Restaurar") : this.mode === "encrypt" ? "Cifrar" : this.mode === "blank" ? "Convertir" : files.length > 1 ? `Encriptar ${files.length} nombres` : "Encriptar nombre") + " y abrir carpeta";
        return h("div", { className: "vs-action" }, this.mode === "name" && !this.restoring ? h("label", { className: "vs-switch" }, h("input", { type: "checkbox", checked: this.state.keepExt, onChange: (e) => this.setState({ keepExt: e.target.checked }) }), h("span", { className: "vs-switch-track", "aria-hidden": "true" }, h("span", null)), "Conservar extensión") : h("span", { className: "vs-action-note" }, this.restoring ? "Se verifica la huella de la clave y la integridad AES-GCM." : `Se generará un código nuevo ${it ? it.variant : ""} como clave.`), h("button", { className: "vs-primary" + (this.state.busy ? " busy" : ""), disabled: !can, onClick: () => void this.run() }, this.state.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), this.state.busy ? "Procesando…" : verb));
    }
    renderProgress() {
        if (!this.state.busy && !this.state.results.length)
            return null;
        const p = this.state.progress;
        return h("div", { className: "vs-progress" }, h("div", { className: "vs-progress-head" }, h("span", { className: "truncate" }, this.state.step), h("span", { className: "vs-pct" }, Math.round(p * 100) + "%")), h("div", { className: "vs-track", role: "progressbar", "aria-valuenow": Math.round(p * 100), "aria-valuemin": 0, "aria-valuemax": 100 }, h("span", { className: "vs-fill", style: { transform: `scaleX(${p})` } }), this.state.busy ? h("span", { className: "vs-indet" }) : null));
    }
    renderResults() {
        const rs = this.state.results;
        if (!rs.length)
            return null;
        return h("div", { className: "vs-results-list" }, rs.map((r, i) => h("div", { className: "vs-result-card", key: i, style: { animationDelay: i * 70 + "ms" } }, h("div", { className: "vs-result-top" }, fileBadge(r.name), h("div", { style: { minWidth: 0, flex: 1 } }, h("span", { className: "vs-result-title" }, ic("check", "small-icon"), r.title), h("strong", { className: "truncate", title: r.name }, r.name), h("small", { className: "truncate" }, `${fmtBytes(r.size)} · ${r.detail}`)), h("div", { className: "vs-result-btns" }, h("button", { className: "vs-btn", title: "Mostrar el archivo en el Explorador", onClick: () => void api("/api/reveal", "POST", { path: r.path }).then(() => this.toast("ok", "Carpeta abierta"), (e) => this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir la carpeta")) }, ic("folder", "small-icon"), "Abrir carpeta"), h("button", { className: "vs-btn", title: "Elegir carpeta y nombre (diálogo de Windows)", disabled: this.state.exporting === i, onClick: () => void this.exportResult(i, "saveas") }, ic("folder", "small-icon"), "Guardar como…"), h("button", { className: "vs-btn primary", title: "Guardar directamente en tu carpeta Descargas", disabled: this.state.exporting === i, onClick: () => void this.exportResult(i, "downloads") }, this.state.exporting === i ? h("span", { className: "vs-spin dark", "aria-hidden": "true" }) : ic("save", "small-icon"), "Descargar"))), r.saved ? h("div", { className: "vs-kv saved" }, h("span", null, "Descargado en"), h("code", { className: "truncate", title: r.saved }, r.saved), h("button", { className: "vs-copy", "aria-label": "Mostrar en el Explorador", title: "Mostrar en el Explorador", onClick: () => void api("/api/reveal-export", "POST", { path: r.saved }).catch((e) => this.toast("err", (e === null || e === void 0 ? void 0 : e.message) || "No se pudo abrir la carpeta")) }, ic("folder", "small-icon"))) : null, r.secretName ? h("div", { className: "vs-kv" }, h("span", null, "Nombre original (cifrado en el registro)"), h("code", { className: "vs-blur", tabIndex: 0, title: "Pasa el cursor para ver" }, r.secretName)) : null, h("div", { className: "vs-kv" }, h("span", null, "Guardado en"), h("code", { className: "truncate" }, r.path), h("button", { className: "vs-copy", "aria-label": "Copiar ruta", onClick: () => this.copy(r.path, "p" + i) }, ic(this.state.copied === "p" + i ? "check" : "copy", "small-icon"))), r.external ? h("div", { className: "vs-kv" }, h("span", null, "Carpeta (cr in)"), h("code", { className: "truncate", title: r.external }, r.external), h("button", { className: "vs-copy", "aria-label": "Copiar ruta", onClick: () => this.copy(r.external, "x" + i) }, ic(this.state.copied === "x" + i ? "check" : "copy", "small-icon"))) : null, r.keyFile ? h("div", { className: "vs-kv key" }, h("span", null, "Código clave"), h("code", { className: "truncate", title: r.keyFile }, r.keyFile), h("button", { className: "vs-copy", "aria-label": "Ver en el visualizador", title: "Ver en el visualizador", onClick: () => { this.props.onClose(); this.props.app.openViewer(r.keyFile); } }, ic("branch", "small-icon"))) : null, r.note ? h("p", { className: "vs-note" }, ic("info", "small-icon"), r.note) : null)));
    }
    render() {
        const c = VAULT_COPY[this.mode];
        return h("div", { className: "vs-overlay" + (this.state.closing ? " out" : ""), onMouseDown: (e) => { if (e.target === e.currentTarget && !this.state.busy)
                this.close(); } }, h("section", { className: "vs-dialog" + (this.state.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "vs-title" }, h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic(c.icon)), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "vs-title" }, c.title), h("p", null, c.desc)), outboxBtn(this, "Archivo · bóveda", "Archivo"), h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", title: "Cerrar (Esc)", onClick: () => this.close(), disabled: this.state.busy }, ic("x", "small-icon"))), this.renderTabs(), h("div", { className: "vs-body" }, !this.restoring ? this.renderPicker() : null, this.renderDrop(), this.renderRestoreInfo(), this.state.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), this.state.error) : null, this.renderProgress(), this.renderResults()), h("footer", { className: "vs-foot" }, this.renderAction())), this.state.toast ? h("div", { className: "vs-toast " + this.state.toast.kind, key: this.state.toast.id, role: "status" }, ic(this.state.toast.kind === "ok" ? "check" : "info", "small-icon"), this.state.toast.text) : null);
    }
}
function entropyBits(s) { const m = /(\d+(?:\.\d+)?)\s*(?:-?\s*)bits?/i.exec(s || ""); return m ? Number(m[1]) : 0; }
function fileBadge(name) {
    const ext = (extOf(name) || "file").slice(0, 4).toUpperCase();
    const hue = Array.from(ext).reduce((a, ch) => a + ch.charCodeAt(0) * 37, 0) % 360;
    return h("span", { className: "vs-badge", "aria-hidden": "true" }, ic("file"), h("b", { style: { background: `hsl(${hue} 55% 42%)` } }, ext));
}
