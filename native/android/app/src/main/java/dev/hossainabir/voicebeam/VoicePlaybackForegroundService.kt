package dev.hossainabir.voicebeam

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.audiofx.LoudnessEnhancer
import android.os.Handler
import android.os.Looper
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

class VoicePlaybackForegroundService : Service() {

    companion object {
        const val ACTION_START_RING = "dev.hossainabir.voicebeam.ACTION_START_RING"
        const val ACTION_PLAY_VOICE_CLIP = "dev.hossainabir.voicebeam.ACTION_PLAY_VOICE_CLIP"
        const val ACTION_STOP_ALL = "dev.hossainabir.voicebeam.ACTION_STOP_ALL"

        const val EXTRA_ACTION_TYPE = "extra_action_type"
        const val EXTRA_MSG_ID = "extra_msg_id"
        const val EXTRA_SENDER_ID = "extra_sender_id"
        const val EXTRA_SENDER_NAME = "extra_sender_name"
        const val EXTRA_TARGET_TYPE = "extra_target_type"
        const val EXTRA_CHANNEL_CODE = "extra_channel_code"
        const val EXTRA_AUDIO_URL = "extra_audio_url"
        const val EXTRA_TONE_ID = "extra_tone_id"
        const val EXTRA_IS_VOICE_CLIP = "extra_is_voice_clip"
        const val EXTRA_IS_LIVE_CALL = "extra_is_live_call"

        private const val FG_NOTIFICATION_ID = 41002
        private const val WORKER_ORIGIN = "https://voicebeam.hossainabirdev.workers.dev"
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val playbackGen = AtomicLong(0L)
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var savedRingVolume: Int? = null
    private var savedMusicVolume: Int? = null
    private var savedAlarmVolume: Int? = null
    private var savedMode: Int? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var currentMsgId: String = ""
    private var currentTargetType: String = "direct"

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_STOP_ALL
        if (action == ACTION_STOP_ALL) {
            playbackGen.incrementAndGet()
            stopAllAndFinish()
            return START_NOT_STICKY
        }

        VoiceBeamMessagingService.ensureChannel(this)
        val senderName = intent?.getStringExtra(EXTRA_SENDER_NAME) ?: "VoiceBeam"
        promoteToForeground(senderName, action == ACTION_PLAY_VOICE_CLIP)
        acquirePartialWakeLock()

        if (action == ACTION_START_RING) {
            val toneId = intent?.getStringExtra(EXTRA_TONE_ID) ?: "chime"
            val isLiveCall = intent?.getBooleanExtra(EXTRA_IS_LIVE_CALL, false) == true
            playSelectedToneOnce(toneId, loopForLiveCall = isLiveCall)
        } else if (action == ACTION_PLAY_VOICE_CLIP) {
            val audioUrl = intent?.getStringExtra(EXTRA_AUDIO_URL) ?: ""
            val toneId = intent?.getStringExtra(EXTRA_TONE_ID) ?: "chime"
            currentMsgId = intent?.getStringExtra(EXTRA_MSG_ID) ?: ""
            currentTargetType = intent?.getStringExtra(EXTRA_TARGET_TYPE) ?: "direct"
            playIncomingVoiceClipLoudly(audioUrl, toneId)
        }

        return START_NOT_STICKY
    }

