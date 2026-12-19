//! The HTML the public pages print, byte for byte as their PHP templates output it (tested against PHP).

/// twindesk-pair-page.php, up to the `if ($valid)`.
pub const PAIR_HEAD: &str = r#"<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>TwinDesk · Hashcod Codespace</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background: #f8fafc; color: #171717; }
  .card { max-width: 420px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px 24px; text-align: center; }
  .mark { width: 48px; height: 48px; margin: 0 auto 16px; display: grid; place-items: center; border-radius: 12px; background: #141413; color: #fff; }
  h1 { font-size: 19px; margin: 0 0 8px; }
  p { margin: 0 0 12px; color: #475569; font-size: 14px; }
  .pill { display: inline-block; margin-top: 8px; padding: 6px 14px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .pill--ok { background: #dcfce7; color: #166534; }
  .pill--bad { background: #fee2e2; color: #991b1b; }
  .btn { display: block; margin-top: 14px; padding: 12px 16px; border-radius: 10px; font-size: 14px; font-weight: 600;
    text-decoration: none; }
  .btn--primary { background: #141413; color: #fff; }
  .btn--ghost { background: #f1f5f9; color: #171717; margin-top: 8px; }
  .steps { counter-reset: step; text-align: left; margin: 14px 0 0; padding: 0; list-style: none; font-size: 13px; color: #475569; }
  .steps li { margin-bottom: 6px; padding-left: 20px; position: relative; }
  .steps li::before { content: counter(step); counter-increment: step; position: absolute; left: 0; top: 0;
    width: 15px; height: 15px; border-radius: 50%; background: #e2e8f0; color: #334155; font-size: 10px;
    font-weight: 700; display: grid; place-items: center; }
</style>
</head>
<body>
  <div class="card">
    <div class="mark" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="m12 19.001 12-7.2V15.3l-12 7.2-12-7.2v-3.499zM24 9v1.099l-12 7.2-12-7.2V9l12-7.2zM12 5.299 9.471 6.816l2.571 1.543 2.529-1.517zm-7.084 4.25 2.571 1.543 2.611-1.567-2.571-1.543zM12 13.799l2.611-1.567-2.569-1.542-2.611 1.567zm7.084-4.25-2.57-1.542-2.529 1.518 2.57 1.542 2.529-1.517Z"/></svg>
    </div>
    "#;
/// The valid code, before its link.
pub const PAIR_VALID_A: &str = r#"      <h1>Conectar este teléfono</h1>
      <p>Este código es válido. Instalá la app de TwinDesk y seguí estos pasos:</p>
      <ol class="steps">
        <li>Descargá e instalá la app (Android puede pedirte permitir "instalar apps desconocidas" la primera vez).</li>
        <li>Abrila y tocá «Habilitar control desde Hashcod Codespace» (Accesibilidad).</li>
        <li>Volvé a la app y tocá «Compartir pantalla y conectar» — vas a ver tu pantalla en la plataforma.</li>
      </ol>
      <a class="btn btn--primary" href="/twindesk/app.apk">Descargar la app (Android)</a>
      <a class="btn btn--ghost" href=""#;
/// The valid code, after its link.
pub const PAIR_VALID_B: &str = r#"">Ya la instalé: abrir en la app</a>
      <span class="pill pill--ok" style="margin-top:14px;">Código activo</span>
    "#;
/// The expired code.
pub const PAIR_EXPIRED: &str = r#"      <h1>Código vencido</h1>
      <p>Este código de emparejamiento ya no es válido (duran unos minutos). Volvé a la pestaña «TwinDesk» en Hashcod Codespace y generá uno nuevo.</p>
      <span class="pill pill--bad">Expirado</span>
    "#;
/// After the `endif`.
pub const PAIR_TAIL: &str = r#"  </div>
</body>
</html>
"#;
/// opencriptg-json-view.php, up to the first nonce.
pub const OCG_A: &str = r#"<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>JSON de OpencriptG · Hashcod Codespace</title>
<style nonce=""#;
/// Between the two nonces.
pub const OCG_B: &str = r#"">
  :root{color-scheme:light dark}
  body{font:15px system-ui,sans-serif;margin:0;padding:24px;background:Canvas;color:CanvasText}
  main{max-width:920px;margin:5vh auto;border:1px solid GrayText;border-radius:10px;overflow:hidden}
  header,section{padding:16px}
  header{display:flex;align-items:center;gap:12px;flex-wrap:wrap;background:ButtonFace}
  h1{font-size:16px;margin:0}
  code,pre{overflow-wrap:anywhere}
  pre{white-space:pre-wrap;padding:12px;border:1px solid GrayText;border-radius:6px}
  summary{cursor:pointer}
</style>
</head>
<body>
<main>
  <header><strong>GET</strong><h1>JSON de OpencriptG</h1><code id="url"></code></header>
  <section>
    <p id="status" role="status">Buscando vista temporal…</p>
    <details id="response" hidden><summary>Mostrar respuesta JSON</summary><pre id="json"></pre></details>
  </section>
</main>
<script nonce=""#;
/// After the second nonce.
pub const OCG_C: &str = r#"">
  (() => {
    const id = location.hash.slice(1);
    document.getElementById('url').textContent = location.origin + location.pathname;
    const status = document.getElementById('status');
    const missing = 'Esta vista caducó o pertenece a otro navegador. Vuelve a lanzarla desde OpencriptG.';
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
      status.textContent = missing;
      return;
    }
    try {
      const key = 'hashcod:opencriptg:preview:' + id;
      const saved = localStorage.getItem(key);
      const separator = saved?.indexOf('\n') ?? -1;
      const expires = Number(saved?.slice(0, separator));
      if (separator < 1 || !Number.isFinite(expires) || expires <= Date.now()) {
        localStorage.removeItem(key);
        status.textContent = missing;
        return;
      }
      document.getElementById('url').textContent = location.href;
      const response = document.getElementById('response');
      const json = document.getElementById('json');
      json.textContent = saved.slice(separator + 1);
      response.hidden = false;
      status.textContent = 'Vista temporal en este navegador.';
      setTimeout(() => {
        json.textContent = '';
        response.hidden = true;
        status.textContent = missing;
        try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
      }, Math.min(expires - Date.now(), 15 * 60_000));
    } catch {
      status.textContent = 'El navegador no pudo acceder a la vista temporal.';
    }
  })();
</script>
</body>
</html>
"#;
/// app-installer-page.php (its list of apps is a constant, so the whole page is).
pub const INSTALLER: &str = r#"<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Instalador APK · Hashcod Codespace</title>
<style>
  :root { color-scheme: light; }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
    font: 16px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; background: #f8fafc; color: #171717; }
  .card { max-width: 580px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px 24px; }
  .mark { width: 48px; height: 48px; margin: 0 auto 16px; display: block; object-fit: contain; }
  h1 { font-size: 19px; margin: 0 0 4px; text-align: center; }
  .lead { margin: 0 0 20px; color: #475569; font-size: 14px; text-align: center; }
  .app { display: flex; align-items: center; gap: 12px; padding: 14px; border: 1px solid #e2e8f0; border-radius: 12px; margin-bottom: 10px; }
  .app:last-child { margin-bottom: 0; }
  .app-info { flex: 1; min-width: 0; }
  .app-info strong { display: block; font-size: 14px; }
  .app-info span { display: block; font-size: 12px; color: #64748b; margin-top: 2px; }
  .app-dl { flex-shrink: 0; padding: 8px 14px; border-radius: 999px; background: #141413; color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; }
  .app-icon { width: 38px; height: 38px; flex: none; }
  .app-dl:hover { background: #383838; }
  :focus-visible { outline: 3px solid #2369ab; outline-offset: 3px; }
  .windows { border-top: 1px solid #e2e8f0; margin-top: 22px; padding-top: 18px; }
  .windows h2 { margin: 0; font-size: 16px; }
  .windows p, .windows li { font-size: 13px; color: #475569; }
  .windows p { margin: 4px 0 12px; }
  .windows .app-dl { display: inline-block; }
  details { margin-top: 12px; font-size: 13px; }
  summary { color: #334155; cursor: pointer; font-weight: 600; }
  ol { padding-left: 20px; }
  li + li { margin-top: 5px; }
  @media(max-width: 480px) {
    body { padding: 14px; }
    .card { padding: 22px 16px; }
    .app { gap: 8px; padding: 10px; }
    .app-dl { padding: 8px 10px; }
  }
  .empty { text-align: center; color: #64748b; font-size: 14px; padding: 12px 0; }
</style>
</head>
<body>
  <main class="card">
    <img class="mark" src="/assets/apkstart/icon.png" alt="" width="48" height="48">
    <h1>Instalador de APK</h1>
    <p class="lead">Descarga una aplicación para Android o ábrela en tu PC con ApkStart.</p>
          <div class="app">
        <img class="app-icon" src="/assets/pdfcraft/icon.png" width="38" height="38" alt="">        <div class="app-info">
          <strong>PdfCraft</strong>
          <span>Lee, anota y organiza tus documentos PDF.</span>
        </div>
        <a class="app-dl" href="/instalador-apk/descargar?app=pdfcraft" aria-label="Descargar PdfCraft para Android">Descargar</a>
      </div>
          <div class="app">
        <img class="app-icon" src="/assets/baidu/icon.png" width="38" height="38" alt="">        <div class="app-info">
          <strong>Unlimited-OCR</strong>
          <span>Reconoce texto de imágenes sin conexión. Android ARM64. Configuración inicial de 3,44 GB.</span>
        </div>
        <a class="app-dl" href="/instalador-apk/descargar?app=unlimited-ocr" aria-label="Descargar Unlimited-OCR para Android">Descargar</a>
      </div>
          <div class="app">
        <img class="app-icon" src="/assets/wordcraft/icon.png" width="38" height="38" alt="">        <div class="app-info">
          <strong>WordCraft</strong>
          <span>Crea y edita documentos .docx sin conexión.</span>
        </div>
        <a class="app-dl" href="/instalador-apk/descargar?app=wordcraft" aria-label="Descargar WordCraft para Android">Descargar</a>
      </div>
          <div class="app">
        <img class="app-icon" src="/assets/gridcraft/icon.png" width="38" height="38" alt="">        <div class="app-info">
          <strong>GridCraft</strong>
          <span>Crea y edita hojas de cálculo .xlsx sin conexión.</span>
        </div>
        <a class="app-dl" href="/instalador-apk/descargar?app=gridcraft" aria-label="Descargar GridCraft para Android">Descargar</a>
      </div>
        <details>
      <summary>Cómo instalar una aplicación en Android</summary>
      <ol>
        <li>Descarga su APK y ábrelo desde la carpeta Descargas del teléfono.</li>
        <li>Si Android lo solicita, permite la instalación desde esa aplicación y pulsa <strong>Instalar</strong>.</li>
        <li>Pulsa <strong>Abrir</strong> para iniciar la aplicación.</li>
      </ol>
    </details>
    <section class="windows" aria-labelledby="apk-windows-title">
      <h2 id="apk-windows-title">ApkStart para Windows</h2>
      <p>Ejecuta estas aplicaciones Android en Windows 10 u 11 de 64 bits. El instalador incluye el entorno Android (1,45 GB).</p>
      <a class="app-dl" href="https://github.com/RoutineMiku/apkstart/releases/download/v0.6.2/ApkStart-0.6.2-Setup.exe">Descargar ApkStart para Windows</a>
      <details>
        <summary>Cómo abrir un APK en Windows</summary>
        <ol>
          <li>Ejecuta <strong>ApkStart-0.6.2-Setup.exe</strong> y completa la instalación.</li>
          <li>Descarga el APK de la aplicación que quieras usar. En el Explorador de archivos, haz clic derecho en el archivo y elige <strong>Abrir con → ApkStart</strong>.</li>
          <li>Cuando termine la instalación, inicia la aplicación desde su acceso directo en el escritorio o el menú Inicio.</li>
        </ol>
      </details>
    </section>
  </main>
</body>
</html>
"#;
/// The App Links statement router.php prints (`json_encode(..., JSON_PRETTY_PRINT)`).
pub const ASSETLINKS: &str = r#"[
    {
        "relation": [
            "delegate_permission\/common.handle_all_urls"
        ],
        "target": {
            "namespace": "android_app",
            "package_name": "dev.hashcodcodespace.twindesk",
            "sha256_cert_fingerprints": [
                "CA:70:62:60:6A:4C:2A:96:80:F5:E2:50:81:89:EA:4F:3B:3D:4E:DE:4F:A3:C4:D0:E2:1F:E9:1E:1F:6D:2D:10"
            ]
        }
    }
]"#;
/// hfm-qr-page.php.
pub const HFM_PREVIEW: &str = r#"<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>HFM · Hashcod Codespace</title><link rel="stylesheet" href="/components/first-screen-branched-menu.bundle.css"><link rel="stylesheet" href="/components/hfm-qr-view.css"></head><body><header class="hfm-qr-view-head"><strong>Hashcod Codespace · HFM</strong><span id="hfm-name"></span></header><main id="hfm-view" class="hce-block hfm-qr-view" aria-live="polite"><article class="hce-md" id="hfm-document">Abriendo documento…</article></main><script type="module" src="/components/hfm-qr-view.js"></script></body></html>"#;
/// account-qr-page.php.
pub const VALIDAR: &str = r#"<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light"><title>Validar usuario · Hashcod Codespace</title><link rel="stylesheet" href="/components/account-qr-verify.css?v=20261127-qr1"></head><body class="aqv"><main id="aqvApp" class="aqv-card" aria-live="polite"><p class="aqv-brand"><span class="aqv-icon aqv-icon--qr" aria-hidden="true"></span>Hashcod Codespace · Validación de usuario</p><div id="aqvBody"><p class="aqv-muted">Comprobando el QR…</p></div><noscript><p class="aqv-muted">Activa JavaScript para validar el QR.</p></noscript></main><p class="aqv-foot">Iconos de <a href="https://icons8.com" rel="noopener noreferrer" target="_blank">Icons8</a> · El QR cambia cada 2 minutos y viaja cifrado.</p><script src="/components/account-qr-verify.js?v=20261127-qr1" defer></script></body></html>"#;
/// skills-editor-page.php without an active period.
pub const SKILLS_NO_PERIOD: &str = r#"<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>MCSI skill-creation · Hashcod Codespace</title><link rel="stylesheet" href="/components/skills-editor.bundle.css"></head><body class="hsk-page"><p class="hsk-page-error" role="alert">Entra a la plataforma en <a href="/">hashcodcodespace.dev</a> para usar el MCSI skill-creation.</p></body></html>"#;
/// skills-editor-page.php in a TBU pause, before the clock.
pub const SKILLS_PAUSE_A: &str = r#"<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>MCSI skill-creation · Hashcod Codespace</title><link rel="stylesheet" href="/components/skills-editor.bundle.css"></head><body class="hsk-page"><p class="hsk-page-error" role="alert">Hora pico (TBU): las herramientas vuelven a las "#;
/// After the clock.
pub const SKILLS_PAUSE_B: &str = r#" (hora de la plataforma). Tus archivos siguen guardados en este navegador.</p></body></html>"#;
