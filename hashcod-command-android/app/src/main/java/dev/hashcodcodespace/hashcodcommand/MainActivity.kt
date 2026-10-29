package dev.hashcodcodespace.hashcodcommand

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import java.io.OutputStream
import java.net.URLConnection

/**
 * Loads the real Hashcod Codespace platform (hashcodcodespace.dev) in a WebView, deep-linked
 * straight into the "Hashcod Command" (Hatch) tool. Every button in it already works because it's
 * the same JS running in a browser — the one thing a plain WebView can't do on its own is a real
 * file save (a blob/<a download> click silently does nothing without a DownloadListener and
 * scoped-storage code), so this exposes `HashcodCommandApp.downloadCode(filename, code)` as a JS
 * bridge; CodePane in entry.jsx detects its presence and swaps its download button to use it.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val START_URL = "https://hashcodcodespace.dev/?hatch=1"
        private const val HOST = "hashcodcodespace.dev"
    }

    private lateinit var webView: WebView
    private lateinit var errorView: LinearLayout
    private lateinit var progressBar: ProgressBar

    inner class DownloadBridge {
        @JavascriptInterface
        fun downloadCode(filename: String, code: String) {
            val savedName = saveToDownloads(filename, code)
            runOnUiThread {
                val message = if (savedName != null) "Guardado en Descargas: $savedName" else "No se pudo guardar el archivo."
                Toast.makeText(this@MainActivity, message, Toast.LENGTH_LONG).show()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this)

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(DownloadBridge(), "HashcodCommandApp")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    if (uri.host == HOST) return false
                    // External links (docs, GitHub, etc.) open in the system browser instead of
                    // navigating this app away from the platform.
                    try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) { /* no handler, ignore */ }
                    return true
                }
                override fun onPageFinished(view: WebView, url: String?) {
                    progressBar.visibility = android.view.View.GONE
                }
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (!request.isForMainFrame) return
                    progressBar.visibility = android.view.View.GONE
                    webView.visibility = android.view.View.GONE
                    errorView.visibility = android.view.View.VISIBLE
                }
            }
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        errorView = LinearLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            orientation = LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            visibility = android.view.View.GONE
            setPadding(64, 64, 64, 64)
            addView(TextView(this@MainActivity).apply {
                text = "No se pudo conectar con Hashcod Codespace. Revisá tu conexión."
                textSize = 15f
                gravity = android.view.Gravity.CENTER
            })
            addView(Button(this@MainActivity).apply {
                text = "Reintentar"
                setOnClickListener { reload() }
            })
        }

        progressBar = ProgressBar(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, android.view.Gravity.CENTER)
        }

        root.addView(webView)
        root.addView(errorView)
        root.addView(progressBar)
        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        reload()
    }

    private fun reload() {
        errorView.visibility = android.view.View.GONE
        webView.visibility = android.view.View.VISIBLE
        progressBar.visibility = android.view.View.VISIBLE
        webView.loadUrl(START_URL)
    }

    /** Writes [code] to Downloads via MediaStore (scoped storage, no runtime permission needed on API 29+). */
    private fun saveToDownloads(filename: String, code: String): String? {
        val safeName = filename.ifBlank { "hatch-code.txt" }
        val mime = URLConnection.guessContentTypeFromName(safeName) ?: "text/plain"
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, safeName)
            put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val resolver = contentResolver
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return null
        return try {
            val stream: OutputStream? = resolver.openOutputStream(uri)
            stream?.use { it.write(code.toByteArray(Charsets.UTF_8)) }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            safeName
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            null
        }
    }
}
