// Asistente de instalación de OpencriptG Desktop 10.1.0 (sin dependencias).
(function () {
  "use strict";
  const token = location.hash.slice(1);
  const uninstall = new URLSearchParams(location.search).get("modo") === "desinstalar";
  const $ = (id) => document.getElementById(id);
  const MB = (n) => (n / 1048576).toFixed(1).replace(".", ",") + " MB";
  const GB = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1).replace(".", ",") + " GB" : MB(n));
  let info = null, cur = "", poll = 0, finished = false;

  async function api(path, body) {
    const r = await fetch(path, { method: body === undefined ? "GET" : "POST", headers: { "X-Setup-Token": token, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Error " + r.status);
    return j;
  }
  setInterval(() => { api("/api/ping", {}).catch(() => {}); }, 2000);

  const FLOW = uninstall ? [["u1", "Confirmar"], ["s4", "Desinstalación"], ["s5", "Listo"]] : [["s1", "Bienvenida"], ["s2", "Licencia"], ["s3", "Opciones"], ["s4", "Instalación"], ["s5", "Listo"]];
  function show(id) {
    cur = id;
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("show", s.id === id));
    const idx = FLOW.findIndex((f) => f[0] === id);
    $("steps").innerHTML = FLOW.map((f, i) => `<li class="${i < idx ? "done" : i === idx ? "on" : ""}"><i>${i < idx ? "✓" : i + 1}</i>${f[1]}</li>`).join("");
    const prim = id === "u1" ? document.querySelector("#u1 [data-act=cancel]") : document.querySelector(`#${id} .btn.primary:not(:disabled)`); if (prim) setTimeout(() => prim.focus(), 50);
  }
  function closeAll(msg) {
    $("closedMsg").textContent = msg || "";
    $("closed").classList.remove("hidden");
    setTimeout(() => window.close(), 150);
  }
  async function cancel() {
    try { await api("/api/cancel", {}); } catch (e) { /* el instalador ya terminó */ }
    closeAll("La instalación se canceló. No se hizo ningún cambio.");
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
    const a = b.dataset.act; const i = FLOW.findIndex((f) => f[0] === cur);
    if (a === "next") show(FLOW[i + 1][0]);
    else if (a === "back") show(FLOW[i - 1][0]);
    else if (a === "cancel") cancel();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (cur === "s1" || cur === "s2" || cur === "s3" || cur === "u1")) cancel();
  });

  // ── licencia ──
  $("accept").addEventListener("change", (e) => { $("acceptNext").disabled = !e.target.checked; });
  fetch("/licencia.txt").then((r) => r.text()).then((t) => { $("lic").textContent = t; });

  // ── opciones ──
  let spaceT = 0;
  function checkDir() {
    clearTimeout(spaceT);
    spaceT = setTimeout(async () => {
      const dir = $("dir").value.trim();
      try {
        const r = await api("/api/space?dir=" + encodeURIComponent(dir));
        $("drive").textContent = r.drive || ""; $("free").textContent = r.freeBytes ? GB(r.freeBytes) : "—";
        const low = r.freeBytes && info && r.freeBytes < info.needBytes;
        const msg = r.invalid || (low ? "No hay espacio suficiente en esta unidad." : "");
        $("dirErr").textContent = msg; $("dirErr").classList.toggle("hidden", !msg); $("installBtn").disabled = !!msg;
      } catch (e) { /* sin conexión con el instalador */ }
    }, 250);
  }
  $("dir").addEventListener("input", checkDir);
  $("browse").addEventListener("click", async () => {
    $("browse").disabled = true;
    try { const r = await api("/api/browse", { dir: $("dir").value }); if (r.dir) { $("dir").value = r.dir; checkDir(); } }
    catch (e) { $("dirErr").textContent = e.message; $("dirErr").classList.remove("hidden"); }
    finally { $("browse").disabled = !info.canBrowse; }
  });

  // ── progreso ──
  const ICON = { ok: '<span class="st ok">✓</span>', skip: '<span class="st skip">–</span>', err: '<span class="st err">✕</span>', run: '<span class="spin"></span>', wait: '<span class="st">○</span>' };
  const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function render(j) {
    const p = Math.max(0, Math.min(100, j.percent || 0));
    $("pct").textContent = Math.floor(p) + " %"; $("barFill").style.width = p + "%"; $("bar").setAttribute("aria-valuenow", String(Math.floor(p)));
    $("eta").textContent = j.finished ? (j.error ? "Detenido" : j.cancelled ? "Cancelado" : "Completado") : j.remaining > 1 ? `Quedan unos ${Math.ceil(j.remaining)} segundos` : "Calculando…";
    if (j.total) { $("dlFile").textContent = "⇣ " + j.file; $("dlMeta").textContent = `${MB(j.done)} de ${MB(j.total)}${j.speed ? " · " + MB(j.speed) + "/s" : ""}`; }
    else if (uninstall) { $("dlFile").textContent = "Quitando OpencriptG Desktop"; $("dlMeta").textContent = ""; }
    $("tasks").innerHTML = (j.steps || []).map((s) => `<div class="${s.state}">${ICON[s.state] || ""}<span>${esc(s.label)}</span><small>${esc(s.detail || (s.state === "wait" ? "en cola" : s.state === "run" ? "en curso" : ""))}</small></div>`).join("");
  }
  async function watch() {
    let j;
    try { j = await api("/api/progress"); } catch (e) { poll = setTimeout(watch, 400); return; }
    if (j.idle) { poll = setTimeout(watch, 150); return; }
    render(j);
    if (!j.finished) { poll = setTimeout(watch, 150); return; }
    finished = true; $("pCancel").disabled = false;
    if (j.error) {
      $("bar").classList.add("bad"); $("pErr").textContent = j.error; $("pErr").classList.remove("hidden");
      $("pCancel").textContent = "Cerrar"; $("pNext").textContent = "Reintentar"; $("pNext").disabled = false; $("pNext").dataset.retry = "1";
      return;
    }
    if (j.cancelled) { closeAll("La instalación se canceló y se deshicieron los cambios."); return; }
    $("bar").classList.add("ok"); $("pNext").disabled = false; $("pCancel").classList.add("hidden");
    const sm = j.summary || {};
    if (uninstall) {
      $("f-title").textContent = "OpencriptG se desinstaló";
      $("f-lead").textContent = sm.purged ? "Se quitaron el programa y tus datos cifrados." : "Se quitó el programa. Tus datos cifrados se conservaron por si vuelves a instalarlo.";
      $("summary").innerHTML = `<div><span>Carpeta</span><b>${esc(sm.dir)}</b></div><div><span>Datos</span><b>${sm.purged ? "borrados" : "conservados"}</b></div>`;
      $("launchRow").classList.add("hidden"); $("f-hint").textContent = "Paso 3 de 3"; $("finish").textContent = "Cerrar";
    } else {
      const short = (d) => d.length > 30 ? "…" + d.slice(-28) : d;
      $("summary").innerHTML = `<div><span>Versión</span><b>${esc(sm.version)} · 64 bits</b></div><div><span>Ubicación</span><b title="${esc(sm.dir)}">${esc(short(sm.dir || ""))}</b></div><div><span>Componentes</span><b>${esc(sm.components)}</b></div><div><span>Accesos directos</span><b>${esc(sm.shortcuts)}</b></div>`;
    }
    setTimeout(() => show("s5"), 700);
  }
  function startWatch() {
    $("bar").classList.remove("ok", "bad"); $("pErr").classList.add("hidden"); $("barFill").style.width = "0";
    $("pNext").disabled = true; $("pNext").textContent = "Siguiente"; delete $("pNext").dataset.retry;
    $("pCancel").textContent = "Cancelar"; $("pCancel").classList.remove("hidden"); finished = false;
    show("s4"); clearTimeout(poll); watch();
  }
  $("pCancel").addEventListener("click", async () => {
    if (finished) { closeAll(""); try { await api("/api/cancel", {}); } catch (e) {} return; }
    $("pCancel").disabled = true; $("eta").textContent = "Cancelando…";
    try { await api("/api/cancel", {}); } catch (e) {}
  });
  $("pNext").addEventListener("click", () => {
    if ($("pNext").dataset.retry) { show(uninstall ? "u1" : "s3"); return; }
    show("s5");
  });
  $("installBtn").addEventListener("click", async () => {
    $("installBtn").disabled = true;
    try {
      await api("/api/install", { dir: $("dir").value.trim(), desktop: $("o-desk").checked, startMenu: $("o-menu").checked, autostart: $("o-auto").checked, java: $("o-java").checked });
      startWatch();
    } catch (e) { $("dirErr").textContent = e.message; $("dirErr").classList.remove("hidden"); }
    finally { $("installBtn").disabled = false; }
  });
  $("finish").addEventListener("click", async () => {
    $("finish").disabled = true;
    try { await api("/api/finish", { launch: !uninstall && $("launch").checked }); } catch (e) {}
    closeAll(uninstall ? "" : ($("launch").checked ? "OpencriptG se está abriendo." : ""));
  });

  // ── desinstalar ──
  $("purge").addEventListener("change", (e) => $("purgeWarn").classList.toggle("hidden", !e.target.checked));
  $("uBtn").addEventListener("click", async () => {
    $("uBtn").disabled = true;
    $("p-title").textContent = "Desinstalando OpencriptG Desktop"; $("p-lead").textContent = "Quitando el programa y sus accesos directos."; $("p-hint").textContent = "Paso 2 de 3";
    try { await api("/api/uninstall", { purge: $("purge").checked }); startWatch(); }
    catch (e) { alert(e.message); }
    finally { $("uBtn").disabled = false; }
  });

  // ── inicio ──
  api("/api/info").then((r) => {
    info = r;
    $("dir").value = r.dir; $("data").textContent = r.dataDir;
    $("need").textContent = MB(r.needBytes); $("drive").textContent = r.drive; $("free").textContent = r.freeBytes ? GB(r.freeBytes) : "—";
    $("browse").disabled = !r.canBrowse; if (!r.canBrowse) $("browse").title = "Disponible en Windows";
    $("javaInfo").textContent = r.java ? `· Java ${r.java} detectado` : "· Java no detectado (opcional)";
    if (r.previous && !uninstall) {
      const same = r.previous === r.version;
      $("upd").textContent = same ? `OpencriptG ${r.previous} ya está instalado en ${r.previousDir}: se reinstalará y tus datos se conservan.` : `Se encontró la versión ${r.previous} instalada en ${r.previousDir}: se actualizará a la ${r.version} y tus datos se conservan.`;
      $("upd").classList.remove("hidden"); $("installBtn").textContent = same ? "Reinstalar" : "Actualizar";
    }
    if (uninstall) {
      document.title = "Desinstalar OpencriptG Desktop";
      $("uInfo").innerHTML = `<div><span>Versión instalada</span><b>${esc(r.previous || "10.1.0")}</b></div><div><span>Carpeta</span><b title="${esc(r.previousDir || r.dir)}">${esc(r.previousDir || r.dir)}</b></div>`;
      show("u1");
    } else show("s1");
    checkDir();
  }).catch((e) => { $("closedMsg").textContent = "No se pudo conectar con el instalador: " + e.message; $("closed").classList.remove("hidden"); });
})();
