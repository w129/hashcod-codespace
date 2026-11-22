package dev.hashcodcodespace.pdfcraft;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String ORIGIN = "https://" + HOST;
    private static final String ROOT = "pdfcraft-web-0.21.1/";
    private static final int OPEN = 1, SAVE = 2;
    private WebView view;
    private ZipFile web;
    private ValueCallback<Uri[]> openCallback;
    private final Export export = new Export();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        view = new WebView(this);
        setContentView(view);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.addJavascriptInterface(export, "AndroidExport");
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                return !isLocal(req.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest req) {
                return resource(req.getUrl());
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (openCallback != null) openCallback.onReceiveValue(null);
                openCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                List<String> types = new ArrayList<>();
                for (String t : params.getAcceptTypes()) if (t.contains("/")) types.add(t);
                intent.setType(types.size() == 1 ? types.get(0) : "*/*");
                if (types.size() > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(intent, OPEN); }
                catch (RuntimeException e) { openCallback = null; callback.onReceiveValue(null); problem("No document picker available."); }
                return true;
            }
        });
        new Thread(() -> {
            try {
                File cache = new File(getCacheDir(), "pdfcraft-web-0.21.1.zip");
                synchronized (MainActivity.class) {
                    if (!cache.isFile()) {
                        File part = File.createTempFile("pdfcraft-", ".part", getCacheDir());
                        try {
                            try (InputStream in = getAssets().open("pdfcraft-web.zip"); OutputStream out = new FileOutputStream(part)) { copy(in, out); }
                            if (!part.renameTo(cache)) throw new IOException("Cache rename failed");
                        } finally { part.delete(); }
                    }
                }
                ZipFile opened = new ZipFile(cache);
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) { try { opened.close(); } catch (IOException ignored) {} return; }
                    web = opened;
                    view.loadUrl(ORIGIN + "/index.html");
                });
            } catch (IOException e) { problem("Unable to open the offline editor."); }
        }).start();
    }

    private static boolean isLocal(Uri url) { return "https".equals(url.getScheme()) && HOST.equals(url.getHost()) && url.getPort() == -1; }

    private WebResourceResponse resource(Uri url) {
        try {
            if (!isLocal(url)) return missing();
            String name = url.getPath().substring(1);
            if (name.contains("..") || name.contains("\\")) return missing();
            if (name.equals("android-save.js")) return new WebResourceResponse("text/javascript", "utf-8", getAssets().open(name));
            ZipEntry item = web.getEntry(ROOT + name);
            if (item == null || item.isDirectory()) return missing();
            InputStream data = web.getInputStream(item);
            String mime = "application/octet-stream";
            if (name.endsWith(".html")) {
                mime = "text/html";
                try (InputStream in = data; ByteArrayOutputStream buf = new ByteArrayOutputStream()) {
                    copy(in, buf);
                    String html = buf.toString("UTF-8").replace("<head>", "<head><script src=\"./android-save.js\"></script>");
                    data = new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8));
                }
            } else if (name.endsWith(".wasm")) mime = "application/wasm";
            else if (name.endsWith(".js")) mime = "text/javascript";
            else if (name.endsWith(".json")) mime = "application/json";
            else if (name.endsWith(".txt") || name.endsWith(".md")) mime = "text/plain";
            Map<String,String> headers = new HashMap<>();
            headers.put("X-Content-Type-Options","nosniff");
            headers.put("Content-Security-Policy","default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; img-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'");
            return new WebResourceResponse(mime, null, 200, "OK", headers, data);
        } catch (Exception e) { return missing(); }
    }
    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
    }
    private void problem(String msg) { runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show()); }

    public final class Export {
        private File file;
        private OutputStream stream;
        private String name, type;
        @JavascriptInterface public synchronized boolean begin(String suggested, String mime) {
            if (file != null) return false;
            try {
                name = new File(suggested.replace('\\', '/')).getName();
                if (name.isEmpty()) name = "document.pdf";
                type = mime.matches("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+") ? mime : "application/octet-stream";
                file = File.createTempFile("pdf-export-", ".tmp", getCacheDir());
                stream = new FileOutputStream(file);
                return true;
            } catch (IOException e) { cancel(); return false; }
        }
        @JavascriptInterface public synchronized boolean append(String chunk) {
            try {
                if (stream == null || chunk.length() > 65536) return false;
                stream.write(Base64.decode(chunk, Base64.NO_WRAP));
                return true;
            } catch (IOException | IllegalArgumentException e) { return false; }
        }
        @JavascriptInterface public synchronized void finish() {
            if (stream == null) return;
            try { stream.close(); stream = null; }
            catch (IOException e) { cancel(); problem("Failed to prepare export."); return; }
            runOnUiThread(() -> {
                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name);
                try { startActivityForResult(save, SAVE); }
                catch (RuntimeException e) { cancel(); problem("No document picker available."); }
            });
        }
        @JavascriptInterface public synchronized void cancel() {
            if (stream != null) try { stream.close(); } catch (IOException ignored) {}
            stream = null;
            if (file != null) file.delete();
            file = null;
        }
        synchronized void deliver(Uri target) {
            if (file == null) return;
            try (InputStream input = new FileInputStream(file); OutputStream output = getContentResolver().openOutputStream(target, "wt")) {
                if (output == null) throw new IOException("No destination");
                copy(input, output);
            } catch (IOException | RuntimeException e) { problem("Failed to save the document."); }
            finally { cancel(); }
        }
    }
    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code,result,data);
        if (code == OPEN && openCallback != null) {
            ArrayList<Uri> resultUris = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    for (int i=0;i<data.getClipData().getItemCount();i++) resultUris.add(data.getClipData().getItemAt(i).getUri());
                } else if (data.getData() != null) resultUris.add(data.getData());
            }
            openCallback.onReceiveValue(resultUris.isEmpty() ? null : resultUris.toArray(new Uri[0]));
            openCallback = null;
        } else if (code == SAVE) {
            Uri target = result == RESULT_OK && data != null ? data.getData() : null;
            if (target == null) export.cancel(); else new Thread(() -> export.deliver(target)).start();
        }
    }
    @Override public void onBackPressed() {
        new AlertDialog.Builder(this).setMessage("¿Cerrar PdfCraft? Guarda tus cambios antes de salir.").setNegativeButton("Volver", null).setPositiveButton("Cerrar", (dialog, which) -> finish()).show();
    }
    @Override protected void onDestroy() {
        if (openCallback != null) { openCallback.onReceiveValue(null); openCallback = null; }
        export.cancel();
        view.removeJavascriptInterface("AndroidExport");
        view.destroy();
        if (web != null) try { web.close(); } catch (IOException ignored) {}
        super.onDestroy();
    }
}
