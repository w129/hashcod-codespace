package dev.hashcodcodespace.twindesk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.IntentCompat
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoTrack
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import kotlin.math.max

/**
 * Captures this phone's screen (MediaProjection), offers it over WebRTC to whichever browser tab
 * claimed the active pairing code, and relays that browser's remote-tap messages (received on the
 * peer connection's data channel) to TwinDeskAccessibilityService. One service instance = one call.
 *
 * Compiles against io.github.webrtc-sdk:android:144.7559.15 (see app/build.gradle.kts); a real
 * device still hasn't completed a live call through it, so treat that as the actual test of this
 * class, not this comment. If the signaling relay's offer/answer round-trip reaches this class but
 * no connection forms, the likely culprits are STUN-only ICE (no TURN relay — see README) or the
 * screen/phone being on networks that can't reach each other directly.
 */
class ScreenCaptureService : Service() {

    companion object {
        private const val TAG = "TwinDeskCapture"
        private const val NOTIFICATION_CHANNEL_ID = "twindesk-capture"
        private const val NOTIFICATION_ID = 1

        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_RESULT_DATA = "resultData"
        const val EXTRA_PAIR_CODE = "pairCode"
        const val EXTRA_DEVICE_TOKEN = "deviceToken"
        const val EXTRA_BASE_URL = "baseUrl"

        /** Capture resolution: a fixed, modest size rather than the device's native resolution —
         * simpler than querying DisplayMetrics here, and lighter to encode/decode. A future pass
         * can negotiate this with the browser instead of hardcoding it. */
        const val CAPTURE_WIDTH = 720
        const val CAPTURE_HEIGHT = 1280
        const val CAPTURE_FPS = 30
    }

    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var eglBase: EglBase
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var capturer: ScreenCapturerAndroid? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var dataChannel: DataChannel? = null
    private var signaling: SignalingClient? = null
    private var since = 0L
    @Volatile private var running = false
    // Set by stopCall() before it interrupts the executor thread, so the InterruptedException that
    // naturally follows (from Thread.sleep in the polling loops) doesn't overwrite the real reason
    // with a misleading "InterruptedException" notification.
    @Volatile private var stopReason: String? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) { stopSelf(); return START_NOT_STICKY }
        startForegroundWithNotification()

        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, -1)
        val resultData = IntentCompat.getParcelableExtra(intent, EXTRA_RESULT_DATA, Intent::class.java)
        val pairCode = intent.getStringExtra(EXTRA_PAIR_CODE)
        val deviceToken = intent.getStringExtra(EXTRA_DEVICE_TOKEN)
        val baseUrl = intent.getStringExtra(EXTRA_BASE_URL)
        if (resultData == null || pairCode == null || deviceToken == null || baseUrl == null) {
            Log.e(TAG, "Missing extras, stopping.")
            stopSelf(); return START_NOT_STICKY
        }

        executor.execute { startCall(resultCode, resultData, pairCode, deviceToken, baseUrl) }
        return START_NOT_STICKY
    }

    private fun startForegroundWithNotification() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(NOTIFICATION_CHANNEL_ID, "TwinDesk", NotificationManager.IMPORTANCE_LOW))
        }
        val openApp = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notification: Notification = NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setContentTitle("TwinDesk conectado")
            .setContentText("Hashcod Codespace puede ver y controlar este teléfono.")
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentIntent(openApp)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    /** Surfaces a failure in the persistent notification — the only UI this service has once MainActivity is gone. */
    private fun updateNotification(text: String) {
        val notification: Notification = NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setContentTitle("TwinDesk")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setOngoing(false)
            .build()
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
    }

    private fun startCall(resultCode: Int, resultData: Intent, pairCode: String, deviceToken: String, baseUrl: String) {
        try {
            startCallUnsafe(resultCode, resultData, pairCode, deviceToken, baseUrl)
        } catch (e: Throwable) {
            // Whatever broke here (a bad WebRTC call, a MediaProjection edge case, ...) must not
            // crash this process: it also hosts TwinDeskAccessibilityService, and an unhandled
            // crash here is exactly what makes Android report that service as "not working
            // correctly" even though its own code never ran. Fail this call instead.
            Log.e(TAG, "startCall failed", e)
            // stopReason already set means this exception is just the expected side effect of an
            // intentional stopCall() (it interrupts this thread's Thread.sleep) — that call already
            // posted the real reason; don't clobber it with the interrupt's own generic message.
            if (stopReason == null) updateNotification("TwinDesk: no se pudo conectar (${e.message ?: e::class.simpleName})")
            stopCall(null)
        }
    }

    private fun startCallUnsafe(resultCode: Int, resultData: Intent, pairCode: String, deviceToken: String, baseUrl: String) {
        running = true
        val client = SignalingClient(baseUrl)
        signaling = client

        eglBase = EglBase.create()
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(applicationContext).createInitializationOptions()
        )
        val factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase.eglBaseContext))
            .createPeerConnectionFactory()
        peerConnectionFactory = factory

        // ScreenCapturerAndroid obtains its own MediaProjection from resultData internally; getting
        // a second one from the same grant here was redundant and, on Android 14+'s stricter
        // MediaProjection lifecycle rules, a plausible source of instability. Let the capturer own it.
        val videoSource = factory.createVideoSource(/* isScreencast = */ true)
        val screenCapturer = ScreenCapturerAndroid(resultData, object : MediaProjection.Callback() {
            override fun onStop() { stopCall("TwinDesk: el sistema detuvo la grabación de pantalla.") }
        })
        capturer = screenCapturer
        val helper = SurfaceTextureHelper.create("TwinDeskCapture", eglBase.eglBaseContext)
        surfaceTextureHelper = helper
        screenCapturer.initialize(helper, applicationContext, videoSource.capturerObserver)
        screenCapturer.startCapture(CAPTURE_WIDTH, CAPTURE_HEIGHT, CAPTURE_FPS)
        val videoTrack = factory.createVideoTrack("twindesk-video", videoSource)

        val rtcConfig = PeerConnection.RTCConfiguration(
            listOf(PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer())
        ).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }

        val pc = factory.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
            override fun onSignalingChange(newState: PeerConnection.SignalingState) {}
            override fun onIceCandidate(candidate: IceCandidate) {
                executor.execute {
                    try {
                        client.send(pairCode, deviceToken, JSONObject().apply {
                            put("type", "ice")
                            put("candidate", JSONObject().apply {
                                put("candidate", candidate.sdp)
                                put("sdpMid", candidate.sdpMid)
                                put("sdpMLineIndex", candidate.sdpMLineIndex)
                            })
                        })
                    } catch (e: Exception) { Log.w(TAG, "Could not send ICE candidate", e) }
                }
            }
            override fun onDataChannel(channel: DataChannel) {
                dataChannel = channel
                channel.registerObserver(object : DataChannel.Observer {
                    override fun onBufferedAmountChange(previousAmount: Long) {}
                    override fun onStateChange() {}
                    override fun onMessage(buffer: DataChannel.Buffer) {
                        val bytes = ByteArray(buffer.data.remaining())
                        buffer.data.get(bytes)
                        handleRemoteMessage(String(bytes, StandardCharsets.UTF_8))
                    }
                })
            }
            override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
                Log.i(TAG, "Connection state: $newState")
                if (newState == PeerConnection.PeerConnectionState.FAILED) stopCall("TwinDesk: la conexión con el navegador falló (sin ruta directa — puede faltar un servidor TURN).")
                else if (newState == PeerConnection.PeerConnectionState.CLOSED) stopCall("TwinDesk: la conexión con el navegador se cerró.")
            }
            override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState) {}
            override fun onStandardizedIceConnectionChange(newState: PeerConnection.IceConnectionState) {}
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState) {}
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) {}
            override fun onAddStream(stream: MediaStream) {}
            override fun onRemoveStream(stream: MediaStream) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver, mediaStreams: Array<out MediaStream>) {}
        }) ?: run { stopCall("TwinDesk: no se pudo crear la conexión WebRTC."); return }
        peerConnection = pc

        pc.addTrack(videoTrack, listOf("twindesk-stream"))

        // The browser is the offerer (it created the data channel + a recvonly video transceiver
        // before sending its offer) — this side only ever answers.
        pollForOffer(client, pairCode, deviceToken, pc)
    }

    private fun pollForOffer(client: SignalingClient, pairCode: String, deviceToken: String, pc: PeerConnection) {
        while (running) {
            try {
                var offerSdp: String? = null
                since = client.poll(pairCode, deviceToken, since) { message ->
                    when (message.optString("type")) {
                        "offer" -> offerSdp = message.optString("sdp")
                        "ice" -> {
                            val candidateJson = message.optJSONObject("candidate") ?: return@poll
                            pc.addIceCandidate(IceCandidate(
                                candidateJson.optString("sdpMid"),
                                candidateJson.optInt("sdpMLineIndex"),
                                candidateJson.optString("candidate"),
                            ))
                        }
                    }
                }
                val sdp = offerSdp
                if (sdp != null) {
                    answerOffer(client, pairCode, deviceToken, pc, sdp)
                    return   // the offer only arrives once; keep listening for further ICE below
                }
            } catch (e: Exception) {
                Log.w(TAG, "Signaling poll failed (will retry)", e)
            }
            Thread.sleep(1000)
        }
    }

    private fun answerOffer(client: SignalingClient, pairCode: String, deviceToken: String, pc: PeerConnection, offerSdp: String) {
        pc.setRemoteDescription(object : SdpObserver by noopSdpObserver() {
            override fun onSetSuccess() {
                pc.createAnswer(object : SdpObserver by noopSdpObserver() {
                    override fun onCreateSuccess(answer: SessionDescription) {
                        pc.setLocalDescription(noopSdpObserver(), answer)
                        executor.execute {
                            try {
                                client.send(pairCode, deviceToken, JSONObject().apply { put("type", "answer"); put("sdp", answer.description) })
                            } catch (e: Exception) { Log.w(TAG, "Could not send answer", e) }
                        }
                    }
                }, MediaConstraints())
            }
        }, SessionDescription(SessionDescription.Type.OFFER, offerSdp))

        // Keep polling for late ICE candidates from the browser for the life of the call.
        executor.execute {
            while (running) {
                try { since = client.poll(pairCode, deviceToken, since) { message ->
                    if (message.optString("type") == "ice") {
                        val candidateJson = message.optJSONObject("candidate") ?: return@poll
                        pc.addIceCandidate(IceCandidate(candidateJson.optString("sdpMid"), candidateJson.optInt("sdpMLineIndex"), candidateJson.optString("candidate")))
                    }
                } } catch (e: Exception) { Log.w(TAG, "Signaling poll failed (will retry)", e) }
                Thread.sleep(1500)
            }
        }
    }

    /** `{"type":"tap","x":0..1,"y":0..1}` from the browser, scaled to this capture's own resolution. */
    private fun handleRemoteMessage(raw: String) {
        try {
            val message = JSONObject(raw)
            if (message.optString("type") != "tap") return
            val x = (message.optDouble("x", -1.0) * CAPTURE_WIDTH).toFloat()
            val y = (message.optDouble("y", -1.0) * CAPTURE_HEIGHT).toFloat()
            if (x < 0 || y < 0) return
            TwinDeskAccessibilityService.instance?.remoteTap(max(0f, x), max(0f, y))
        } catch (e: Exception) { Log.w(TAG, "Bad remote message: $raw", e) }
    }

    /** [reason] is shown in the notification when given; null means "already reported" or "normal teardown". */
    private fun stopCall(reason: String?) {
        if (reason != null) { stopReason = reason; updateNotification(reason) }
        running = false
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        try { dataChannel?.close() } catch (e: Exception) { /* already gone */ }
        try { peerConnection?.close() } catch (e: Exception) { /* already gone */ }
        try { capturer?.stopCapture() } catch (e: Exception) { /* already gone */ }
        try { capturer?.dispose() } catch (e: Exception) { /* already gone */ }
        try { surfaceTextureHelper?.dispose() } catch (e: Exception) { /* already gone */ }
        // capturer.stopCapture()/dispose() above already tear down the MediaProjection it obtained
        // internally from resultData — this class no longer holds a second one of its own.
        try { peerConnectionFactory?.dispose() } catch (e: Exception) { /* already gone */ }
        if (::eglBase.isInitialized) try { eglBase.release() } catch (e: Exception) { /* already gone */ }
        executor.shutdownNow()
        super.onDestroy()
    }
}

/** A SdpObserver whose four callbacks all default to no-ops, so each call site only overrides what it needs. */
fun noopSdpObserver(): SdpObserver = object : SdpObserver {
    override fun onCreateSuccess(sdp: SessionDescription) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(error: String?) {}
    override fun onSetFailure(error: String?) {}
}
