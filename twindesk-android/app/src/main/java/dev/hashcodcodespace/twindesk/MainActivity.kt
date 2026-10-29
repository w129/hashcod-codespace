package dev.hashcodcodespace.twindesk

import android.app.Activity
import android.content.Intent
import android.content.SharedPreferences
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
import android.view.accessibility.AccessibilityManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import android.os.Build.VERSION.SDK_INT

/**
 * Lets the person grant the two permissions Android requires — Accessibility, screen capture —
 * each only ever through Android's own system dialogs, then claims the pairing code and starts
 * ScreenCaptureService, which does the actual WebRTC call. See the README for what in that service
 * is still unverified (no Android SDK in the session this was written in).
 *
 * The pairing code only ever arrives via the App Link intent (QR scan, or the pairing page's
 * "abrir en la app" button) — never typed in. Two things used to lose it before the person ever
 * reached step 2: `launchMode="singleTop"` routes a repeat tap of that link into `onNewIntent`,
 * which this class didn't override, so the fresh code was silently dropped if the app was already
 * in memory; and the trip to Accessibility Settings (step 1) could cost the process entirely on a
 * low-memory phone, losing the in-memory `pairingCode` with it. Both are fixed by caching the code
 * in SharedPreferences the moment it's read from an intent, within the same window the server
 * keeps the code valid (`TWINDESK_PAIR_TTL_MS`, matching `TWINDESK_PAIR_TTL` in twindesk-lib.php).
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private lateinit var prefs: SharedPreferences
    private var pairingCode: String? = null
    private var baseUrl: String = "https://hashcodcodespace.dev"

    companion object {
        private const val PREFS_NAME = "twindesk_pairing"
        private const val KEY_CODE = "code"
        private const val KEY_BASE_URL = "base_url"
        private const val KEY_SAVED_AT = "saved_at"
        private const val TWINDESK_PAIR_TTL_MS = 1_200_000L
    }

    private val screenCaptureLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val code = pairingCode
        if (result.resultCode != Activity.RESULT_OK || result.data == null || code == null) {
            statusText.text = if (code == null) "Abrí esta app desde el enlace de emparejamiento de la plataforma primero." else "No se concedió el permiso de pantalla."
            return@registerForActivityResult
        }
        statusText.text = "Conectando…"
        val resultCode = result.resultCode
        val resultData = result.data!!
        Thread {
            try {
                val claim = SignalingClient(baseUrl).claim(code, deviceLabel())
                runOnUiThread { statusText.text = "Conectado. Transmitiendo pantalla…" }
                val intent = Intent(this, ScreenCaptureService::class.java).apply {
                    putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, resultCode)
                    putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, resultData)
                    putExtra(ScreenCaptureService.EXTRA_PAIR_CODE, code)
                    putExtra(ScreenCaptureService.EXTRA_DEVICE_TOKEN, claim.deviceToken)
                    putExtra(ScreenCaptureService.EXTRA_BASE_URL, baseUrl)
                }
                if (SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent) else startService(intent)
            } catch (e: SignalingException) {
                runOnUiThread { statusText.text = "No se pudo conectar: ${e.message}" }
            } catch (e: Exception) {
                runOnUiThread { statusText.text = "No se pudo conectar. Probá de nuevo." }
            }
        }.start()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)

        readPairingFromIntent(intent) ?: readPairingFromCache()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 96, 48, 48)
        }

        val title = TextView(this).apply { text = getString(R.string.app_name); textSize = 22f }
        statusText = TextView(this).apply {
            text = if (pairingCode != null) "Código de emparejamiento: $pairingCode" else "Abrí esta app desde el enlace de emparejamiento de la plataforma (o escaneá el QR de nuevo) para conectar esta cuenta."
            textSize = 15f
            setPadding(0, 24, 0, 24)
        }

        val accessibilityButton = Button(this).apply {
            text = "1. Habilitar control desde Hashcod Codespace"
            setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        }
        val screenButton = Button(this).apply {
            text = "2. Compartir pantalla y conectar"
            setOnClickListener {
                val manager = getSystemService(MediaProjectionManager::class.java)
                screenCaptureLauncher.launch(manager.createScreenCaptureIntent())
            }
        }

        root.addView(title)
        root.addView(statusText)
        root.addView(accessibilityButton)
        root.addView(screenButton)
        setContentView(root)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (readPairingFromIntent(intent) != null) {
            statusText.text = "Código de emparejamiento: $pairingCode"
        }
    }

    override fun onResume() {
        super.onResume()
        if (pairingCode != null && isAccessibilityServiceEnabled()) {
            statusText.text = "Accesibilidad habilitada. Tocá «Compartir pantalla y conectar» para terminar."
        }
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        val manager = getSystemService(AccessibilityManager::class.java) ?: return false
        val enabledServices = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        return manager.isEnabled && TextUtils.split(enabledServices, ":").any { it.equals("$packageName/.TwinDeskAccessibilityService", ignoreCase = true) }
    }

    /** Reads a fresh code out of an App Link intent and caches it; null (no state change) if the intent carries none. */
    private fun readPairingFromIntent(intent: Intent?): String? {
        val uri = intent?.data ?: return null
        val code = pairingCodeFromUri(uri) ?: return null
        pairingCode = code
        uri.scheme?.let { scheme -> uri.host?.let { host -> baseUrl = "$scheme://$host" } }
        prefs.edit()
            .putString(KEY_CODE, code)
            .putString(KEY_BASE_URL, baseUrl)
            .putLong(KEY_SAVED_AT, System.currentTimeMillis())
            .apply()
        return code
    }

    /** Falls back to the last code read from an intent, as long as it's still within the server's pairing window. */
    private fun readPairingFromCache() {
        val savedAt = prefs.getLong(KEY_SAVED_AT, 0L)
        if (savedAt <= 0L || System.currentTimeMillis() - savedAt > TWINDESK_PAIR_TTL_MS) return
        val code = prefs.getString(KEY_CODE, null) ?: return
        pairingCode = code
        baseUrl = prefs.getString(KEY_BASE_URL, baseUrl) ?: baseUrl
    }

    private fun pairingCodeFromUri(uri: Uri): String? {
        val segments = uri.pathSegments
        val i = segments.indexOf("pair")
        return if (i >= 0 && i + 1 < segments.size) segments[i + 1] else null
    }

    private fun deviceLabel(): String = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
}
