package dev.hashcodcodespace.twindesk

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
import android.view.accessibility.AccessibilityManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity

/**
 * Skeleton screen: shows what's needed to connect this phone to Hashcod Codespace and lets the
 * person grant the two permissions Android requires (Accessibility, screen capture) — each only
 * ever through Android's own system dialogs, never silently. Capturing/encoding the screen,
 * injecting input through TwinDeskAccessibilityService, and talking to the platform's pairing API
 * (POST /api/twindesk, see twindesk-lib.php) are not implemented yet; this is the foundation they
 * plug into. See the project README for the full remaining-work list.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private var pairingCode: String? = null

    private val screenCaptureLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            // TODO: hand (result.resultCode, result.data) to a MediaProjection-backed capture
            // service (foreground service, FOREGROUND_SERVICE_MEDIA_PROJECTION) that encodes the
            // feed and streams it to the platform over the signaling channel the pairing code opens.
            statusText.text = "Permiso de pantalla concedido. (Captura y transmisión: pendiente de implementar.)"
        } else {
            statusText.text = "No se concedió el permiso de pantalla."
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        pairingCode = intent?.data?.let(::pairingCodeFromUri)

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
            text = "2. Compartir pantalla"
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
            statusText.text = "Accesibilidad habilitada. Falta compartir pantalla y la conexión real con la plataforma."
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
}
