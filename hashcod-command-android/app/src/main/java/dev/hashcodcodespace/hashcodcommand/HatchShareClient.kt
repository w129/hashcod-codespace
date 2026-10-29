package dev.hashcodcodespace.hashcodcommand

import org.json.JSONObject

/** Matches /api/hatch-share exactly (see HatchShareDialog.jsx's callShareApi): needs Hashcod Pro. Call off the main thread. */
object HatchShareClient {
    class ShareResult(val ok: Boolean, val status: Int, val url: String?, val error: String?, val code: String?)

    fun create(slug: String, code: String, oldCode: String, lang: String, filename: String, label: String): ShareResult {
        val body = JSONObject().apply {
            put("action", "create")
            put("slug", slug)
            put("code", code)
            put("oldCode", oldCode)
            put("lang", lang)
            put("filename", filename)
            put("label", label)
        }
        val data = NetworkClient.postJson("/api/hatch-share", body)
        val ok = data.optBoolean("ok", false)
        return ShareResult(
            ok = ok,
            status = 200,
            url = if (ok && data.has("url")) data.getString("url") else null,
            error = if (!ok) data.optString("error", "No se pudo crear el enlace.") else null,
            code = if (data.has("code")) data.getString("code") else null,
        )
    }
}
