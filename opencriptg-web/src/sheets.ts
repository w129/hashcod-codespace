// Registros: hojas de cálculo con Univer (Apache-2.0, © DreamNum Co., Ltd.) empaquetado sin conexión en
// /univer/ y mostrado en un iframe del mismo origen. Cada libro se guarda solo, cifrado en la base interna.
// Patrones de referencia: barra lateral con lista y plantillas y estado de guardado (Watermelon UI, Beautiful UI),
// adaptados a los tokens .vs-* / .eoc-* del proyecto.

const SH_ACCEPT = ".xlsx,.xlsm,.ods,.csv,.tsv";
const SH_SAVE_DELAY = 1200;

class SheetsStudio extends ToolDialog {
  frame: HTMLIFrameElement | null = null; fileIn: HTMLInputElement | null = null;
  ready = false; pending: Record<string, (snap: any) => void> = {}; seq = 0; saveTimer = 0; saving: Promise<void> | null = null; dirtyGen = 0;
  constructor(props: any) {
    super(props);
    this.state = { ...this.state, list: null, templates: [], cur: null, status: "idle", savedAt: "", q: "", name: "", loading: false, docs: null, pane: "list", confirmDel: 0, drag: false };
  }
  componentDidMount() {
    super.componentDidMount(); window.addEventListener("message", this.onMsg);
    void this.loadList(); void api("/api/sheets", "POST", { action: "templates" }).then((r: any) => this.setState({ templates: r.templates }), () => { });
  }
  componentWillUnmount() { super.componentWillUnmount(); window.removeEventListener("message", this.onMsg); clearTimeout(this.saveTimer); }
  onKey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void this.saveNow(); return; }
    if (e.key === "Escape" && !this.state.busy && !(e as any).ocgHandled && document.activeElement !== this.frame) { e.preventDefault(); this.close(); }
  };
  async close() {
    if (this.state.closing) return;
    try { await this.saveNow(); } catch { }
    super.close();
  }
  onMsg = (e: MessageEvent) => {
    if (e.origin !== location.origin || !this.frame || e.source !== this.frame.contentWindow) return;
    const m: any = e.data || {};
    if (m.type === "ready") { this.ready = true; if (this.state.cur) this.post({ type: "load", snapshot: this.state.cur.snapshot, dark: true }); }
    else if (m.type === "loaded") this.setState({ loading: false });
    else if (m.type === "dirty") this.markDirty();
    else if (m.type === "data") { const f = this.pending[m.id]; delete this.pending[m.id]; f?.(m.snapshot); }
  };
  post(m: any) { this.frame?.contentWindow?.postMessage(m, location.origin); }
  snapshot(): Promise<any> {
    return new Promise((ok, bad) => {
      if (!this.ready) { bad(new Error("La hoja aún no está lista")); return; }
      const id = "g" + (++this.seq); const t = window.setTimeout(() => { delete this.pending[id]; bad(new Error("La hoja no respondió")); }, 8000);
      this.pending[id] = (s: any) => { clearTimeout(t); ok(s); }; this.post({ type: "get", id });
    });
  }
  async loadList() { try { const r = await api("/api/sheets", "POST", { action: "list" }); this.setState({ list: r.sheets }); } catch (e: any) { this.setState({ list: [], listErr: e?.message }); } }
  markDirty() {
    if (!this.state.cur) return;
    this.dirtyGen++; this.setState({ status: "dirty" });
    clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => void this.saveNow(), SH_SAVE_DELAY);
  }
  async saveNow(): Promise<void> {
    clearTimeout(this.saveTimer);
    if (this.saving) { await this.saving; }
    if (!this.state.cur || this.state.status !== "dirty") return;
    const gen = this.dirtyGen; const id = this.state.cur.sheet.id;
    this.saving = (async () => {
      this.setState({ status: "saving" });
      try {
        const snap = await this.snapshot();
        const r = await api("/api/sheets", "POST", { action: "save", id, snapshot: snap });
        if (this.state.cur?.sheet.id === id) this.setState((s: any) => ({ status: this.dirtyGen === gen ? "saved" : "dirty", savedAt: r.sheet.ts, cur: { ...s.cur, sheet: r.sheet }, list: (s.list || []).map((x: any) => x.id === id ? r.sheet : x).sort((a: any, b: any) => b.ts.localeCompare(a.ts)) }));
        if (this.dirtyGen !== gen) { clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => void this.saveNow(), SH_SAVE_DELAY); }
      } catch (e: any) { this.setState({ status: "error" }); this.toast("err", "No se pudo guardar: " + (e?.message || e)); }
    })();
    try { await this.saving; } finally { this.saving = null; }
  }
  show(sheet: any, snapshot: any) {
    this.setState({ cur: { sheet, snapshot }, name: sheet.name, status: "saved", savedAt: sheet.ts, loading: true, pane: "list", confirmDel: 0 });
    if (this.ready) this.post({ type: "load", snapshot, dark: true });
  }
  async openSheet(id: number) {
    if (this.state.cur?.sheet.id === id) return;
    await this.saveNow();
    this.setState({ loading: true });
    try { const r = await api("/api/sheets", "POST", { action: "get", id }); this.show(r.sheet, r.snapshot); }
    catch (e: any) { this.setState({ loading: false }); this.toast("err", e?.message || "No se pudo abrir"); }
  }
  async create(body: any, msg: string) {
    await this.saveNow(); this.setState({ busy: true });
    try {
      const r = await api("/api/sheets", "POST", body);
      this.setState((s: any) => ({ busy: false, list: [r.sheet, ...(s.list || [])] }));
      this.show(r.sheet, r.snapshot); this.toast("ok", msg);
    } catch (e: any) { this.setState({ busy: false }); this.toast("err", e?.message || "No se pudo crear"); }
  }
  readB64(f: File): Promise<string> { return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => bad(new Error("No se pudo leer el archivo")); r.readAsDataURL(f); }); }
  async importFile(f: File) {
    if (!/\.(xlsx|xlsm|ods|csv|tsv)$/i.test(f.name)) { this.toast("err", "Formato no admitido: usa .xlsx, .ods, .csv o .tsv"); return; }
    if (f.size > 20 * 1048576) { this.toast("err", "El archivo supera 20 MB"); return; }
    try { const data = await this.readB64(f); await this.create({ action: "import", name: f.name, data }, "Importado · se guardará automáticamente"); }
    catch (e: any) { this.toast("err", e?.message || "No se pudo importar"); }
  }
  async loadDocs() {
    this.setState({ pane: "docs", docs: null });
    try { const r = await api("/api/docs", "POST", { action: "list", q: "" }); this.setState({ docs: (r.items || []).filter((d: any) => /\.(xlsx|xlsm|ods|csv|tsv)$/i.test(d.name)) }); }
    catch (e: any) { this.setState({ docs: [], docsErr: e?.message }); }
  }
  async rename() {
    const cur = this.state.cur; const name = this.state.name.trim();
    if (!cur || !name || name === cur.sheet.name) { this.setState({ name: cur?.sheet.name || "" }); return; }
    await this.saveNow();
    try { const r = await api("/api/sheets", "POST", { action: "rename", id: cur.sheet.id, name }); this.setState((s: any) => ({ cur: { ...s.cur, sheet: r.sheet }, list: (s.list || []).map((x: any) => x.id === r.sheet.id ? r.sheet : x) })); this.toast("ok", "Nombre cambiado"); }
    catch (e: any) { this.toast("err", e?.message || "No se pudo renombrar"); }
  }
  async duplicate() {
    const cur = this.state.cur; if (!cur) return; await this.saveNow();
    try { const r = await api("/api/sheets", "POST", { action: "duplicate", id: cur.sheet.id }); this.setState((s: any) => ({ list: [r.sheet, ...(s.list || [])] })); await this.openSheet(r.sheet.id); this.toast("ok", "Copia creada"); }
    catch (e: any) { this.toast("err", e?.message || "No se pudo duplicar"); }
  }
  async remove() {
    const cur = this.state.cur; if (!cur) return;
    if (this.state.confirmDel !== cur.sheet.id) { this.setState({ confirmDel: cur.sheet.id }); return; }
    clearTimeout(this.saveTimer);
    try {
      await api("/api/sheets", "POST", { action: "delete", id: cur.sheet.id });
      this.setState((s: any) => ({ cur: null, status: "idle", confirmDel: 0, list: (s.list || []).filter((x: any) => x.id !== cur.sheet.id) })); this.toast("ok", "Registro borrado");
    } catch (e: any) { this.toast("err", e?.message || "No se pudo borrar"); }
  }
  async exportAs(format: string, mode: string) {
    const cur = this.state.cur; if (!cur) return;
    try {
      let snap: any = null; try { snap = await this.snapshot(); } catch { }
      const r = await api("/api/sheets", "POST", { action: "export", id: cur.sheet.id, format, mode, snapshot: snap });
      if (mode === "folder") { try { await revealSavedFile(r.saved.path, ""); this.toast("ok", "Guardado en " + r.saved.path + " · carpeta abierta"); } catch { this.toast("ok", "Guardado en " + r.saved.path); } return; }
      if (!r.cancelled) this.toast("ok", "Guardado en " + r.saved);
    } catch (e: any) {
      if (mode === "saveas" && /501|diálogo|no disponible/i.test(e?.message || "")) { await this.exportAs(format, "downloads"); return; }
      this.toast("err", e?.message || "No se pudo exportar");
    }
  }
  statusPill() {
    const s = this.state;
    const map: Record<string, [string, string]> = { dirty: ["warn", "Cambios sin guardar"], saving: ["info", "Guardando…"], saved: ["ok", "Guardado cifrado · " + (s.savedAt ? relTime(s.savedAt) : "")], error: ["bad", "Error al guardar"], idle: ["", ""] };
    const [tone, text] = map[s.status] || map.idle;
    return text ? h("span", { className: "sh-status " + tone, role: "status", "aria-live": "polite" }, s.status === "saving" ? h("span", { className: "vs-spin" }) : h("i", null), text) : null;
  }
  renderSide() {
    const s = this.state; const q = s.q.trim().toLowerCase();
    const list: any[] = (s.list || []).filter((x: any) => !q || x.name.toLowerCase().includes(q) || (x.source || "").toLowerCase().includes(q));
    const tpls = h("div", { className: "sh-tpls" }, (s.templates || []).map((t: any) => h("button", { key: t.id, className: "sh-tpl", disabled: s.busy, onClick: () => void this.create({ action: "new", template: t.id }, "Registro creado · se guardará automáticamente") },
      h("span", { className: "sh-tpl-ic" }, ic(t.id === "codigos" ? "key" : t.id === "gastos" ? "chart" : t.id === "incidencias" ? "shield" : t.id === "activos" ? "layers" : t.id === "blank" ? "plus" : "grid", "small-icon")),
      h("span", { className: "dm-q-t" }, h("strong", { className: "truncate" }, t.name), h("small", null, t.desc)))));
    const imp = h("div", { className: "sh-import" + (s.drag ? " over" : ""), tabIndex: 0, role: "button", "aria-label": "Importar hoja de cálculo", onClick: () => this.fileIn?.click(),
      onKeyDown: (e: any) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.fileIn?.click(); } },
      onDragOver: (e: any) => { e.preventDefault(); if (!s.drag) this.setState({ drag: true }); }, onDragLeave: () => this.setState({ drag: false }),
      onDrop: (e: any) => { e.preventDefault(); this.setState({ drag: false }); const f = e.dataTransfer.files?.[0]; if (f) void this.importFile(f); } },
      h("input", { type: "file", accept: SH_ACCEPT, hidden: true, ref: (el: any) => { this.fileIn = el; }, onChange: (e: any) => { const f = e.target.files?.[0]; if (f) void this.importFile(f); e.target.value = ""; } }),
      ic("folder", "small-icon"), h("span", null, h("strong", null, "Importar archivo"), h("small", null, ".xlsx · .ods · .csv · .tsv")));
    let body: any;
    if (s.pane === "new") body = [h("p", { key: "h", className: "sh-hint" }, "Elige una plantilla. El registro se guarda cifrado en este equipo mientras escribes."), h("div", { key: "t" }, tpls), h("div", { key: "i" }, imp),
      h("button", { key: "d", className: "vs-btn sh-wide", onClick: () => void this.loadDocs() }, ic("db", "small-icon"), "Abrir una hoja de la biblioteca de Documentos")];
    else if (s.pane === "docs") body = !s.docs ? h("div", { className: "vs-noresult" }, h("span", { className: "vs-spin" })) : !s.docs.length ? h("div", { className: "vs-noresult" }, ic("grid"), h("strong", null, "No hay hojas en Documentos"), h("span", null, s.docsErr || "Convierte un .xlsx, .ods o .csv en Documentos → Convertir a Markdown y aparecerá aquí.")) :
      h("div", { className: "sh-list" }, s.docs.map((d: any) => h("button", { key: d.id, className: "sh-item", onClick: () => void this.create({ action: "fromDoc", docId: d.id }, "Abierto como registro · se guardará automáticamente") },
        h("span", { className: "dm-fmt sm" }, (d.name.split(".").pop() || "").toUpperCase()), h("span", { className: "dm-q-t" }, h("strong", { className: "truncate" }, d.name), h("small", null, relTime(d.ts))))));
    else body = [h("div", { key: "s", className: "vs-search" }, ic("search", "small-icon"), h("input", { value: s.q, placeholder: "Buscar registros…", "aria-label": "Buscar registros", onChange: (e: any) => this.setState({ q: e.target.value }) })),
      !s.list ? h("div", { key: "l", className: "vs-noresult" }, h("span", { className: "vs-spin" })) : !list.length ? h("div", { key: "e", className: "vs-noresult" }, ic("grid"), h("strong", null, s.list.length ? "Sin resultados" : "Aún no hay registros"), h("span", null, s.list.length ? "Prueba con otro nombre." : "Crea uno con «Nuevo registro» o importa un Excel.")) :
        h("div", { key: "l", className: "sh-list" }, list.map((x: any) => h("button", { key: x.id, className: "sh-item" + (s.cur?.sheet.id === x.id ? " on" : ""), onClick: () => void this.openSheet(x.id) },
          h("span", { className: "sh-item-ic" }, ic("grid", "small-icon")),
          h("span", { className: "dm-q-t" }, h("strong", { className: "truncate" }, x.name), h("small", { className: "truncate" }, `${x.cells.toLocaleString("es")} celdas · ${x.sheets} hoja${x.sheets === 1 ? "" : "s"} · ${relTime(x.ts)}`)))))];
    return h("aside", { className: "sh-side" },
      h("div", { className: "sh-side-head" }, s.pane === "list" ? h("button", { className: "vs-primary sh-wide", onClick: () => this.setState({ pane: "new" }) }, ic("plus", "small-icon"), "Nuevo registro")
        : h("button", { className: "vs-btn sh-wide", onClick: () => this.setState({ pane: "list" }) }, ic("right", "small-icon flip"), "Volver a mis registros")),
      h("div", { className: "sh-side-body" }, body));
  }
  renderMain() {
    const s = this.state; const cur = s.cur;
    const frame = h("div", { className: "sh-frame-wrap" + (cur ? "" : " hidden") },
      h("iframe", { className: "sh-frame", title: "Hoja de cálculo", src: ocgUrl("/univer/sheet.html?dark=1"), ref: (el: any) => { this.frame = el; } }),
      cur && s.loading ? h("div", { className: "sh-loading" }, h("span", { className: "vs-spin" }), "Abriendo la hoja…") : null);
    const empty = cur ? null : h("div", { className: "sh-empty" },
      h("span", { className: "sh-empty-ic" }, ic("grid")), h("h3", null, "Tus registros, en una hoja de cálculo"),
      h("p", null, "Fórmulas, formato, filtros y ordenación como en Excel. Cada cambio se guarda solo y cifrado en este equipo; cuando quieras, expórtalo a .xlsx o .csv."),
      h("div", { className: "sh-empty-tpls" }, (s.templates || []).slice(0, 6).map((t: any) => h("button", { key: t.id, className: "sh-chip", disabled: s.busy, onClick: () => void this.create({ action: "new", template: t.id }, "Registro creado · se guardará automáticamente") }, t.name))));
    const bar = cur ? h("div", { className: "sh-bar" },
      h("input", { className: "sh-name", value: s.name, maxLength: 120, "aria-label": "Nombre del registro", onChange: (e: any) => this.setState({ name: e.target.value }), onBlur: () => void this.rename(), onKeyDown: (e: any) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { (e as any).nativeEvent.ocgHandled = true; this.setState({ name: cur.sheet.name }); } } }),
      this.statusPill(),
      h("span", { className: "sh-spacer" }),
      s.status === "dirty" || s.status === "error" ? h("button", { className: "vs-btn", onClick: () => void this.saveNow(), title: "Ctrl+S" }, ic("save", "small-icon"), "Guardar ahora") : null,
      h("button", { className: "vs-btn", onClick: () => void this.exportAs("xlsx", "saveas"), title: "Guardar como .xlsx (Excel)" }, ic("save", "small-icon"), ".xlsx"),
      h("button", { className: "vs-btn", onClick: () => void this.exportAs("csv", "saveas"), title: "Primera hoja como .csv" }, ".csv"),
      h("button", { className: "vs-btn", onClick: () => void this.exportAs("xlsx", "folder"), title: "Guardar en codes/hojas y abrir la carpeta" }, ic("folder", "small-icon"), "Carpeta"),
      h("button", { className: "vs-btn icon-only", onClick: () => void this.duplicate(), title: "Duplicar", "aria-label": "Duplicar" }, ic("copy", "small-icon")),
      h("button", { className: "vs-btn icon-only" + (s.confirmDel === cur.sheet.id ? " danger" : ""), onClick: () => void this.remove(), onBlur: () => this.setState({ confirmDel: 0 }), title: "Borrar", "aria-label": s.confirmDel === cur.sheet.id ? "Pulsa otra vez para borrar" : "Borrar" }, s.confirmDel === cur.sheet.id ? "¿Borrar?" : ic("x", "small-icon"))) : null;
    const meta = cur ? h("div", { className: "sh-meta" }, h("span", null, cur.sheet.source || "registro"), h("span", null, `${cur.sheet.cells.toLocaleString("es")} celdas`), h("span", { title: cur.sheet.sha }, "SHA-256 " + (cur.sheet.sha || "").slice(0, 12) + "…"), h("span", null, "Ctrl+S guarda al momento")) : null;
    return h("div", { className: "sh-main" }, bar, empty, frame, meta);
  }
  render() {
    const engines = h("div", { className: "eoc-engines" }, h("span", { className: "eoc-engine on" }, "Univer 1.5 · Apache-2.0 · sin conexión"), h("span", { className: "eoc-engine on" }, "Fórmulas · formato · filtros"), h("span", { className: "eoc-engine on" }, "Guardado automático · SQLite cifrada"), h("span", { className: "eoc-engine on" }, "Exportación .xlsx / .csv propia"));
    return this.shell({ cls: "eoc-dialog sh-dialog", icon: "grid", tag: "XLS", title: "Registros", id: "sh-title", desc: "Lleva tus registros en hojas de cálculo: se guardan solos y cifrados en este equipo, y se pueden importar o exportar en Excel.", engines, body: h("div", { className: "sh-wrap" }, this.renderSide(), this.renderMain()) });
  }
}
