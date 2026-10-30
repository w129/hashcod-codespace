package dev.hashcodcodespace.eartrumpet

import android.media.AudioManager

/** The real, working equivalent of EarTrumpet's "standalone volume mixer" on Android: system
 * stream volumes. Android has no public per-app audio-session gain API (that's Windows' Core
 * Audio Session API / ISimpleAudioVolume) — every third-party sideloaded app is limited to these
 * shared streams, same as the system Volume panel. */
data class StreamSpec(val streamType: Int, val label: String)

val STREAMS = listOf(
    StreamSpec(AudioManager.STREAM_MUSIC, "Música y medios"),
    StreamSpec(AudioManager.STREAM_RING, "Tonos de llamada"),
    StreamSpec(AudioManager.STREAM_NOTIFICATION, "Notificaciones"),
    StreamSpec(AudioManager.STREAM_ALARM, "Alarma"),
    StreamSpec(AudioManager.STREAM_SYSTEM, "Sistema"),
    StreamSpec(AudioManager.STREAM_VOICE_CALL, "Llamadas"),
)
