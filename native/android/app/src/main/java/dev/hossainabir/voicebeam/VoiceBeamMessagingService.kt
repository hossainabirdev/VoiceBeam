package dev.hossainabir.voicebeam

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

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
        const val KEY_LAST_PUSH_AT = "last_push_at"
        const val KEY_LAST_PUSH_TYPE = "last_push_type"
        private const val WORKER_ORIGIN = "https://voicebeam.hossainabirdev.workers.dev"
        private val tokenExecutor = Executors.newSingleThreadExecutor()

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
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val prevToken = prefs.getString(KEY_FCM_TOKEN, null)
        prefs.edit().putString(KEY_FCM_TOKEN, token).apply()
        VoiceBeamNativePlugin.notifyNewToken(token)

        // Upload rotated token immediately even if the app is completely closed.
        tokenExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = "$WORKER_ORIGIN/api/push/register"
                val cookies = try {
                    CookieManager.getInstance().getCookie(url)
                } catch (_: Throwable) {
                    null
                }
                if (cookies.isNullOrBlank()) return@execute
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 8000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("X-Requested-With", "VoiceBeam")
                    setRequestProperty("Cookie", cookies)
                }
                val safeTok = token.replace("\\", "").replace("\"", "")
                val safeOld = if (!prevToken.isNullOrBlank() && prevToken != token) {
                    prevToken.replace("\\", "").replace("\"", "")
                } else ""
                val body = if (safeOld.isNotEmpty()) {
                    "{\"token\":\"$safeTok\",\"oldToken\":\"$safeOld\",\"platform\":\"android\"}"
                } else {
                    "{\"token\":\"$safeTok\",\"platform\":\"android\"}"
                }
                conn.outputStream.use { it.write(body.toByteArray()) }
                conn.responseCode
            } catch (_: Throwable) {
                // App open heartbeat / retryUploadNativePushToken will self-heal next launch
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                    // ignore
                }
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        // Record every push arrival (even foreground) so Settings can
        // show honest push status — no silent failures on MIUI/HyperOS.
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putLong(KEY_LAST_PUSH_AT, System.currentTimeMillis())
                .putString(KEY_LAST_PUSH_TYPE, (data["type"] ?: "push").lowercase())
                .apply()
        } catch (_: Throwable) { /* diagnostics only */ }
        if (data.isEmpty()) return

        val type = (data["type"] ?: "").lowercase()
        val fromIdClean = data["fromId"]?.removePrefix("@")?.takeIf { it.isNotBlank() }
        val senderId = data["senderId"] ?: fromIdClean ?: data["sender"] ?: "FRIEND"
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
        // Auto-pass design: ring, panic, live, and voice clips auto-play
        // directly through the speaker with zero incoming call screen.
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
                .setOngoing(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setSilent(true)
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
