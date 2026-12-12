package dev.hossainabir.voicebeam

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class VoiceBeamMessagingService : FirebaseMessagingService() {

    companion object {
        const val CHANNEL_ID = "voicebeam_incoming_voice"
        const val CHANNEL_NAME = "Incoming Voice & Rings"
        const val NOTIFICATION_ID = 41001
        const val PREFS_NAME = "voicebeam_native_prefs"
        const val KEY_FCM_TOKEN = "fcm_token"
        const val KEY_APP_FOREGROUND = "app_foreground"
        const val KEY_FOREGROUND_AT = "app_foreground_at"
        const val KEY_RECEIVED_VOLUME = "received_volume_percent"
        const val KEY_PLAYED_IDS = "played_msg_ids"

        /** True only while the activity is resumed (heartbeat-fresh). */
        fun isAppForeground(context: Context): Boolean {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (!prefs.getBoolean(KEY_APP_FOREGROUND, false)) return false
            val at = prefs.getLong(KEY_FOREGROUND_AT, 0L)
            // Stale flag (crash/kill without onPause) must not silence
            // closed-app playback: heartbeat refreshes every 10s.
            return System.currentTimeMillis() - at < 25_000L
        }

        fun receivedVolumePercent(context: Context): Int {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getInt(KEY_RECEIVED_VOLUME, 85).coerceIn(0, 100)
        }

        /** Returns false if this id already played (retry/collapse dupe). */
        fun claimPlayback(context: Context, msgId: String): Boolean {
            if (msgId.isBlank()) return true
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val ids = prefs.getStringSet(KEY_PLAYED_IDS, emptySet())?.toMutableSet() ?: mutableSetOf()
            if (ids.contains(msgId)) return false
            ids.add(msgId)
            while (ids.size > 100) ids.remove(ids.first())
            prefs.edit().putStringSet(KEY_PLAYED_IDS, ids).apply()
            return true
        }

        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val existing = nm.getNotificationChannel(CHANNEL_ID)
            if (existing != null) return

            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                // Auto-pass: the foreground service plays the selected tone /
                // voice clip itself. The channel must stay silent so no
                // default call ringtone ever sounds.
                description = "Incoming voice clips and rings that auto-play loudly through the speaker."
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 400, 180, 400, 180, 500)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setBypassDnd(true)
                setSound(null, null)
            }
            nm.createNotificationChannel(channel)
        }
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_FCM_TOKEN, token)
            .apply()
        VoiceBeamNativePlugin.notifyNewToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        if (data.isEmpty()) return

        val type = (data["type"] ?: "").lowercase()
        val senderId = data["senderId"] ?: data["sender"] ?: "FRIEND"
        val senderName = data["senderName"] ?: "@$senderId"
        val targetType = if (data["targetType"] == "channel") "channel" else "direct"
        val channelCode = data["channelCode"] ?: ""
        val audioUrl = data["clipUrl"] ?: data["audioUrl"] ?: ""
        val msgId = data["msgId"] ?: "msg-${System.currentTimeMillis()}"
        val toneId = data["toneId"] ?: "chime"

        if (type == "cancel" || type == "ring:cancel") {
            stopAndDismiss(msgId)
            return
        }

        // Single-play: app OPEN (foreground) -> web layer plays once at
        // normal volume; native must stay silent or it plays twice
        // (second time very loud). App closed/hidden -> native plays.
        if (isAppForeground(this)) return
        if (!claimPlayback(this, msgId)) return

        ensureChannel(this)
        acquireShortWakeLock()

        val isVoiceClip = (type == "voice" || type == "voice:push") && audioUrl.isNotBlank()
        // Panic reuses the ring auto-pass path with the emergency tone:
        // loud sound out of the speaker, no call screen. Server already
        // applied block rules; mute/quiet hours are overridden by design.
        val isLiveCall = type == "live:push" || type == "live"

        // 1) Start foreground service immediately so the selected tone / voice
        //    clip auto-plays loudly through the speaker, even with screen off.
        //    Auto-pass design: ring and voice are sounds, not calls — no
        //    call screen, no answer/dismiss UI, app stays in its place.
        val svcIntent = Intent(this, VoicePlaybackForegroundService::class.java).apply {
            action = if (isVoiceClip) {
                VoicePlaybackForegroundService.ACTION_PLAY_VOICE_CLIP
            } else {
                VoicePlaybackForegroundService.ACTION_START_RING
            }
            putExtra(VoicePlaybackForegroundService.EXTRA_MSG_ID, msgId)
            putExtra(VoicePlaybackForegroundService.EXTRA_SENDER_ID, senderId)
            putExtra(VoicePlaybackForegroundService.EXTRA_SENDER_NAME, senderName)
            putExtra(VoicePlaybackForegroundService.EXTRA_TARGET_TYPE, targetType)
            putExtra(VoicePlaybackForegroundService.EXTRA_CHANNEL_CODE, channelCode)
            putExtra(VoicePlaybackForegroundService.EXTRA_AUDIO_URL, audioUrl)
            putExtra(
                VoicePlaybackForegroundService.EXTRA_TONE_ID,
                if (type == "panic") "emergency" else toneId
            )
            putExtra(VoicePlaybackForegroundService.EXTRA_IS_LIVE_CALL, isLiveCall)
        }
        try {
            // High-priority FCM data message grants a temporary exemption
            // from Android 12+ background FGS-start restrictions; starting
            // immediately here is what makes swiped-away auto-play work on
            // Infinix/Samsung/Oppo/Xiaomi.
            ContextCompat.startForegroundService(this, svcIntent)
        } catch (e: Exception) {
            // Rare OEM refusal: never fail silently — leave a loud,
            // tappable notification so the voice is still heard.
            showFallbackNotification(senderName, senderId, isVoiceClip)
        }

        // 2) CallStyle full-screen incoming UI is ONLY for live calls.
        //    Ring and voice clips auto-pass as sound with no call UI.
        if (isLiveCall) {
            showCallStyleNotification(
                msgId = msgId,
                senderId = senderId,
                senderName = senderName,
                targetType = targetType,
                channelCode = channelCode,
                audioUrl = audioUrl,
                toneId = toneId,
                isVoiceClip = isVoiceClip
            )
        }
    }

    private fun showCallStyleNotification(
        msgId: String,
        senderId: String,
        senderName: String,
        targetType: String,
        channelCode: String,
        audioUrl: String,
        toneId: String,
        isVoiceClip: Boolean
    ) {
        val fullScreenIntent = Intent(this, IncomingVoiceActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(VoicePlaybackForegroundService.EXTRA_MSG_ID, msgId)
            putExtra(VoicePlaybackForegroundService.EXTRA_SENDER_ID, senderId)
            putExtra(VoicePlaybackForegroundService.EXTRA_SENDER_NAME, senderName)
            putExtra(VoicePlaybackForegroundService.EXTRA_TARGET_TYPE, targetType)
            putExtra(VoicePlaybackForegroundService.EXTRA_CHANNEL_CODE, channelCode)
            putExtra(VoicePlaybackForegroundService.EXTRA_AUDIO_URL, audioUrl)
            putExtra(VoicePlaybackForegroundService.EXTRA_TONE_ID, toneId)
            putExtra(VoicePlaybackForegroundService.EXTRA_IS_VOICE_CLIP, isVoiceClip)
        }
        val fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            101,
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val replyIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(VoicePlaybackForegroundService.EXTRA_ACTION_TYPE, "reply_live")
            putExtra(VoicePlaybackForegroundService.EXTRA_MSG_ID, msgId)
            putExtra(VoicePlaybackForegroundService.EXTRA_SENDER_ID, senderId)
            putExtra(VoicePlaybackForegroundService.EXTRA_SENDER_NAME, senderName)
            putExtra(VoicePlaybackForegroundService.EXTRA_TARGET_TYPE, targetType)
            putExtra(VoicePlaybackForegroundService.EXTRA_CHANNEL_CODE, channelCode)
            putExtra(VoicePlaybackForegroundService.EXTRA_AUDIO_URL, audioUrl)
            putExtra(VoicePlaybackForegroundService.EXTRA_TONE_ID, toneId)
        }
        val replyPendingIntent = PendingIntent.getActivity(
            this,
            102,
            replyIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val dismissIntent = Intent(this, VoicePlaybackForegroundService::class.java).apply {
            action = VoicePlaybackForegroundService.ACTION_STOP_ALL
        }
        val dismissPendingIntent = PendingIntent.getService(
            this,
            103,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val caller = Person.Builder()
            .setName(senderName)
            .setImportant(true)
            .build()

        val contentText = if (isVoiceClip) {
            "Incoming loud voice message (@$senderId)"
        } else {
            "Incoming VoiceBeam Ring (@$senderId)"
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_voicebeam)
                .setColor(0xFFF97316.toInt())
            .setContentTitle(senderName)
            .setContentText(contentText)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setSilent(true)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .setContentIntent(fullScreenPendingIntent)
            .setStyle(
                NotificationCompat.CallStyle.forIncomingCall(
                    caller,
                    dismissPendingIntent,
                    replyPendingIntent
                )
            )

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, builder.build())
    }

    private fun showFallbackNotification(senderName: String, senderId: String, isVoiceClip: Boolean) {
        try {
            val openIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val pending = PendingIntent.getActivity(
                this, 104, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_voicebeam)
                .setColor(0xFFF97316.toInt())
                .setContentTitle(senderName)
                .setContentText(if (isVoiceClip) "Voice message from @$senderId — tap to listen" else "Ring from @$senderId — tap to open")
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setContentIntent(pending)
                .build()
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIFICATION_ID + 1, notification)
        } catch (e: Exception) {
            // nothing more we can do on this OEM
        }
    }

    private fun stopAndDismiss(msgId: String) {
        val stopIntent = Intent(this, VoicePlaybackForegroundService::class.java).apply {
            action = VoicePlaybackForegroundService.ACTION_STOP_ALL
            putExtra(VoicePlaybackForegroundService.EXTRA_MSG_ID, msgId)
        }
        try {
            startService(stopIntent)
        } catch (e: Exception) {
            // Background start refused (Android 12+): playback service
            // stops itself after the tone/clip; notification cancel below
            // still runs.
        }

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(NOTIFICATION_ID)
        sendBroadcast(Intent(IncomingVoiceActivity.ACTION_CLOSE_INCOMING_UI).setPackage(packageName))
    }

    private fun acquireShortWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            @Suppress("DEPRECATION")
            val wl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "voicebeam:IncomingWakeLock"
            )
            wl.acquire(10_000L)
        } catch (e: Exception) {
            // ignore on restricted OEMs
        }
    }
}
