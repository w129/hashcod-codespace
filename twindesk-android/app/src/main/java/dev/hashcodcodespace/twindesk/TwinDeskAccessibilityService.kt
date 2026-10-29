package dev.hashcodcodespace.twindesk

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.view.accessibility.AccessibilityEvent

/**
 * Where remote input (taps, swipes, key events the platform sends once a session is live) will be
 * injected via dispatchGesture()/performGlobalAction(), and where app/window state Hashcod
 * Codespace shows in its UI will be read from onAccessibilityEvent(). Neither is implemented yet —
 * this only satisfies the service declaration so the permission flow in MainActivity has something
 * real to point at. See the README for the signaling/transport this still needs.
 */
class TwinDeskAccessibilityService : AccessibilityService() {

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // TODO: forward relevant window/content changes to the platform over the active session.
    }

    override fun onInterrupt() {
        // TODO: tear down any in-progress remote-control session.
    }

    /** Example of the gesture-injection shape a future remote tap/swipe handler will use. */
    private fun tap(x: Float, y: Float) {
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 50))
            .build()
        dispatchGesture(gesture, null, null)
    }
}
