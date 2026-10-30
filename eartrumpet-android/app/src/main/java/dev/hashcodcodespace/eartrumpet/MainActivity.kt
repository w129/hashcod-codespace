package dev.hashcodcodespace.eartrumpet

import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.setPadding

/**
 * EarTrumpet for Android: the real, working subset of the Windows app's features that Android's
 * public SDK actually allows a sideloaded, non-root app to do. See README.md for exactly what's
 * different and why — this is NOT a 1:1 port, because Windows and Android expose fundamentally
 * different audio APIs to third-party apps.
 *
 *  - "Volumen del sistema": the 6 system streams, fully live (AudioManager).
 *  - "Por app": other apps' MediaSessions once notification access is granted. Apps with a truly
 *    independent remote volume get a real slider; apps that just play on a shared stream are
 *    shown read-only, with that explained rather than faked.
 *  - "Salida de audio": every connected output device, live; the call/communication device is
 *    actually switchable (API 31+) the same way Windows switches default output.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var audioManager: AudioManager
    private lateinit var sessionManager: MediaSessionManager
    private val handler = Handler(Looper.getMainLooper())
    private val streamDragging = BooleanArray(STREAMS.size)
    private val streamBars = arrayOfNulls<SeekBar>(STREAMS.size)
    private val streamMuteMemory = IntArray(STREAMS.size)

    private lateinit var appSessionsContainer: LinearLayout
    private lateinit var outputDevicesContainer: LinearLayout
    private var lastSessionKey = ""
    private var lastDeviceKey = ""
    private val sessionDragging = mutableMapOf<String, Boolean>()

    private val refreshTick = object : Runnable {
        override fun run() {
            refreshStreams()
            refreshSessions()
            refreshOutputs()
            handler.postDelayed(this, 400)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        sessionManager = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16))
        }

        root.addView(sectionHeader("EarTrumpet", "Mezclador de volumen para Android", big = true))
        root.addView(sectionHeader("Volumen del sistema", "En vivo — igual que el panel de volumen de Android."))
        STREAMS.forEachIndexed { index, spec -> root.addView(buildStreamRow(index, spec)) }

        root.addView(sectionHeader("Por app", "Volumen independiente de cada app, cuando Android lo permite."))
        appSessionsContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(appSessionsContainer)

        root.addView(sectionHeader("Salida de audio", "Dispositivos conectados."))
        outputDevicesContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(outputDevicesContainer)

        setContentView(ScrollView(this).apply { addView(root) })

        refreshStreams()
        refreshSessions()
        refreshOutputs()
    }

    override fun onResume() {
        super.onResume()
        handler.post(refreshTick)
    }

    override fun onPause() {
        super.onPause()
        handler.removeCallbacks(refreshTick)
    }

    // ---- Volumen del sistema ----

    private fun buildStreamRow(index: Int, spec: StreamSpec): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(6), 0, dp(6))
        }
        val label = TextView(this).apply {
            text = spec.label
            textSize = 13f
            layoutParams = LinearLayout.LayoutParams(dp(110), LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        val mute = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_lock_silent_mode)
            setBackgroundColor(0x00000000)
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(40))
            setOnClickListener { toggleMute(index, spec) }
        }
        val bar = SeekBar(this).apply {
            max = audioManager.getStreamMaxVolume(spec.streamType)
            progress = audioManager.getStreamVolume(spec.streamType)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(seekBar: SeekBar) { streamDragging[index] = true }
                override fun onStopTrackingTouch(seekBar: SeekBar) { streamDragging[index] = false }
                override fun onProgressChanged(seekBar: SeekBar, value: Int, fromUser: Boolean) {
                    if (!fromUser) return
                    try { audioManager.setStreamVolume(spec.streamType, value, 0) }
                    catch (_: SecurityException) { toast("Android bloqueó este stream (restricción del sistema).") }
                }
            })
        }
        streamBars[index] = bar
        row.addView(label)
        row.addView(mute)
        row.addView(bar)
        return row
    }

    private fun toggleMute(index: Int, spec: StreamSpec) {
        val current = audioManager.getStreamVolume(spec.streamType)
        try {
            if (current > 0) {
                streamMuteMemory[index] = current
                audioManager.setStreamVolume(spec.streamType, 0, 0)
            } else {
                val restore = streamMuteMemory[index].takeIf { it > 0 } ?: (audioManager.getStreamMaxVolume(spec.streamType) / 2)
                audioManager.setStreamVolume(spec.streamType, restore, 0)
            }
        } catch (_: SecurityException) {
            toast("Android bloqueó este stream (restricción del sistema).")
        }
    }

    private fun refreshStreams() {
        STREAMS.forEachIndexed { index, spec ->
            if (streamDragging[index]) return@forEachIndexed
            streamBars[index]?.progress = audioManager.getStreamVolume(spec.streamType)
        }
    }

    // ---- Por app ----

    private fun refreshSessions() {
        val hasAccess = MediaSessionHelper.hasAccess(this)
        val controllers = if (hasAccess) MediaSessionHelper.activeSessions(this, sessionManager) else emptyList()
        val key = if (!hasAccess) "no-access" else controllers.joinToString("|") { it.packageName }
        if (key == lastSessionKey) {
            // Same set of apps as last tick — just move sliders that aren't being dragged.
            controllers.forEach { controller ->
                val bar = appSessionsContainer.findViewWithTag<SeekBar>("session-${controller.packageName}")
                if (bar != null && sessionDragging[controller.packageName] != true) {
                    val info = controller.playbackInfo
                    if (info != null) bar.progress = info.currentVolume
                }
            }
            return
        }
        lastSessionKey = key
        appSessionsContainer.removeAllViews()
        if (!hasAccess) {
            appSessionsContainer.addView(permissionCard())
            return
        }
        if (controllers.isEmpty()) {
            appSessionsContainer.addView(mutedNote("Ninguna app está reproduciendo audio ahora."))
            return
        }
        controllers.forEach { controller -> appSessionsContainer.addView(buildSessionRow(controller)) }
    }

    private fun permissionCard(): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(8), dp(4), dp(12))
        }
        card.addView(mutedNote("Para controlar el volumen de cada app, Android necesita que le das acceso a notificaciones a EarTrumpet (no lee su contenido, solo lista qué app está reproduciendo audio)."))
        card.addView(Button(this).apply {
            text = "Activar acceso"
            setOnClickListener { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
        })
        return card
    }

    private fun buildSessionRow(controller: MediaController): View {
        val info = controller.playbackInfo
        val independent = info != null && MediaSessionHelper.isIndependent(info)
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(6), 0, dp(6))
        }
        val title = TextView(this).apply {
            text = MediaSessionHelper.appLabel(this@MainActivity, controller.packageName)
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
        }
        val subtitle = TextView(this).apply {
            text = if (independent) "Volumen independiente" else "Usa el volumen de Música — Android no permite aislar apps locales sin root"
            textSize = 11f
            setTextColor(0xFF6B7280.toInt())
        }
        val bar = SeekBar(this).apply {
            tag = "session-${controller.packageName}"
            isEnabled = independent
            max = info?.maxVolume ?: 1
            progress = info?.currentVolume ?: 0
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(seekBar: SeekBar) { sessionDragging[controller.packageName] = true }
                override fun onStopTrackingTouch(seekBar: SeekBar) { sessionDragging[controller.packageName] = false }
                override fun onProgressChanged(seekBar: SeekBar, value: Int, fromUser: Boolean) {
                    if (!fromUser || !independent) return
                    try { controller.setVolumeTo(value, 0) } catch (_: SecurityException) { /* session revoked mid-drag */ }
                }
            })
        }
        row.addView(title)
        row.addView(subtitle)
        row.addView(bar)
        return row
    }

    // ---- Salida de audio ----

    private fun refreshOutputs() {
        val devices = OutputDeviceHelper.outputs(audioManager)
        val current = OutputDeviceHelper.currentCommunicationDevice(audioManager)
        val key = devices.joinToString("|") { it.id.toString() } + "#" + (current?.id ?: -1)
        if (key == lastDeviceKey) return
        lastDeviceKey = key
        outputDevicesContainer.removeAllViews()
        if (devices.isEmpty()) {
            outputDevicesContainer.addView(mutedNote("No se detectaron salidas de audio."))
            return
        }
        devices.forEach { device -> outputDevicesContainer.addView(buildOutputRow(device, current)) }
    }

    private fun buildOutputRow(device: AudioDeviceInfo, current: AudioDeviceInfo?): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(6), 0, dp(6))
        }
        val isCurrent = current != null && current.id == device.id
        val label = TextView(this).apply {
            text = (if (isCurrent) "● " else "○ ") + OutputDeviceHelper.label(device)
            textSize = 13f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        row.addView(label)
        if (OutputDeviceHelper.canSwitchCommunicationDevice() && !isCurrent) {
            row.addView(Button(this).apply {
                text = "Usar para llamadas"
                textSize = 11f
                setOnClickListener {
                    val ok = OutputDeviceHelper.switchCommunicationDevice(audioManager, device)
                    toast(if (ok) "Cambiado." else "Android rechazó el cambio.")
                    lastDeviceKey = ""
                    refreshOutputs()
                }
            })
        }
        return row
    }

    // ---- shared helpers ----

    private fun sectionHeader(title: String, subtitle: String, big: Boolean = false): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(if (big) 4 else 18), 0, dp(4))
        }
        box.addView(TextView(this).apply {
            text = title
            textSize = if (big) 20f else 15f
            setTypeface(typeface, Typeface.BOLD)
        })
        box.addView(TextView(this).apply {
            text = subtitle
            textSize = 11.5f
            setTextColor(0xFF6B7280.toInt())
        })
        return box
    }

    private fun mutedNote(text: String): View = TextView(this).apply {
        this.text = text
        textSize = 12f
        setTextColor(0xFF6B7280.toInt())
        setPadding(0, dp(4), 0, dp(8))
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
