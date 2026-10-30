package dev.hashcodcodespace.eartrumpet

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import androidx.core.app.NotificationManagerCompat

/**
 * Wraps MediaSessionManager — Android's actual public-API path to a per-app volume mixer. It
 * lists other apps' active MediaControllers once the user has granted this app notification
 * access (same Settings screen as any notification-reading app; see MainActivity's permission
 * card). A controller's PlaybackInfo tells us whether it's genuinely independent:
 *  - PLAYBACK_TYPE_REMOTE + VOLUME_CONTROL_ABSOLUTE: a real per-app slider (casting, some
 *    Bluetooth/remote-route players) — setVolumeTo() actually moves only that app.
 *  - PLAYBACK_TYPE_LOCAL (the common case): the app just plays on a shared system stream
 *    (usually STREAM_MUSIC) — Android gives no way to isolate that without root, so we show it
 *    read-only and say so, rather than fake a slider that would secretly move everyone's music.
 */
object MediaSessionHelper {
    fun listenerComponent(context: Context) = ComponentName(context, EarTrumpetNotificationListener::class.java)

    fun hasAccess(context: Context): Boolean =
        NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)

    fun appLabel(context: Context, packageName: String): String = try {
        val pm = context.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
        packageName
    }

    fun isIndependent(info: MediaController.PlaybackInfo): Boolean =
        info.playbackType == MediaController.PlaybackInfo.PLAYBACK_TYPE_REMOTE &&
            info.volumeControl == android.media.VolumeProvider.VOLUME_CONTROL_ABSOLUTE

    fun activeSessions(context: Context, manager: MediaSessionManager): List<MediaController> = try {
        manager.getActiveSessions(listenerComponent(context))
    } catch (_: SecurityException) {
        emptyList()
    }
}
