// Pull inyec — crea variables a partir de un código criptográfico generado.
// 1) eliges un código, 2) «tiras» de una parte —el nihi—, 3) la «inyectas» como variable
// (bóveda CEV cifrada o variable de proyecto). Reutiliza el selector de código de EocStudio.
// Patrón de selección por arrastre inspirado en Watermelon UI / Beautiful UI (adaptado a los tokens .vs-*).

type PullMode = "bytes" | "chars" | "field";

function pullSuggestName(label: string, id: string): string {
  const base = (id || label || "CODE").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "_$1").slice(0, 40);
  return (base || "CODE") + "_NIHI";
}

class PullStudio extends EocStudio {
  drag = -1;
  constructor(props: any) {
    super(props);
    this.state = { ...this.state, mode: "bytes" as PullMode, start: 0, len: 32, field: "", enc: "hex", name: "", nameTouched: false, target: "cev", project: "hashcod", env: "production", showVal: false };
  }
  toolIcon(): string { return "spark"; }
  componentDidMount() { super.componentDidMount(); window.addEventListener("mouseup", this.endDrag); }
  componentWillUnmount() { super.componentWillUnmount(); window.removeEventListener("mouseup", this.endDrag); }
  endDrag = () => { this.drag = -1; };
  set(patch: any) {
    const p = { ...patch };
    if (p.src) { // código nuevo: nihi por defecto = primeros 32 bytes y nombre sugerido
      p.start = 0; p.len = 32; p.field = ""; p.mode = this.state.mode === "field" ? "bytes" : this.state.mode;
      if (!this.state.nameTouched) p.name = pullSuggestName(p.src.label, p.src.codeId);
    }
    this.setState({ ...p, saved: null }, () => this.schedule());
  }
  async compute(save: boolean) {
    const s = this.state, src = s.src; if (!src) return;
    const my = ++this.seq; if (save) this.setState({ busy: true });
    try {
      const r = await api("/api/pullinyec", "POST", { value: src.value, codeId: src.codeId, variant: src.variant, label: src.label, file: src.file,
        mode: s.mode, start: Number(s.start) || 0, length: Number(s.len) || 0, field: s.field, encoding: s.enc, name: s.name.trim(), target: s.target, project: s.project.trim(), env: s.env.trim(), save });
      if (my !== this.seq && !save) return;
      const patch: any = { error: "", busy: false };
      if (save) {
        patch.preview = { ...s.preview, ...r, nihi: { ...s.preview?.nihi, ...r.nihi } };
        patch.saved = { ...r.saved, destination: r.destination };
        await this.props.app.refreshFiles();
        try { await revealSavedFile(r.saved.path, r.saved.external); this.toast("ok", `${s.name} inyectada · carpeta abierta con el registro`); }
        catch (e: any) { this.toast("err", `Inyectada, pero no se pudo abrir la carpeta: ${e?.message || e}`); }
      } else {
        patch.preview = r;
        if (s.mode === "field" && !s.field && r.fields?.length) { patch.field = r.fields[0].name; this.setState(patch, () => this.schedule()); return; }
      }
      this.setState(patch);
    } catch (e: any) { this.setState({ error: e?.message || String(e), busy: false }); if (save) this.toast("err", e?.message || "Error"); }
  }
  // ── selección del nihi ──
  total(): number { const p = this.state.preview; return this.state.mode === "chars" ? (p?.sourceChars || 0) : (p?.sourceBytes || 0); }
  pick(a: number, b: number) { const st = Math.min(a, b), en = Math.max(a, b); this.set({ start: st, len: en - st + 1 }); }
  preset(kind: string) {
    const t = this.total(); if (!t) return;
    const n = kind === "16" ? 16 : kind === "32" ? 32 : kind === "half" ? Math.max(1, t >> 1) : 16;
    if (kind === "last") this.set({ start: Math.max(0, t - 16), len: Math.min(16, t) });
    else if (kind === "half2") this.set({ start: t >> 1, len: t - (t >> 1) });
    else this.set({ start: 0, len: Math.min(n, t) });
  }
  renderNihi(p: any) {
    const s = this.state; const total = this.total();
    const st = Number(p?.start ?? s.start) || 0, ln = Number(p?.length ?? s.len) || 0;
    const MAXC = s.mode === "chars" ? 512 : 256;
    const cells: string[] = s.mode === "chars" ? Array.from(String(s.src?.value || "")).slice(0, MAXC) : (String(p?.sourceHex || "").match(/../g) || []).slice(0, MAXC);
    const fields: any[] = p?.fields || [];
    const cell = (v: string, i: number) => h("button", { key: i, className: "pi-cell" + (i >= st && i < st + ln ? " on" : "") + (i === st ? " first" : "") + (i === st + ln - 1 ? " last" : ""),
      title: `${s.mode === "chars" ? "carácter" : "byte"} ${i}${s.mode === "chars" ? "" : " · 0x" + v}`, "aria-label": `${s.mode === "chars" ? "carácter" : "byte"} ${i}`,
      onMouseDown: (e: any) => { e.preventDefault(); this.drag = i; this.pick(i, i); }, onMouseEnter: () => { if (this.drag >= 0) this.pick(this.drag, i); } },
      s.mode === "chars" ? (v === " " ? "␣" : v === "\n" ? "↵" : v) : v);
    return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "2"), "Nihi", h("small", null, p?.nihi ? p.nihi.desc : "la parte del código que se convierte en variable")),
      h("div", { className: "eoc-row" }, h("label", null, "Extraer"), segmented([["bytes", "Bytes"], ["chars", "Caracteres"], ["field", `Campo${fields.length ? " (" + fields.length + ")" : ""}`]], s.mode, v => this.set({ mode: v, start: 0, len: v === "chars" ? 43 : 32 }))),
      s.mode === "field" ? (fields.length ? h("div", { className: "pi-fields" }, fields.map(f => h("button", { key: f.name, className: "pi-field" + (s.field === f.name ? " on" : ""), onClick: () => this.set({ field: f.name }) },
        h("strong", null, f.name), h("small", null, `${f.bytes} B · ${f.encoding}`))))
        : h("div", { className: "vs-noresult" }, "Este código no es un paquete CLAVE=valor. Usa Bytes o Caracteres."))
        : h("div", null,
          h("div", { className: "eoc-row" }, h("label", null, "Desde"), h("input", { type: "number", min: 0, max: Math.max(0, total - 1), value: s.start, className: "eoc-n", "aria-label": "Posición inicial", onChange: (e: any) => this.set({ start: e.target.value }) }),
            h("label", { style: { marginLeft: "10px" } }, "Longitud"), h("input", { type: "number", min: 1, max: total || 1, value: s.len, className: "eoc-n", "aria-label": "Longitud del nihi", onChange: (e: any) => this.set({ len: e.target.value }) }),
            h("div", { className: "pi-presets" }, [["16", "Primeros 16"], ["32", "Primeros 32"], ["last", "Últimos 16"], ["half", "1.ª mitad"], ["half2", "2.ª mitad"]].map(([k, l]) => h("button", { key: k, className: "eoc-op", disabled: !total, onClick: () => this.preset(k) }, l)))),
          cells.length ? h("div", { className: "pi-grid" + (s.mode === "chars" ? " chars" : ""), role: "grid", "aria-label": "Arrastra para seleccionar el nihi" }, cells.map(cell)) : null,
          h("p", { className: "pi-hint" }, ic("info", "small-icon"), total > MAXC ? `Se muestran ${MAXC} de ${total}; usa Desde/Longitud para el resto. ` : "", "Arrastra sobre la rejilla para elegir el nihi.")));
  }
  renderVariable(p: any) {
    const s = this.state; const cv = p?.cev; const nameOk = /^[A-Z_][A-Z0-9_]{0,48}$/.test(s.name.trim());
    return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "3"), "Variable", h("small", null, s.target === "cev" ? "cifrada con AES-256-GCM" : "texto plano")),
      h("div", { className: "eoc-row" }, h("label", null, "Nombre"), h("input", { className: "pi-name" + (s.name && !nameOk ? " bad" : ""), value: s.name, spellCheck: false, placeholder: "API_SIGNING_KEY", "aria-label": "Nombre de la variable",
        onChange: (e: any) => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"); this.setState({ name: v, nameTouched: true, saved: null }); } })),
      h("div", { className: "eoc-row" }, h("label", null, "Formato"), segmented([["hex", "Hex"], ["base64", "Base64"], ["base64url", "B64url"], ["raw", "Tal cual"]], s.enc, v => this.set({ enc: v }))),
      h("div", { className: "eoc-row" }, h("label", null, "Destino"), segmented([["cev", "Bóveda cifrada"], ["project", "En claro"]], s.target, v => this.set({ target: v }))),
      s.target === "cev" ? h("div", null,
        h("div", { className: "eoc-row" }, h("label", null, "Ámbito"), h("input", { className: "pi-scope", value: s.project, "aria-label": "Proyecto", placeholder: "proyecto", onChange: (e: any) => this.setState({ project: e.target.value, saved: null }) }), h("span", { className: "pi-slash" }, "/"),
          h("input", { className: "pi-scope", value: s.env, "aria-label": "Entorno", placeholder: "entorno", onChange: (e: any) => this.setState({ env: e.target.value, saved: null }) })),
        cv && (!cv.exists || cv.locked) ? h("div", { className: "pi-cev warn" }, ic("lock", "small-icon"), h("span", null, cv.exists ? "La bóveda CEV está bloqueada." : "Aún no tienes bóveda CEV."), h("button", { className: "vs-btn", onClick: () => { this.props.onClose(); this.props.app.doAction("cev-cipher"); } }, ic("key", "small-icon"), cv.exists ? "Abrir en CEV-Cipher" : "Crear en CEV-Cipher"))
          : cv ? h("div", { className: "pi-cev ok" }, ic("shield", "small-icon"), h("span", null, "Bóveda abierta: el nihi se cifra con una clave derivada por HKDF para ", h("b", null, `${s.project || "default"}/${s.env || "default"}/${s.name || "…"}`), ".")) : null)
        : h("div", { className: "pi-cev warn" }, ic("info", "small-icon"), h("span", null, "Quedará legible en .ocg-variables.json. Úsalo solo para valores no secretos.")));
  }
  renderPreview(p: any) {
    const s = this.state; const n = p?.nihi; if (!n) return null;
    const val = String(n.value || ""); const shown = s.showVal ? val : val ? val.slice(0, 4) + "•".repeat(Math.max(0, Math.min(40, val.length - 4))) : "";
    const tile = (label: string, value: any, sub: string, good?: boolean | null) => h("div", { className: "eoc-tile" + (good === true ? " good" : good === false ? " bad" : "") }, h("span", null, label), h("strong", null, value), h("small", null, sub));
    return h("section", { className: "vs-step" }, h("div", { className: "vs-step-label" }, h("span", { className: "vs-num" }, "4"), "Vista previa", h("small", null, `${n.encoding} · ${n.chars} caracteres`)),
      val ? h("div", { className: "pi-value" }, h("span", { className: "vs-beam", "aria-hidden": "true" }), h("code", { title: s.showVal ? val : "Oculto" }, shown),
        h("button", { className: "vs-copy", "aria-label": s.showVal ? "Ocultar" : "Mostrar", title: s.showVal ? "Ocultar" : "Mostrar", onClick: () => this.setState({ showVal: !s.showVal }) }, ic(s.showVal ? "lock" : "search", "small-icon")),
        h("button", { className: "vs-copy", "aria-label": "Copiar nihi", title: "Copiar", onClick: () => { void navigator.clipboard?.writeText(val); this.toast("ok", "Nihi copiado"); } }, ic("copy", "small-icon"))) : null,
      h("div", { className: "eoc-tiles pi-tiles" },
        tile("Nihi", h(RollNum, { value: n.bytes }), "bytes extraídos"),
        tile("Seguridad", h(RollNum, { value: n.bitsMax }), "bits como máximo", n.bitsMax >= 128),
        tile("Entropía", h(RollNum, { value: n.entropyPerByte, digits: 3 }), "bits/byte observados"),
        tile("Huella", n.fp ? n.fp.slice(0, 8) : "—", n.fp ? "SHA-256 (64 bits)" : "omitida: nihi demasiado corto")),
      (p.warnings || []).map((w: string, i: number) => h("p", { key: i, className: "pi-warn" }, ic("info", "small-icon"), w)));
  }
  render() {
    const s = this.state, p = s.preview; const n = p?.nihi; const nameOk = /^[A-Z_][A-Z0-9_]{0,48}$/.test(s.name.trim());
    const cevBlocked = s.target === "cev" && (!p?.cev?.exists || p?.cev?.locked);
    const why = !s.src ? "Elige un código para empezar." : !n ? (p?.error || "Elige el nihi.") : !nameOk ? "Nombre: MAYÚSCULAS, dígitos y _." : cevBlocked ? "Abre la bóveda CEV para inyectar cifrado." : "Inyecta la variable y guarda su procedencia (sin el valor) en codes/pullinyec/.";
    return h("div", { className: "vs-overlay" + (s.closing ? " out" : ""), onMouseDown: (e: any) => { if (e.target === e.currentTarget && !s.busy) this.close(); } },
      h("section", { className: "vs-dialog eoc-dialog pi-dialog" + (s.closing ? " out" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": "pi-title" },
        h("header", { className: "vs-head" }, h("span", { className: "vs-head-icon" }, ic("spark")), h("div", { style: { minWidth: 0, flex: 1 } }, h("h2", { id: "pi-title" }, h("span", { className: "eoc-tag" }, "CEV"), "Pull inyec"),
          h("p", null, "Crea una variable a partir de un código generado: tira de una parte —el ", h("b", null, "nihi"), "— y la inyecta cifrada en la bóveda o como variable de proyecto.")),
          outboxBtn(this, "Pull inyec", "Pull inyec"),
          h("button", { className: "vs-close", "aria-label": "Cerrar (Esc)", onClick: () => this.close(), disabled: s.busy }, ic("x", "small-icon"))),
        h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Go · extracción e inyección"), h("span", { className: "eoc-engine on" }, "AES-256-GCM + HKDF · bóveda"), h("span", { className: "eoc-engine on" }, "TypeScript · interfaz")),
        h("div", { className: "vs-body" }, this.renderSource(),
          s.src && p ? this.renderNihi(p) : null,
          s.src && p?.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), p.error) : null,
          s.src && p ? this.renderVariable(p) : null,
          s.src && p ? this.renderPreview(p) : null,
          s.error ? h("div", { className: "vs-error", role: "alert" }, ic("info", "small-icon"), s.error) : null,
          s.saved?.destination ? h("div", { className: "vs-kv saved" }, h("span", null, "Inyectada en"), h("code", { className: "truncate", title: s.saved.destination }, s.saved.destination)) : null,
          this.renderSaved()),
        h("footer", { className: "vs-foot" }, h("div", { className: "vs-action" }, h("span", { className: "vs-action-note" }, why),
          h("button", { className: "vs-primary" + (s.busy ? " busy" : ""), disabled: !s.src || !n || !nameOk || cevBlocked || s.busy, onClick: () => void this.compute(true) },
            s.busy ? h("span", { className: "vs-spin", "aria-hidden": "true" }) : ic("folder", "small-icon"), s.busy ? "Inyectando…" : "Inyectar y abrir carpeta")))),
      s.toast ? h("div", { className: "vs-toast " + s.toast.kind, key: s.toast.id, role: "status" }, ic(s.toast.kind === "ok" ? "check" : "info", "small-icon"), s.toast.text) : null);
  }
}
