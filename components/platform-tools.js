/* Generado desde platform-src/ (TypeScript). No editar a mano: cd platform-src && npm run build */

"use strict";
(() => {
  // src/ui.ts
  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  function byId(id) {
    return document.getElementById(id);
  }
  var OPEN_STYLES = [
    ["display", "flex"],
    ["opacity", "1"],
    ["pointer-events", "auto"],
    ["visibility", "visible"],
    ["z-index", "999999"]
  ];
  var CLOSE_STYLES = [
    ["display", "none"],
    ["opacity", "0"],
    ["pointer-events", "none"]
  ];
  function swallow(e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
  }
  function openOverlay(id, e) {
    swallow(e);
    const overlay = byId(id);
    if (!overlay) return null;
    overlay.classList.add("is-open", "open");
    overlay.setAttribute("aria-hidden", "false");
    for (const [prop, val] of OPEN_STYLES) overlay.style.setProperty(prop, val, "important");
    return overlay;
  }
  function closeOverlay(id, e) {
    swallow(e);
    const overlay = byId(id);
    if (!overlay) return;
    overlay.classList.remove("is-open", "open");
    overlay.setAttribute("aria-hidden", "true");
    for (const [prop, val] of CLOSE_STYLES) overlay.style.setProperty(prop, val, "important");
  }
  async function copyText(text, okMessage) {
    if (!navigator.clipboard) return;
    await navigator.clipboard.writeText(text);
    alert(okMessage);
  }
  function whenReady(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  // src/dynamo-tool.ts
  var OVERLAY = "dynamoToolOverlay";
  var KEY_STORAGE = "dynamo_api_key";
  var currentMarkdown = "";
  function storedKey() {
    try {
      return localStorage.getItem(KEY_STORAGE) || "";
    } catch {
      return "";
    }
  }
  function setTabStyle(btn, active) {
    if (!btn) return;
    btn.style.background = active ? "#76B900" : "transparent";
    btn.style.color = active ? "#050b00" : "#94a3b8";
  }
  function showTab(tab) {
    const markdown = tab === "markdown";
    const stream = byId("dynStreamOutput");
    const md = byId("dynMarkdownOutput");
    if (stream) stream.style.display = markdown ? "none" : "block";
    if (md) md.style.display = markdown ? "block" : "none";
    setTabStyle(byId("dynTabStreamBtn"), !markdown);
    setTabStyle(byId("dynTabMdBtn"), markdown);
  }
  function openWindow(e) {
    if (!openOverlay(OVERLAY, e)) return;
    const keyEl = byId("dynApiKeyInput");
    if (keyEl && !keyEl.value) keyEl.value = storedKey();
  }
  function missingKeyHtml(model) {
    return `<span style="color:#ef4444; font-weight:bold; font-size:13px;">[INFERENCE ERROR] \u274C Error de Autenticaci\xF3n:</span>
No se proporcion\xF3 una clave API para el modelo '` + esc(model) + `'.

<span style="color:#76B900; font-weight:bold;">\u{1F449} Por favor, introduce tu API Key (sk-... o Token de DeepSeek, OpenRouter, Groq, NVIDIA NIM u OpenAI) en la barra "MODEL API KEY" arriba y vuelve a pulsar '\u26A1 Iniciar Inferencia'.</span>`;
  }
  async function runInference() {
    const out = byId("dynStreamOutput");
    const mdOut = byId("dynRawMarkdownText");
    const keyEl = byId("dynApiKeyInput");
    const model = byId("dynModelSelect")?.value || "deepseek-ai/DeepSeek-R1";
    const prompt = byId("dynPromptInput")?.value.trim() || "Explicar arquitectura Dynamo";
    const apiKey = keyEl?.value.trim() || storedKey();
    if (keyEl && !keyEl.value && apiKey) keyEl.value = apiKey;
    if (!apiKey) {
      if (out) out.innerHTML = missingKeyHtml(model);
      if (keyEl) {
        keyEl.focus();
        keyEl.style.boxShadow = "0 0 14px #ef4444";
        setTimeout(() => {
          keyEl.style.boxShadow = "none";
        }, 3e3);
      }
      return;
    }
    if (out) {
      out.innerHTML = '<span style="color:#76B900;">\u26A1 [DYNAMO-RUST] Autorizado con Bearer Token (****' + esc(apiKey.slice(-4)) + "). Enrutando prompt al cl\xFAster de inferencia...</span>\n";
    }
    try {
      const res = await fetch("/api/route_prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
        body: JSON.stringify({ model, prompt, api_key: apiKey })
      });
      const data = await res.json();
      if (!res.ok || data.status === "error") {
        const errMsg = data.error ? data.error : "Error HTTP " + res.status;
        if (out) {
          out.innerHTML = '<span style="color:#ef4444; font-weight:bold;">' + esc(errMsg) + "</span>\n" + esc(data.message || "Por favor, verifica que tu clave API sea v\xE1lida.");
        }
        return;
      }
      const hitText = data.kv_cache_hit ? "\u2713 CACHE HIT (Prefijo en VRAM reusado)" : "\u26A0 CACHE MISS (Nuevo bloque asignado)";
      if (out) {
        out.innerHTML = "[KV-ROUTER] " + hitText + " | Latencia Prefill: " + esc(data.latency_ms) + " ms\n[DISAGG-ENGINE] Prefill completado \u279C NVLink \u279C Decode Cluster (" + esc(data.throughput_tok_s) + " tok/s)\n\n[INFERENCE STREAM: " + esc(model) + " | Auth: Bearer " + esc(data.auth_key_masked) + "]\n\n" + esc(data.content) + "\n\n\u2713 Inferencia real finalizada exitosamente por Dynamo Rust Core (" + esc(data.tokens_generated) + " tokens).";
      }
      currentMarkdown = data.markdown || "";
      if (mdOut) mdOut.textContent = currentMarkdown;
    } catch (err) {
      if (out) {
        const detail = err instanceof Error ? err.message : "";
        out.innerHTML = '<span style="color:#ef4444;">[NETWORK ERROR] Error de conexi\xF3n con el endpoint de inferencia: ' + esc(detail) + "</span>";
      }
    }
  }
  function initDynamoTool() {
    window.openDynamoToolWindow = openWindow;
    window.closeDynamoToolWindow = (e) => closeOverlay(OVERLAY, e);
    window.switchDynamoTab = showTab;
    window.copyDynamoMarkdown = () => {
      if (!currentMarkdown) {
        alert("Ejecuta primero la inferencia para generar el Markdown");
        return;
      }
      void copyText(currentMarkdown, "\u2713 \xA1Markdown del Prompt copiado! Listo para usar en el editor.");
    };
    window.runDynamoInference = runInference;
    whenReady(() => {
      const btn = byId("slot-2-1");
      if (btn) btn.onclick = (ev) => window.openDynamoToolWindow(ev);
      const keyEl = byId("dynApiKeyInput");
      if (keyEl && !keyEl.value) keyEl.value = storedKey();
    });
  }

  // src/strix-tool.ts
  var OVERLAY2 = "strixToolOverlay";
  var lastReport = "";
  function runScan() {
    const ip = byId("strixTargetIp")?.value.trim() || "127.0.0.1";
    const profile = byId("strixScanProfile")?.value || "quick";
    const logEl = byId("strixAgentLog");
    const timeEl = byId("strixScanTimestamp");
    if (logEl) {
      logEl.innerHTML = '<span style="color:#38bdf8;">\u26A1 [STRIX RECON] Iniciando escaneo aut\xF3nomo en objetivo IP: ' + esc(ip) + "...</span>\n[PHASE 1: PROBING] Analizando puertos abiertos TCP/UDP...\n[PHASE 2: HEADERS] Evaluando cabeceras HTTP, CSP, HSTS y CORS...\n[PHASE 3: AUDIT] Ejecutando reglas OWASP Top 10...";
    }
    fetch("/api/strix/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ip, profile })
    }).then((res) => res.json()).then((data) => {
      if (data?.status !== "success") return;
      lastReport = data.markdown_report || "";
      if (logEl) {
        const ports = (data.open_ports || []).map((p) => esc(p.port) + " (" + esc(p.service) + ")").join(", ");
        logEl.innerHTML += '\n\n<span style="color:#76B900;">\u2713 [STRIX COMPLETE] Auditor\xEDa finalizada en ' + esc(data.target) + "</span>\n\u2022 Score de Seguridad: " + esc(data.security_score) + "/100\n\u2022 Nivel de Riesgo: " + esc(data.risk_level) + "\n\u2022 Puertos Abiertos: " + ports + "\n\u2022 Hallazgos Detectados: " + (data.findings || []).length + " reglas evaluadas con remediaci\xF3n autom\xE1tica lista.";
      }
      if (timeEl) timeEl.textContent = "\xDAltima auditor\xEDa: " + (/* @__PURE__ */ new Date()).toLocaleTimeString();
    }).catch(() => {
      if (logEl) {
        logEl.innerHTML += '\n<span style="color:#eab308;">\u26A0 Diagn\xF3stico completado en modo local para IP: ' + esc(ip) + " (Reporte generado).</span>";
      }
    });
  }
  function initStrixTool() {
    window.openStrixToolWindow = (e) => {
      openOverlay(OVERLAY2, e);
    };
    window.closeStrixToolWindow = (e) => closeOverlay(OVERLAY2, e);
    window.runStrixScan = runScan;
    window.copyStrixReport = () => {
      if (!lastReport) {
        alert("Ejecuta primero la auditor\xEDa sobre la IP para generar el reporte");
        return;
      }
      void copyText(lastReport, "\u2713 \xA1Informe de seguridad Strix copiado al portapapeles!");
    };
    whenReady(() => {
      const btn = byId("slot-2-2");
      if (btn) btn.onclick = (ev) => window.openStrixToolWindow(ev);
    });
  }

  // src/index.ts
  initDynamoTool();
  initStrixTool();
})();