    private fun acquirePartialWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "voicebeam:PlaybackWakeLock").apply {
                setReferenceCounted(false)
                acquire(45_000L)
            }
        } catch (_: Throwable) {
            // ignore on restricted OEMs
        }
    }

    private fun releasePartialWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Throwable) {
            // ignore
        }
        wakeLock = null
    }

    private fun promoteToForeground(senderName: String, isVoiceClip: Boolean) {
        val stopIntent = Intent(this, VoicePlaybackForegroundService::class.java).apply {
            action = ACTION_STOP_ALL
        }
        val stopPi = PendingIntent.getService(
            this,
            201,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, VoiceBeamMessagingService.CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(if (isVoiceClip) "Voice from $senderName" else "Ring from $senderName")
            .setContentText("VoiceBeam loud audio path active")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setSilent(true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Dismiss", stopPi)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val hasMicPerm = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            val fgTypes = if (hasMicPerm && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            }
            startForeground(FG_NOTIFICATION_ID, notification, fgTypes)
        } else {
            startForeground(FG_NOTIFICATION_ID, notification)
        }
    }

    private fun shouldUseAlarmStream(am: AudioManager): Boolean {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val isDndActive = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            nm.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL
        return isDndActive || am.ringerMode != AudioManager.RINGER_MODE_NORMAL
    }

    private fun buildPlaybackAttributes(useRingStream: Boolean, useAlarmStream: Boolean): AudioAttributes {
        val usage = when {
            useAlarmStream -> AudioAttributes.USAGE_ALARM
            useRingStream -> AudioAttributes.USAGE_NOTIFICATION_RINGTONE
            else -> AudioAttributes.USAGE_MEDIA
        }
        val contentType = if (useRingStream) {
            AudioAttributes.CONTENT_TYPE_SONIFICATION
        } else {
            AudioAttributes.CONTENT_TYPE_SPEECH
        }
        return AudioAttributes.Builder()
            .setUsage(usage)
            .setContentType(contentType)
            .build()
    }

    private fun boostSpeakerAndAcquireFocus(
        useRingStream: Boolean,
        forceAlarmStream: Boolean = false
    ): Boolean {
        val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (savedMode == null) savedMode = am.mode
        am.mode = AudioManager.MODE_NORMAL
        @Suppress("DEPRECATION")
        am.isSpeakerphoneOn = true

        // Voice clips always use the alarm stream: on many phones the media
        // stream is capped quieter (faint closed-app voice), while alarm is
        // the loudest path and bypasses silent/DND like a real alarm.
        val useAlarm = forceAlarmStream || shouldUseAlarmStream(am)
        // Raise every stream playback could land on to max; previous values
        // are saved once and restored in restoreAudioState().
        if (savedAlarmVolume == null) savedAlarmVolume = am.getStreamVolume(AudioManager.STREAM_ALARM)
        if (savedRingVolume == null) savedRingVolume = am.getStreamVolume(AudioManager.STREAM_RING)
        if (savedMusicVolume == null) savedMusicVolume = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        for (stream in intArrayOf(
            AudioManager.STREAM_ALARM,
            AudioManager.STREAM_RING,
            AudioManager.STREAM_MUSIC
        )) {
            try {
                am.setStreamVolume(stream, am.getStreamMaxVolume(stream), 0)
            } catch (_: Throwable) {
                // DND policy restricted; alarm attributes still attempt bypass where OEM permits
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val attrs = buildPlaybackAttributes(useRingStream, useAlarm)
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attrs)
                .setWillPauseWhenDucked(false)
                .build()
            audioFocusRequest = req
            am.requestAudioFocus(req)
        }
        return useAlarm
    }

    private fun toneResId(toneId: String): Int = when (toneId.lowercase()) {
        "pop" -> R.raw.tone_pop
        "cbchime" -> R.raw.tone_cbchime
        "ding" -> R.raw.tone_ding
        "bubble" -> R.raw.tone_bubble
        "ping" -> R.raw.tone_ping
        "triple" -> R.raw.tone_triple
        "whistle" -> R.raw.tone_whistle
        "bell" -> R.raw.tone_bell
        "sparkle" -> R.raw.tone_sparkle
        "alert" -> R.raw.tone_alert
        "melody" -> R.raw.tone_melody
        "knock" -> R.raw.tone_knock
        "chirp" -> R.raw.tone_chirp
        "ripple" -> R.raw.tone_ripple
        "breeze" -> R.raw.tone_breeze
        "pulse" -> R.raw.tone_pulse
        "spark" -> R.raw.tone_spark
        "trill" -> R.raw.tone_trill
        "bird" -> R.raw.tone_bird
        "emergency" -> R.raw.tone_emergency
        else -> R.raw.tone_chime
    }

    /**
     * Auto-pass ring: play the SELECTED tone once, loudly, through the
     * speaker, then stop by itself. No default call ringtone, no looping,
     * no call UI. Live calls are the only exception: the tone loops until
     * the call is answered/dismissed (ACTION_STOP_ALL).
     */
    private fun playSelectedToneOnce(toneId: String, loopForLiveCall: Boolean = false) {
        val myGen = playbackGen.incrementAndGet()
        stopPlaybackOnly()
        val useAlarm = boostSpeakerAndAcquireFocus(useRingStream = true)
        startShortAlertVibration()

        try {
            val attrs = buildPlaybackAttributes(useRingStream = true, useAlarmStream = useAlarm)
            val afd = resources.openRawResourceFd(toneResId(toneId))
            mediaPlayer = MediaPlayer().apply {
                setAudioAttributes(attrs)
                setWakeMode(applicationContext, PowerManager.PARTIAL_WAKE_LOCK)
                setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                isLooping = loopForLiveCall
                setVolume(1.0f, 1.0f)
                setOnCompletionListener {
                    try { afd.close() } catch (_: Throwable) { }
                    if (!loopForLiveCall && playbackGen.get() == myGen) {
                        stopAllAndFinish()
                    }
                }
                setOnErrorListener { _, _, _ ->
                    try { afd.close() } catch (_: Throwable) { }
                    if (playbackGen.get() == myGen) {
                        stopAllAndFinish()
                    }
                    true
                }
                prepare()
                attachLoudnessBoost(this)
                if (playbackGen.get() == myGen) {
                    start()
                } else {
                    try { afd.close() } catch (_: Throwable) { }
                    release()
                }
            }
        } catch (_: Throwable) {
            if (playbackGen.get() == myGen) {
                stopAllAndFinish()
            }
        }
    }

    private fun playIncomingVoiceClipLoudly(rawUrl: String, toneId: String = "chime") {
        val myGen = playbackGen.incrementAndGet()
        stopPlaybackOnly()
        val useAlarm = boostSpeakerAndAcquireFocus(useRingStream = false, forceAlarmStream = true)
        startShortAlertVibration()

        if (rawUrl.isBlank()) {
            stopAllAndFinish()
            return
        }

        val resolvedUrl = if (rawUrl.startsWith("http")) rawUrl else "$WORKER_ORIGIN$rawUrl"
        executor.execute {
            val tmpFile = File(cacheDir, "incoming_clip_${System.currentTimeMillis()}.wav")
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(resolvedUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8000
                    readTimeout = 12000
                    instanceFollowRedirects = true
                    val cookies = try {
                        CookieManager.getInstance().getCookie(resolvedUrl)
                    } catch (_: Throwable) {
                        null
                    }
                    if (!cookies.isNullOrBlank()) {
                        setRequestProperty("Cookie", cookies)
                    }
                }
                val status = conn.responseCode
                if (status !in 200..299) {
                    throw IllegalStateException("Clip download HTTP $status")
                }
                conn.inputStream.use { input ->
                    FileOutputStream(tmpFile).use { output ->
                        input.copyTo(output)
                    }
                }

                if (playbackGen.get() != myGen) {
                    tmpFile.delete()
                    return@execute
                }

                val attrs = buildPlaybackAttributes(useRingStream = false, useAlarmStream = useAlarm)
                mediaPlayer = MediaPlayer().apply {
                    setAudioAttributes(attrs)
                    setWakeMode(applicationContext, PowerManager.PARTIAL_WAKE_LOCK)
                    setDataSource(tmpFile.absolutePath)
                    setVolume(1.0f, 1.0f)
                    setOnCompletionListener {
                        tmpFile.delete()
                        if (playbackGen.get() == myGen) {
                            // Receiver listened (closed-app auto-play counts):
                            // direct clips disappear for both sides.
                            reportHeardAndFinish()
                        }
                    }
                    setOnErrorListener { _, _, _ ->
                        tmpFile.delete()
                        if (playbackGen.get() == myGen) {
                            stopAllAndFinish()
                        }
                        true
                    }
                    prepare()
                    attachLoudnessBoost(this)
                    if (playbackGen.get() == myGen) {
                        start()
                    } else {
                        tmpFile.delete()
                        release()
                    }
                }
            } catch (_: Throwable) {
                // Clip download/playback failed (bad URL, HTTP error, no
                // network, corrupt file). Do NOT go silent — fall back to the
                // selected tone, played once loudly, so the user still hears
                // that a voice arrived even when the app is closed.
                tmpFile.delete()
                if (playbackGen.get() == myGen) {
                    playSelectedToneOnce(toneId)
                }
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                    // ignore
                }
            }
        }
    }

    private fun startShortAlertVibration() {
        val v = getVibratorCompat() ?: return
        vibrator = v
        val pattern = longArrayOf(0, 260, 80, 260)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            v.vibrate(VibrationEffect.createWaveform(pattern, -1))
        } else {
            @Suppress("DEPRECATION")
            v.vibrate(pattern, -1)
        }
    }

    private fun getVibratorCompat(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
            vm.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
    }

    /** +12 dB loudness enhancement on the player's audio session. */
    private fun attachLoudnessBoost(player: MediaPlayer) {
        try {
            loudnessEnhancer?.release()
            loudnessEnhancer = LoudnessEnhancer(player.audioSessionId).apply {
                setTargetGain(1200)
                enabled = true
            }
        } catch (_: Throwable) {
            // Some OEMs reject audio effects; stream max + alarm path remain.
            loudnessEnhancer = null
        }
    }

    /**
     * Disappearing voice: after a direct clip finishes auto-playing, tell
     * the server the receiver heard it so it is deleted for both sides.
     * Channel clips and failed playback (tone fallback) never report.
     */
    private fun reportHeardAndFinish() {
        val msgId = currentMsgId
        if (currentTargetType != "direct" || msgId.isBlank()) {
            stopAllAndFinish()
            return
        }
        executor.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = "$WORKER_ORIGIN/api/voice/heard"
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 6000
                    readTimeout = 6000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("X-Requested-With", "VoiceBeam")
                    val cookies = try {
                        CookieManager.getInstance().getCookie(url)
                    } catch (_: Throwable) {
                        null
                    }
                    if (!cookies.isNullOrBlank()) {
                        setRequestProperty("Cookie", cookies)
                    }
                }
                val safeId = msgId.replace("\\", "").replace("\"", "")
                conn.outputStream.use { it.write("{\"id\":\"$safeId\"}".toByteArray()) }
                conn.responseCode
            } catch (_: Throwable) {
                // Clip stays on server; next manual play will clear it.
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                    // ignore
                }
            }
            Handler(Looper.getMainLooper()).post { stopAllAndFinish() }
        }
    }

    private fun stopPlaybackOnly() {
        try {
            loudnessEnhancer?.release()
        } catch (_: Throwable) {
            // ignore
        }
        loudnessEnhancer = null
        try {
            mediaPlayer?.stop()
        } catch (_: Throwable) {
            // ignore
        }
        try {
            mediaPlayer?.release()
        } catch (_: Throwable) {
            // ignore
        }
        mediaPlayer = null
        vibrator?.cancel()
    }

    private fun restoreAudioState() {
        val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
            try {
                am.abandonAudioFocusRequest(audioFocusRequest!!)
            } catch (_: Throwable) {
                // ignore
            }
            audioFocusRequest = null
        }
        try {
            savedRingVolume?.let { am.setStreamVolume(AudioManager.STREAM_RING, it, 0) }
            savedMusicVolume?.let { am.setStreamVolume(AudioManager.STREAM_MUSIC, it, 0) }
            savedAlarmVolume?.let { am.setStreamVolume(AudioManager.STREAM_ALARM, it, 0) }
            savedMode?.let { am.mode = it }
        } catch (_: Throwable) {
            // ignore
        }
        savedRingVolume = null
        savedMusicVolume = null
        savedAlarmVolume = null
        savedMode = null
    }

    private fun stopAllAndFinish() {
        stopPlaybackOnly()
        restoreAudioState()
        releasePartialWakeLock()
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(VoiceBeamMessagingService.NOTIFICATION_ID)
        sendBroadcast(Intent(IncomingVoiceActivity.ACTION_CLOSE_INCOMING_UI).setPackage(packageName))
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        playbackGen.incrementAndGet()
        stopPlaybackOnly()
        restoreAudioState()
        releasePartialWakeLock()
        executor.shutdownNow()
        super.onDestroy()
    }
}
