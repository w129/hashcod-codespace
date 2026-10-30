package dev.hashcodcodespace.eartrumpet

import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build

/**
 * EarTrumpet's "move apps between playback devices" has no Android equivalent either — a
 * third-party app can't force another app's playback route without that app's own Cast/
 * MediaRouter integration. What Android DOES let this app switch is which device the device uses
 * for calls/voice ("communication device", API 31+) — AudioManager.setCommunicationDevice(). For
 * everything else this is a real, live list of what's connected, not a dead-end dropdown.
 */
object OutputDeviceHelper {
    fun outputs(audioManager: AudioManager): List<AudioDeviceInfo> =
        audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()

    fun label(device: AudioDeviceInfo): String = when (device.type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Altavoz del teléfono"
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Auricular de llamada"
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Auriculares con cable"
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> device.productName?.toString()?.takeIf { it.isNotBlank() } ?: "Bluetooth (audio)"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> device.productName?.toString()?.takeIf { it.isNotBlank() } ?: "Bluetooth (llamadas)"
        AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE -> "USB"
        AudioDeviceInfo.TYPE_HDMI -> "HDMI"
        else -> device.productName?.toString()?.takeIf { it.isNotBlank() } ?: "Dispositivo de audio"
    }

    fun canSwitchCommunicationDevice(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

    fun currentCommunicationDevice(audioManager: AudioManager): AudioDeviceInfo? =
        if (canSwitchCommunicationDevice()) audioManager.communicationDevice else null

    /** Returns true if the switch was accepted. Only meaningful on API 31+. */
    fun switchCommunicationDevice(audioManager: AudioManager, device: AudioDeviceInfo): Boolean =
        if (canSwitchCommunicationDevice()) {
            try { audioManager.setCommunicationDevice(device) } catch (_: SecurityException) { false }
        } else false
}
