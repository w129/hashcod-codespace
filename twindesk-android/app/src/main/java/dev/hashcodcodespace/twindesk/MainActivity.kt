package dev.hashcodcodespace.twindesk

import android.app.Activity
import android.content.Intent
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
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private var pairingCode: String? = null
    private var baseUrl: String = "https://hashcodcodespace.dev"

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

        intent?.data?.let { uri ->
            pairingCode = pairingCodeFromUri(uri)
            uri.scheme?.let { scheme -> uri.host?.let { host -> baseUrl = "$scheme://$host" } }
        }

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

    override fun onResume() {
        super.onResume()
        if (isAccessibilityServiceEnabled()) {
            statusText.text = "Accesibilidad habilitada. Tocá «Compartir pantalla y conectar» para terminar."
        }
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        val manager = getSystemService(AccessibilityManager::class.java) ?: return false
        val enabledServices = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        return manager.isEnabled && TextUtils.split(enabledServices, ":").any { it.equals("$packageName/.TwinDeskAccessibilityService", ignoreCase = true) }
    }

    private fun pairingCodeFromUri(uri: Uri): String? {
        val segments = uri.pathSegments
        val i = segments.indexOf("pair")
        return if (i >= 0 && i + 1 < segments.size) segments[i + 1] else null
    }

    private fun deviceLabel(): String = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
}
