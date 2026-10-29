package dev.hashcodcodespace.hashcodcommand

import android.webkit.CookieManager as AndroidCookieManager
import java.net.CookieHandler
import java.net.CookieManager
import java.net.CookiePolicy
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import org.json.JSONObject

/**
 * Native HTTP calls (session check, Hatch share) against the real platform, reusing the session
 * the WebView login screen (LoginActivity) captured. router.php's API guards require either a
 * same-origin `Origin` header or a browser-set `Sec-Fetch-Site`; the latter is a "forbidden"
 * header real browsers refuse to let script set, so — rather than spoof it — this sets `Origin`
 * to the platform's own address on every call, exactly what a legitimate same-origin request
 * (browser or this first-party app) presents.
 */
object NetworkClient {
    const val BASE_URL = "https://hashcodcodespace.dev"
    private val cookieManager = CookieManager(null, CookiePolicy.ACCEPT_ALL)

    fun install() {
        CookieHandler.setDefault(cookieManager)
    }

    /** Copies the cookies the WebView login captured (session, policy consent, platform period) into the native cookie jar. */
    fun importWebViewCookies() {
        val raw = AndroidCookieManager.getInstance().getCookie(BASE_URL) ?: return
        val uri = URI(BASE_URL)
        raw.split(";").map { it.trim() }.filter { it.isNotEmpty() }.forEach { pair ->
            cookieManager.cookieStore?.add(uri, parseCookie(pair))
        }
    }

    private fun parseCookie(nameValue: String): java.net.HttpCookie {
        val eq = nameValue.indexOf('=')
        val name = if (eq >= 0) nameValue.substring(0, eq) else nameValue
        val value = if (eq >= 0) nameValue.substring(eq + 1) else ""
        val cookie = java.net.HttpCookie(name, value)
        cookie.domain = "hashcodcodespace.dev"
        cookie.path = "/"
        return cookie
    }

    fun hasSessionCookie(): Boolean =
        !AndroidCookieManager.getInstance().getCookie(BASE_URL).isNullOrEmpty()

    fun get(path: String): JSONObject = request(path, "GET", null)
    fun postJson(path: String, body: JSONObject): JSONObject = request(path, "POST", body)

    private fun request(path: String, method: String, body: JSONObject?): JSONObject {
        val url = URL(BASE_URL + path)
        val conn = url.openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 10_000
        conn.readTimeout = 15_000
        conn.setRequestProperty("Accept", "application/json")
        conn.setRequestProperty("Origin", BASE_URL)
        if (body != null) {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        }
        return try {
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
            JSONObject(text)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Network error")
        } finally {
            conn.disconnect()
        }
    }
}
