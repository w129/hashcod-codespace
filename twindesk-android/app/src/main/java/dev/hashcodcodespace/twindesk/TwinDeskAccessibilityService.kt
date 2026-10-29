package dev.hashcodcodespace.twindesk

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.view.accessibility.AccessibilityEvent

/**
 * Injects the taps ScreenCaptureService receives over the WebRTC data channel (already scaled to
 * this device's capture resolution) via dispatchGesture(). Android only ever runs one instance of
 * an enabled AccessibilityService, so the companion `instance` reference is the standard way other
 * classes reach it — it is null whenever the person has not turned the service on in
 * Settings > Accessibility (see MainActivity), and callers must check for that.
 */
class TwinDeskAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile var instance: TwinDeskAccessibilityService? = null
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // TODO: forward relevant window/content changes to the platform over the active session.
    }

    override fun onInterrupt() {
        // TODO: tear down any in-progress remote-control session.
    }

    /** A single tap at device pixel coordinates (x, y). */
    fun remoteTap(x: Float, y: Float) {
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 60))
            .build()
        dispatchGesture(gesture, null, null)
    }
}
