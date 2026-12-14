package dev.hossainabir.voicebeam

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * After reboot (incl. HyperOS locked-boot), re-ensure the incoming
 * voice channel and flush persisted Delivered/Heard acks so sender
 * state converges without the user opening the app. No playback,
 * no fake states: acks only ever record real device events.
 */
class VoiceBeamBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        try {
            VoiceBeamMessagingService.ensureChannel(context)
        } catch (_: Throwable) { /* channel re-created on next push */ }
        try {
            VoicePlaybackForegroundService.flushPendingAcks(context)
        } catch (_: Throwable) { /* retried on next service/plugin start */ }
    }
}
