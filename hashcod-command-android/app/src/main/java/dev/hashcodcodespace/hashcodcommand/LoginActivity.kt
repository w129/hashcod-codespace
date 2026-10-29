package dev.hashcodcodespace.hashcodcommand

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity

/**
 * The one screen in this app that uses a WebView: real account login (email/password or GitHub)
 * requires Cloudflare Turnstile, which only works inside an actual browser context — there is no
 * clean way to pass that from native code without embedding Cloudflare's own SDK. Loading the
 * platform's real homepage here lets the existing, already-correct login flow run unmodified;
 * once it reports a signed-in session, this activity imports the cookies it set
 * (NetworkClient.importWebViewCookies) for every other screen's native HTTP calls and closes.
 */
class LoginActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    inner class SessionBridge {
        @JavascriptInterface
        fun reportSession(signedIn: Boolean) {
            if (!signedIn) return
            runOnUiThread {
                CookieManager.getInstance().flush()
                NetworkClient.importWebViewCookies()
                startActivity(Intent(this@LoginActivity, MainActivity::class.java))
                finish()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            addJavascriptInterface(SessionBridge(), "HashcodCommandAuth")
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) {
                    // Polls the real session endpoint from inside the page (so it carries the
                    // page's own cookies) and reports back whenever the person finishes signing in.
                    view.evaluateJavascript(
                        """
                        (function poll() {
                          fetch('/api/platform-auth?action=session', { credentials: 'same-origin' })
                            .then(function(r) { return r.json(); })
                            .then(function(d) {
                              if (d && d.signedIn) { window.HashcodCommandAuth.reportSession(true); return; }
                              setTimeout(poll, 2000);
                            })
                            .catch(function() { setTimeout(poll, 3000); });
                        })();
                        """.trimIndent(),
                        null,
                    )
                }
            }
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        setContentView(webView)
        webView.loadUrl(NetworkClient.BASE_URL + "/")
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }
}
