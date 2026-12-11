package dev.hossainabir.voicebeam

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        window.decorView.setBackgroundColor(Color.parseColor("#09090b"))
        registerPlugin(VoiceBeamNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        handleVoiceLaunchIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleVoiceLaunchIntent(intent)
    }

    private fun handleVoiceLaunchIntent(intent: Intent?) {
        val action = intent?.getStringExtra(VoicePlaybackForegroundService.EXTRA_ACTION_TYPE) ?: return
        val senderId = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_SENDER_ID)
        val senderName = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_SENDER_NAME)
        val targetType = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_TARGET_TYPE)
        val channelCode = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_CHANNEL_CODE)
        val audioUrl = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_AUDIO_URL)
        val msgId = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_MSG_ID)
        val toneId = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_TONE_ID)

        VoiceBeamNativePlugin.dispatchLaunchAction(
            action = action,
            msgId = msgId,
            senderId = senderId,
            senderName = senderName,
            targetType = targetType,
            channelCode = channelCode,
            audioUrl = audioUrl,
            toneId = toneId
        )
    }
}
