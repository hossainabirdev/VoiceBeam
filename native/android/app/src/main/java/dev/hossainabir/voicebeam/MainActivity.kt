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
        bridge?.webView?.let { wv ->
            wv.setBackgroundColor(Color.parseColor("#09090b"))
            try {
                wv.settings.mediaPlaybackRequiresUserGesture = false
                wv.settings.setGeolocationEnabled(false)
            } catch (_: Throwable) {
                // ignore on restricted WebViews
            }
        }
        handleVoiceLaunchIntent(intent)
        handleDeepLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleVoiceLaunchIntent(intent)
        handleDeepLink(intent)
    }

    /** Invite/channel/direct links: load the same URL the PWA would open. */
    private fun handleDeepLink(intent: Intent?) {
        val data = intent?.data ?: return
        try {
            val url = when (data.scheme) {
                "https" -> data.toString()
                "voicebeam" -> {
                    val query = data.encodedQuery?.let { "?$it" } ?: ""
                    "https://voicebeam.hossainabirdev.workers.dev/$query"
                }
                else -> return
            }
            bridge?.webView?.post { bridge?.webView?.loadUrl(url) }
        } catch (_: Throwable) {
            // Bad link must never crash startup; app opens normally instead.
        }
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
