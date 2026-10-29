package dev.hashcodcodespace.twindesk

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/**
 * Talks to /api/twindesk exactly the way twindesk-lib.php / twindesk-api.php expect: claim the
 * pairing code once, then push/poll opaque JSON signaling messages (SDP offer/answer, ICE
 * candidates) as the "phone" role. Deliberately `HttpURLConnection` + `org.json` (both built into
 * Android) rather than a third-party HTTP/JSON library, so this file has no new dependency to pin.
 *
 * All calls are synchronous (blocking) — callers run this from a background thread/coroutine, never
 * the main thread.
 */
class SignalingClient(private val baseUrl: String) {

    class ClaimResult(val deviceToken: String, val iceServers: List<String>)

    private fun request(path: String, method: String, body: JSONObject?): JSONObject {
        val url = URL(baseUrl.trimEnd('/') + path)
        val connection = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 10_000
            readTimeout = 15_000
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            body?.let { payload ->
                connection.outputStream.use { it.write(payload.toString().toByteArray(StandardCharsets.UTF_8)) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } ?: "{}"
            val json = JSONObject(text)
            if (status !in 200..299 || !json.optBoolean("ok", false)) {
                throw SignalingException(json.optString("error", "HTTP $status"))
            }
            return json
        } finally {
            connection.disconnect()
        }
    }

    /** Must be called once, right after the pairing code is read from the QR/App Link. */
    fun claim(code: String, deviceName: String): ClaimResult {
        val response = request("/api/twindesk?action=claim", "POST", JSONObject().apply {
            put("action", "claim")
            put("code", code)
            put("deviceName", deviceName)
        })
        val deviceToken = response.getString("deviceToken")
        val iceServers = mutableListOf<String>()
        val serversArray = response.optJSONArray("iceServers") ?: JSONArray()
        for (i in 0 until serversArray.length()) {
            val entry = serversArray.optJSONObject(i) ?: continue
            val urls = entry.optJSONArray("urls") ?: continue
            for (j in 0 until urls.length()) iceServers.add(urls.getString(j))
        }
        return ClaimResult(deviceToken, iceServers)
    }

    /** Sends one opaque signaling message (an SDP offer/answer or an ICE candidate) as this phone. */
    fun send(code: String, deviceToken: String, message: JSONObject) {
        request("/api/twindesk?action=signal", "POST", JSONObject().apply {
            put("action", "signal")
            put("code", code)
            put("deviceToken", deviceToken)
            put("message", message)
        })
    }

    /** The browser's queued messages with seq > $since. Returns the new `since` to poll from next. */
    fun poll(code: String, deviceToken: String, since: Long, onMessage: (JSONObject) -> Unit): Long {
        val encodedCode = Uri.encode(code)
        val encodedToken = Uri.encode(deviceToken)
        val response = request("/api/twindesk?action=signal-poll&code=$encodedCode&deviceToken=$encodedToken&since=$since", "GET", null)
        var newSince = since
        val items = response.optJSONArray("items") ?: JSONArray()
        for (i in 0 until items.length()) {
            val item = items.getJSONObject(i)
            newSince = maxOf(newSince, item.optLong("seq", newSince))
            item.optJSONObject("message")?.let(onMessage)
        }
        return newSince
    }
}

class SignalingException(message: String) : Exception(message)
