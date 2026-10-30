package dev.hashcodcodespace.eartrumpet

import android.service.notification.NotificationListenerService

/**
 * Exists only so Android lets the user grant this app notification-listener access from Settings
 * (Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS). Once granted, MediaSessionManager.
 * getActiveSessions(ComponentName) — called from MainActivity, not from this service — starts
 * returning other apps' active MediaControllers. This is Android's real, public-API equivalent of
 * EarTrumpet's per-app volume: it has no use for notification content, so every callback is a
 * no-op.
 */
class EarTrumpetNotificationListener : NotificationListenerService()
