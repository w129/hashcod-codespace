package dev.hashcodcodespace.hashcodcommand

import android.content.ContentResolver
import android.content.ContentValues
import android.provider.MediaStore
import java.net.URLConnection

/** Writes a pane's code to Downloads via MediaStore (scoped storage, no runtime permission needed on API 29+). */
object DownloadHelper {
    fun saveToDownloads(resolver: ContentResolver, filename: String, code: String): String? {
        val safeName = filename.ifBlank { "hatch-code.txt" }
        val mime = URLConnection.guessContentTypeFromName(safeName) ?: "text/plain"
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, safeName)
            put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return null
        return try {
            resolver.openOutputStream(uri)?.use { it.write(code.toByteArray(Charsets.UTF_8)) }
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
