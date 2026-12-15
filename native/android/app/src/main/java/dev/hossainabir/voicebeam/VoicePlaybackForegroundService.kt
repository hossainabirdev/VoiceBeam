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
        private const val KEY_PENDING_ACKS = "pending_native_acks"
        private val ackExecutor = Executors.newSingleThreadExecutor()

        /** Persisted ack queue: a Delivered/Heard ack that could not
         *  reach the server (offline, OEM kill) is stored and retried
         *  on next service/plugin start — sender state is never faked
         *  and never stuck. Entries are "msgId|phase". */
        fun flushPendingAcks(context: Context) {
            ackExecutor.execute {
                val prefs = context.getSharedPreferences(
                    VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE
                )
                val pending = prefs.getStringSet(KEY_PENDING_ACKS, emptySet())
                    ?.toList() ?: return@execute
                for (entry in pending) {
                    val parts = entry.split("|", limit = 2)
                    if (parts.size != 2) continue
                    if (postAckRaw(context, parts[0], parts[1])) {
                        val now = prefs.getStringSet(KEY_PENDING_ACKS, emptySet())
                            ?.toMutableSet() ?: mutableSetOf()
                        now.remove(entry)
                        prefs.edit().putStringSet(KEY_PENDING_ACKS, now).apply()
                    }
                }
            }
        }

        private fun persistPendingAck(context: Context, msgId: String, phase: String) {
            try {
                val prefs = context.getSharedPreferences(
                    VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE
                )
                val now = prefs.getStringSet(KEY_PENDING_ACKS, emptySet())
                    ?.toMutableSet() ?: mutableSetOf()
                now.add("$msgId|$phase")
                while (now.size > 50) now.remove(now.first())
                prefs.edit().putStringSet(KEY_PENDING_ACKS, now).apply()
            } catch (_: Throwable) { /* web ack queue also retries on open */ }
        }

        private fun postAckRaw(context: Context, msgId: String, phase: String): Boolean {
            val safeId = msgId.replace("\\", "").replace("\"", "")
            var delayMs = 800L
            for (attempt in 1..4) {
                var conn: HttpURLConnection? = null
                try {
                    val url = "$WORKER_ORIGIN/api/voice/ack"
                    conn = (URL(url).openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 6000
                        readTimeout = 6000
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json")
                        setRequestProperty("X-Requested-With", "VoiceBeam")
                        val cookies = try {
                            CookieManager.getInstance().getCookie(url)
                        } catch (_: Throwable) { null }
                        if (!cookies.isNullOrBlank()) {
                            setRequestProperty("Cookie", cookies)
                        }
                    }
                    conn.outputStream.use {
                        it.write("{\"id\":\"$safeId\",\"phase\":\"$phase\"}".toByteArray())
                    }
                    val code = conn.responseCode
                    if (code in 200..299) return true
                    if (code in 400..499) return true
                } catch (_: Throwable) {
                    // retry below
                } finally {
                    try { conn?.disconnect() } catch (_: Throwable) { }
                }
                if (attempt < 4) {
                    try { Thread.sleep(delayMs) } catch (_: InterruptedException) { return false }
                    delayMs *= 2
                }
            }
            return false
        }
    }

    private data class PendingPlayback(
        val isVoiceClip: Boolean,
        val senderId: String,
        val senderName: String,
        val audioUrl: String,
        val toneId: String,
        val msgId: String,
        val targetType: String
    )

    private val executor = Executors.newSingleThreadExecutor()
    private val playbackGen = AtomicLong(0L)
    private val queueLock = Any()
    private val playbackQueue = ArrayDeque<PendingPlayback>()
    private var isPlayingNow = false
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var savedRingVolume: Int? = null
    private var savedMusicVolume: Int? = null
    private var savedAlarmVolume: Int? = null
    private var savedMode: Int? = null
    private var currentMsgId: String = ""
    private var currentTargetType: String = "direct"

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_STOP_ALL
        if (action == ACTION_STOP_ALL) {
            synchronized(queueLock) {
                playbackQueue.clear()
                isPlayingNow = false
            }
            playbackGen.incrementAndGet()
            stopAllAndFinish()
            return START_NOT_STICKY
        }

        VoiceBeamMessagingService.ensureChannel(this)
        flushPendingAcks(applicationContext)
        val senderName = intent?.getStringExtra(EXTRA_SENDER_NAME) ?: "VoiceBeam"
        val isVoiceClip = action == ACTION_PLAY_VOICE_CLIP
        val item = PendingPlayback(
            isVoiceClip = isVoiceClip,
            senderId = intent?.getStringExtra(EXTRA_SENDER_ID) ?: "",
            senderName = senderName,
            audioUrl = intent?.getStringExtra(EXTRA_AUDIO_URL) ?: "",
            toneId = intent?.getStringExtra(EXTRA_TONE_ID) ?: "chime",
            msgId = intent?.getStringExtra(EXTRA_MSG_ID) ?: "",
            targetType = intent?.getStringExtra(EXTRA_TARGET_TYPE) ?: "direct"
        )

        var shouldStartImmediately = false
        synchronized(queueLock) {
            if (item.msgId.isNotBlank() &&
                (currentMsgId == item.msgId || playbackQueue.any { it.msgId == item.msgId })
            ) {
                return START_NOT_STICKY
            }
            if (!isPlayingNow) {
                isPlayingNow = true
                shouldStartImmediately = true
            } else {
                playbackQueue.addLast(item)
                // Pre-translate queued clips at push arrival (v30):
                // server work overlaps the clip playing now.
                if (isVoiceClip && item.targetType == "direct" &&
                    item.toneId.lowercase() != "emergency" && item.audioUrl.isNotBlank()
                ) {
                    val target = VoiceTranslateEngine.targetFor(applicationContext, item.senderId)
                    if (target != null) {
                        VoiceTranslateEngine.prefetchTranslation(
                            applicationContext, item.audioUrl, target)
                    }
                }
            }
        }

        if (shouldStartImmediately) {
            promoteToForeground(item.senderName, item.isVoiceClip)
            acquirePartialWakeLock()
            startPlaybackItem(item)
        }

        return START_NOT_STICKY
    }

    private fun startPlaybackItem(item: PendingPlayback) {
        if (item.isVoiceClip) {
            currentMsgId = item.msgId
            currentTargetType = item.targetType
            // AI voice translate (globe, per-friend, default OFF):
            // direct voice clips only — emergency/channel never
            // translate. Closed-app: target comes from the native
            // SharedPreferences mirror (process may have been killed);
            // opening the UI clears it (auto-off). Failure plays the
            // original AND shows the reason — never silent.
            val translateTarget =
                if (item.targetType == "direct" && item.toneId.lowercase() != "emergency") {
                    VoiceTranslateEngine.targetFor(applicationContext, item.senderId)
                } else null
            if (translateTarget != null && item.audioUrl.isNotBlank()) {
                val myGen = playbackGen.incrementAndGet()
                stopPlaybackOnly()
                boostSpeakerAndAcquireFocus(useRingStream = false, forceAlarmStream = true)
                startShortAlertVibration()
                VoiceTranslateEngine.translateAndSpeak(
                    applicationContext, item.audioUrl, translateTarget
                ) { result ->
                    if (playbackGen.get() != myGen) return@translateAndSpeak
                    if (result.spoken) {
                        val deliveredMsgId = currentMsgId
                        if (currentTargetType == "direct" && deliveredMsgId.isNotBlank()) {
                            executor.execute { postAck(deliveredMsgId, "delivered") }
                        }
                        reportHeardAndFinish()
                    } else {
                        showTranslateFailureNotice(
                            item.senderName, result.reason, translateTarget
                        )
                        playIncomingVoiceClipLoudly(item.audioUrl, item.toneId)
                    }
                }
            } else {
                playIncomingVoiceClipLoudly(item.audioUrl, item.toneId)
            }
        } else {
            currentMsgId = ""
            currentTargetType = item.targetType
            playSelectedToneOnce(item.toneId)
        }
    }

    private fun finishItemOrAdvanceQueue() {
        val next: PendingPlayback?
        synchronized(queueLock) {
            next = if (playbackQueue.isEmpty()) {
                isPlayingNow = false
                null
            } else {
                playbackQueue.removeFirst()
            }
        }
        if (next != null) {
            promoteToForeground(next.senderName, next.isVoiceClip)
            acquirePartialWakeLock()
            startPlaybackItem(next)
        } else {
            stopAllAndFinish()
        }
    }

    private fun acquirePartialWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "voicebeam:PlaybackWakeLock").apply {
                setReferenceCounted(false)
                acquire(180_000L) // sequential queue: translate+play of one clip, then next in order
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
            .setSmallIcon(R.drawable.ic_stat_voicebeam)
            .setColor(0xFFF97316.toInt())
            .setContentTitle(if (isVoiceClip) "Voice from $senderName" else "Ring from $senderName")
            .setContentText("Playing through your speaker")
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(
                PendingIntent.getActivity(
                    this, 202,
                    Intent(this, MainActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            )
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setOngoing(true)
            .setSilent(true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Dismiss", stopPi)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Playback service is mediaPlayback ONLY. Adding the
            // microphone type here (started from background via FCM)
            // triggered Android's while-in-use mic permission loop:
            // "VoiceBeam should be granted Microphone access" popup
            // even with permission granted. Capture happens in the
            // foreground WebView and needs no mic FGS.
            startForeground(
                FG_NOTIFICATION_ID, notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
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

    /**
     * Closed-app volume = phone volume x user setting. The stream is NOT
     * forced to max anymore: lowering phone volume lowers VoiceBeam, and
     * the Received Voice Volume slider (default 85% = phone volume level)
     * scales it. Emergency uses at least 90%. Previous stream volume is
     * saved and restored after playback.
     */
    private fun boostSpeakerAndAcquireFocus(
        useRingStream: Boolean,
        forceAlarmStream: Boolean = false,
        isEmergency: Boolean = false
    ): Boolean {
        val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (savedMode == null) savedMode = am.mode
        am.mode = AudioManager.MODE_NORMAL
        @Suppress("DEPRECATION")
        am.isSpeakerphoneOn = true

        // Voice clips use the alarm stream so silent/DND does not swallow
        // them, but its VOLUME now follows phone media volume x setting.
        val useAlarm = forceAlarmStream || shouldUseAlarmStream(am)
        val stream = when {
            useAlarm -> AudioManager.STREAM_ALARM
            useRingStream -> AudioManager.STREAM_RING
            else -> AudioManager.STREAM_MUSIC
        }
        val userPercent = VoiceBeamMessagingService.receivedVolumePercent(this)
        val effectivePercent = if (isEmergency) maxOf(userPercent, 90) else userPercent
        // Phone volume reference: current media volume fraction.
        val musicMax = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        val phoneFraction = am.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / musicMax
        // 85% setting = exactly phone volume; 100% = slightly above (capped).
        val factor = effectivePercent / 85f
        val streamMax = am.getStreamMaxVolume(stream).coerceAtLeast(1)
        // Closed-app voice must never be silent because media volume
        // was left at/near zero (HyperOS keeps per-stream volumes):
        // floor at 55% of the stream, emergency at 90%.
        val floorFraction = if (isEmergency) 0.90f else 0.55f
        val target = Math.round(streamMax * maxOf(phoneFraction * factor, floorFraction * (effectivePercent / 100f).coerceAtLeast(0.6f)))
            .coerceIn(1, streamMax)

        when (stream) {
            AudioManager.STREAM_ALARM ->
                if (savedAlarmVolume == null) savedAlarmVolume = am.getStreamVolume(stream)
            AudioManager.STREAM_RING ->
                if (savedRingVolume == null) savedRingVolume = am.getStreamVolume(stream)
            else ->
                if (savedMusicVolume == null) savedMusicVolume = am.getStreamVolume(stream)
        }
        try {
            am.setStreamVolume(stream, target, 0)
        } catch (_: Throwable) {
            // DND policy restricted; playback attributes still attempt bypass
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val attrs = buildPlaybackAttributes(useRingStream, useAlarm)
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                .setAudioAttributes(attrs)
                .setWillPauseWhenDucked(false)
                .build()
            audioFocusRequest = req
            am.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            am.requestAudioFocus(null, stream, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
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
     * no call UI.
     */
    private fun playSelectedToneOnce(toneId: String) {
        val myGen = playbackGen.incrementAndGet()
        stopPlaybackOnly()
        val useAlarm = boostSpeakerAndAcquireFocus(useRingStream = true, isEmergency = toneId.lowercase() == "emergency")
        startShortAlertVibration()

        try {
            val attrs = buildPlaybackAttributes(useRingStream = true, useAlarmStream = useAlarm)
            val afd = resources.openRawResourceFd(toneResId(toneId))
            mediaPlayer = MediaPlayer().apply {
                setAudioAttributes(attrs)
                setWakeMode(applicationContext, PowerManager.PARTIAL_WAKE_LOCK)
                setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                isLooping = false
                setVolume(1.0f, 1.0f)
                setOnCompletionListener {
                    try { afd.close() } catch (_: Throwable) { }
                    if (playbackGen.get() == myGen) {
                        finishItemOrAdvanceQueue()
                    }
                }
                setOnErrorListener { _, _, _ ->
                    try { afd.close() } catch (_: Throwable) { }
                    if (playbackGen.get() == myGen) {
                        finishItemOrAdvanceQueue()
                    }
                    true
                }
                prepare()
                if (playbackGen.get() == myGen) {
                    start()
                } else {
                    try { afd.close() } catch (_: Throwable) { }
                    release()
                }
            }
        } catch (_: Throwable) {
            if (playbackGen.get() == myGen) {
                finishItemOrAdvanceQueue()
            }
        }
    }

// ── IMA-ADPCM → PCM WAV (closed-app clip playback) ───────────────
    private fun decodeAdpcmWavInPlace(file: File) {
        try {
            val b = file.readBytes()
            if (b.size <= 60 || b[0] != 0x52.toByte() || b[1] != 0x49.toByte() ||
                b[20] != 0x11.toByte() || b[21] != 0.toByte()
            ) return
            fun u16(o: Int) = (b[o].toInt() and 0xff) or ((b[o + 1].toInt() and 0xff) shl 8)
            fun u32(o: Int) = (b[o].toInt() and 0xff) or ((b[o + 1].toInt() and 0xff) shl 8) or
                ((b[o + 2].toInt() and 0xff) shl 16) or ((b[o + 3].toInt() and 0xff) shl 24)
            val sampleRate = u32(24).takeIf { it > 0 } ?: 16000
            val blockAlign = u16(32).takeIf { it > 0 } ?: 256
            val samplesPerBlock = u16(38).takeIf { it > 0 } ?: 505
            var dataOffset = -1
            var dataLength = 0
            var i = 12
            while (i + 8 <= b.size) {
                val id = String(b, i, 4, Charsets.US_ASCII)
                val size = u32(i + 4)
                if (id == "data") {
                    dataOffset = i + 8
                    dataLength = minOf(size, b.size - dataOffset)
                    break
                }
                i += 8 + size + (size % 2)
            }
            if (dataOffset < 0) return
            val blocks = dataLength / blockAlign
            val totalSamples = blocks * samplesPerBlock
            val out = ByteArray(44 + totalSamples * 2)
            fun wstr(o: Int, t: String) { t.forEachIndexed { j, c -> out[o + j] = c.code.toByte() } }
            fun put32(o: Int, v: Int) { for (j in 0..3) out[o + j] = (v shr (8 * j)).toByte() }
            fun put16(o: Int, v: Int) { out[o] = v.toByte(); out[o + 1] = (v shr 8).toByte() }
            wstr(0, "RIFF"); put32(4, 36 + totalSamples * 2); wstr(8, "WAVE")
            wstr(12, "fmt "); put32(16, 16); put16(20, 1); put16(22, 1)
            put32(24, sampleRate); put32(28, sampleRate * 2); put16(32, 2); put16(34, 16)
            wstr(36, "data"); put32(40, totalSamples * 2)
            val stepTable = intArrayOf(7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767)
            val indexTable = intArrayOf(-1,-1,-1,-1,2,4,6,8,-1,-1,-1,-1,2,4,6,8)
            var outPos = 44
            for (blk in 0 until blocks) {
                val base = dataOffset + blk * blockAlign
                var pred = ((b[base].toInt() and 0xff) or (b[base + 1].toInt() shl 8))
                var index = minOf(88, b[base + 2].toInt() and 0xff)
                put16(outPos, pred); outPos += 2
                for (j in 4 until blockAlign) {
                    val byte = b[base + j].toInt() and 0xff
                    for (nibble in intArrayOf(byte and 0x0f, byte shr 4)) {
                        val step = stepTable[index]
                        var diff = step shr 3
                        if (nibble and 4 != 0) diff += step
                        if (nibble and 2 != 0) diff += step shr 1
                        if (nibble and 1 != 0) diff += step shr 2
                        pred += if (nibble and 8 != 0) -diff else diff
                        pred = pred.coerceIn(-32768, 32767)
                        index = (index + indexTable[nibble]).coerceIn(0, 88)
                        if (outPos + 2 <= out.size) { put16(outPos, pred); outPos += 2 }
                    }
                }
            }
            file.writeBytes(out.copyOf(outPos))
        } catch (_: Throwable) {
            // Leave file as-is; MediaPlayer error path falls back to tone.
        }
    }

    private fun detectClipExtension(url: String, contentType: String?, file: File): String {
        val ct = (contentType ?: "").lowercase()
        if (ct.contains("webm")) return "webm"
        if (ct.contains("ogg")) return "ogg"
        if (ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac")) return "m4a"
        if (ct.contains("wav")) return "wav"
        try {
            val head = ByteArray(12)
            file.inputStream().use { ins ->
                val n = ins.read(head)
                if (n >= 4 && head[0] == 0x1a.toByte() && head[1] == 0x45.toByte() && head[2] == 0xdf.toByte() && head[3] == 0xa3.toByte()) {
                    return "webm"
                }
                if (n >= 4 && head[0] == 0x4f.toByte() && head[1] == 0x67.toByte() && head[2] == 0x67.toByte() && head[3] == 0x53.toByte()) {
                    return "ogg"
                }
                if (n >= 8 && head[4] == 0x66.toByte() && head[5] == 0x74.toByte() && head[6] == 0x79.toByte() && head[7] == 0x70.toByte()) {
                    return "m4a"
                }
            }
        } catch (_: Throwable) {
            // fallback to URL inspection
        }
        return when {
            url.contains(".webm") -> "webm"
            url.contains(".ogg") -> "ogg"
            url.contains(".m4a") -> "m4a"
            else -> "wav"
        }
    }


    /** Closed-app translate failure is visible, never silent. */
    private fun showTranslateFailureNotice(
        senderName: String,
        reason: String?,
        targetLang: String
    ) {
        val detail = when (reason) {
            "same-language" -> "already in $targetLang"
            "language-uncertain" -> "spoken language not caught surely"
            "server-unavailable" -> "translation server unavailable — original voice played"
            "rate-limited" -> "translation limit reached for now — original voice played"
            "unauthorized" -> "translation not authorized for this clip"
            "tts-voice-missing" -> "no text-to-speech voice for $targetLang"
            "no-speech" -> "speech was not clear enough to translate"
            "timeout" -> "translation took too long"
            else -> "translation could not be completed"
        }
        try {
            val stopIntent = Intent(
                this, VoicePlaybackForegroundService::class.java
            ).apply { action = ACTION_STOP_ALL }
            val stopPi = PendingIntent.getService(
                this, 201, stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = NotificationCompat.Builder(
                this, VoiceBeamMessagingService.CHANNEL_ID
            )
                .setSmallIcon(R.drawable.ic_stat_voicebeam)
                .setColor(0xFFF97316.toInt())
                .setContentTitle("Voice from $senderName")
                .setContentText("Original voice — $detail")
                .setStyle(
                    NotificationCompat.BigTextStyle()
                        .bigText("Original voice — $detail")
                )
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(
                    PendingIntent.getActivity(
                        this, 202,
                        Intent(this, MainActivity::class.java).apply {
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                                Intent.FLAG_ACTIVITY_SINGLE_TOP
                        },
                        PendingIntent.FLAG_UPDATE_CURRENT or
                            PendingIntent.FLAG_IMMUTABLE
                    )
                )
                .addAction(0, "Stop", stopPi)
                .setSilent(true)
                .setOngoing(true)
                .build()
            val nm = getSystemService(
                Context.NOTIFICATION_SERVICE
            ) as NotificationManager
            nm.notify(FG_NOTIFICATION_ID, notification)
        } catch (_: Throwable) {
            // Playback of the original voice still proceeds.
        }
    }

    /**
     * Loudness normalization for closed-app WAV playback. Mirrors
     * loudnessGainForClip in audioEngine.ts: voiced RMS lifted to
     * 0.16 (~-16dBFS), boost capped at 10x, loud clips unchanged,
     * soft-limiter ceiling so peaks never hard-clip. Root cause:
     * Hold Speak clips recorded quiet (AGC off, raw MediaRecorder)
     * played at fixed native volume with no makeup gain.
     */
    private fun normalizeWavLoudnessInPlace(file: File) {
        try {
            val b = file.readBytes()
            if (b.size <= 44 || b[0] != 0x52.toByte() || b[1] != 0x49.toByte()) return
            fun u16(o: Int) = (b[o].toInt() and 0xff) or
                ((b[o + 1].toInt() and 0xff) shl 8)
            fun u32(o: Int) = (b[o].toInt() and 0xff) or
                ((b[o + 1].toInt() and 0xff) shl 8) or
                ((b[o + 2].toInt() and 0xff) shl 16) or
                ((b[o + 3].toInt() and 0xff) shl 24)
            var audioFormat = 1
            var channels = 1
            var bitsPerSample = 16
            var dataOffset = -1
            var dataLength = 0
            var i = 12
            while (i + 8 <= b.size) {
                val id = String(b, i, 4, Charsets.US_ASCII)
                val size = u32(i + 4)
                when (id) {
                    "fmt " -> {
                        audioFormat = u16(i + 8)
                        channels = u16(i + 10).coerceAtLeast(1)
                        bitsPerSample = u16(i + 22)
                    }
                    "data" -> {
                        dataOffset = i + 8
                        dataLength = minOf(size, b.size - dataOffset)
                    }
                }
                if (dataOffset >= 0 && id == "data") break
                i += 8 + size + (size % 2)
            }
            if (audioFormat != 1 || bitsPerSample != 16 ||
                dataOffset < 0 || dataLength < 2
            ) {
                return
            }
            val frames = dataLength / (2 * channels)
            if (frames <= 0) return
            fun sample(frame: Int, ch: Int): Double {
                val o = dataOffset + (frame * channels + ch) * 2
                val v = (b[o].toInt() and 0xff) or (b[o + 1].toInt() shl 8)
                return v / 32768.0
            }
            val frameLen = 240
            var voicedSq = 0.0
            var voicedCount = 0
            var peak = 0.0
            var f = 0
            while (f + frameLen <= frames) {
                var sq = 0.0
                for (n in f until f + frameLen) {
                    for (ch in 0 until channels) {
                        val v = sample(n, ch)
                        sq += v * v
                        val a = kotlin.math.abs(v)
                        if (a > peak) peak = a
                    }
                }
                val count = frameLen * channels
                if (kotlin.math.sqrt(sq / count) > 0.0035) {
                    voicedSq += sq
                    voicedCount += count
                }
                f += frameLen
            }
            if (voicedCount == 0) return
            val voicedRms = kotlin.math.sqrt(voicedSq / voicedCount)
            if (voicedRms <= 0.0015 || voicedRms >= 0.16 * 0.9) return
            var gain = minOf(10.0, 0.16 / voicedRms)
            if (peak * gain > 1.4) gain = maxOf(1.0, 1.4 / peak)
            if (gain <= 1.01) return
            for (frame in 0 until frames) {
                for (ch in 0 until channels) {
                    val o = dataOffset + (frame * channels + ch) * 2
                    val x = sample(frame, ch) * gain
                    val ax = kotlin.math.abs(x)
                    val limited = if (ax <= 0.75) {
                        x
                    } else {
                        kotlin.math.sign(x) *
                            (0.75 + 0.24 * kotlin.math.tanh((ax - 0.75) / 0.25))
                    }
                    val v = (limited * 32767).toInt().coerceIn(-32768, 32767)
                    b[o] = (v and 0xff).toByte()
                    b[o + 1] = ((v shr 8) and 0xff).toByte()
                }
            }
            file.writeBytes(b)
        } catch (_: Throwable) {
            // Leave file as-is; original clip still plays.
        }
    }

    private fun playIncomingVoiceClipLoudly(rawUrl: String, toneId: String = "chime") {
        val myGen = playbackGen.incrementAndGet()
        stopPlaybackOnly()
        val useAlarm = boostSpeakerAndAcquireFocus(useRingStream = false, forceAlarmStream = true)
        startShortAlertVibration()

        if (rawUrl.isBlank()) {
            Handler(Looper.getMainLooper()).post { finishItemOrAdvanceQueue() }
            return
        }

        val baseUrl = if (rawUrl.startsWith("http")) rawUrl else "$WORKER_ORIGIN$rawUrl"
        val resolvedUrl = baseUrl + (if (baseUrl.contains("?")) "&" else "?") + "fmt=adpcm"
        executor.execute {
            try {
                val staleBefore = System.currentTimeMillis() - 3_600_000L
                cacheDir.listFiles()?.forEach { f ->
                    if (f.name.startsWith("incoming_clip_") && f.lastModified() < staleBefore) {
                        f.delete()
                    }
                }
            } catch (_: Throwable) {
                // ignore cache cleanup error
            }
            val rawTmpFile = File(cacheDir, "incoming_clip_${System.currentTimeMillis()}.tmp")
            var playFile = rawTmpFile
            try {
                var downloaded = false
                var contentType: String? = null
                var lastErr: Throwable? = null
                for (attempt in 0..2) {
                    if (playbackGen.get() != myGen) {
                        rawTmpFile.delete()
                        return@execute
                    }
                    if (attempt > 0) {
                        try {
                            Thread.sleep(if (attempt == 1) 400L else 1000L)
                        } catch (_: InterruptedException) {
                            break
                        }
                    }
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
                        if (status in 200..299) {
                            contentType = conn.contentType
                            conn.inputStream.use { input ->
                                FileOutputStream(rawTmpFile).use { output ->
                                    input.copyTo(output, 32768)
                                }
                            }
                            downloaded = true
                            break
                        }
                        lastErr = IllegalStateException("Clip download HTTP $status")
                        if (status in 400..499 && status != 429) {
                            break
                        }
                    } catch (err: Throwable) {
                        lastErr = err
                    } finally {
                        try {
                            conn?.disconnect()
                        } catch (_: Throwable) {
                            // ignore
                        }
                    }
                }
                if (!downloaded) {
                    throw (lastErr ?: IllegalStateException("Clip download failed"))
                }
                // Clip bytes reached this device: truthful Delivered ack
                // (sender UI must not show Delivered before this point).
                if (currentTargetType == "direct" && currentMsgId.isNotBlank()) {
                    postAck(currentMsgId, "delivered")
                }

                val ext = detectClipExtension(baseUrl, contentType, rawTmpFile)
                val typedFile = File(cacheDir, "incoming_clip_${System.currentTimeMillis()}.$ext")
                if (rawTmpFile.renameTo(typedFile)) {
                    playFile = typedFile
                }

                if (ext == "wav") {
                    // ADPCM WAV clips decode to PCM WAV for MediaPlayer; PCM/Opus pass through.
                    decodeAdpcmWavInPlace(playFile)
                    // Loudness normalization (Hold Speak fix): quiet
                    // clips are boosted to target with a soft limiter
                    // before fixed-volume native playback.
                    normalizeWavLoudnessInPlace(playFile)
                }

                if (playbackGen.get() != myGen) {
                    playFile.delete()
                    return@execute
                }

                val attrs = buildPlaybackAttributes(useRingStream = false, useAlarmStream = useAlarm)
                mediaPlayer = MediaPlayer().apply {
                    setAudioAttributes(attrs)
                    setWakeMode(applicationContext, PowerManager.PARTIAL_WAKE_LOCK)
                    setDataSource(playFile.absolutePath)
                    setVolume(1.0f, 1.0f)
                    setOnCompletionListener {
                        playFile.delete()
                        if (playbackGen.get() == myGen) {
                            // Receiver listened (closed-app auto-play counts):
                            // direct clips disappear for both sides.
                            reportHeardAndFinish()
                        }
                    }
                    setOnErrorListener { _, _, _ ->
                        playFile.delete()
                        if (playbackGen.get() == myGen) {
                            Handler(Looper.getMainLooper()).post { finishItemOrAdvanceQueue() }
                        }
                        true
                    }
                    prepare()
                    if (playbackGen.get() == myGen) {
                        start()
                    } else {
                        playFile.delete()
                        release()
                    }
                }
            } catch (_: Throwable) {
                // Clip download/playback failed after retries. Fall back to the
                // selected tone, played once loudly, so the user still hears
                // that a voice arrived even when the app is closed.
                rawTmpFile.delete()
                playFile.delete()
                if (playbackGen.get() == myGen) {
                    playSelectedToneOnce(toneId)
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

    /**
     * Disappearing voice: after a direct clip finishes auto-playing, tell
     * the server the receiver heard it so it is deleted for both sides.
     * Channel clips and failed playback (tone fallback) never report.
     */
    private fun reportHeardAndFinish() {
        val msgId = currentMsgId
        currentMsgId = ""
        if (currentTargetType != "direct" || msgId.isBlank()) {
            Handler(Looper.getMainLooper()).post { finishItemOrAdvanceQueue() }
            return
        }
        executor.execute {
            // Heard only after MediaPlayer completion (never on tone
            // fallback / error). Retried so sender state cannot stick.
            postAck(msgId, "first")
            Handler(Looper.getMainLooper()).post { finishItemOrAdvanceQueue() }
        }
    }

    /** Ack with persistence: failure is queued, never faked/dropped. */
    private fun postAck(msgId: String, phase: String): Boolean {
        val ok = postAckRaw(applicationContext, msgId, phase)
        if (!ok) persistPendingAck(applicationContext, msgId, phase)
        return ok
    }

    private fun stopPlaybackOnly() {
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
        } else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            try {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(null)
            } catch (_: Throwable) {
                // ignore
            }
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
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        synchronized(queueLock) {
            playbackQueue.clear()
            isPlayingNow = false
        }
        playbackGen.incrementAndGet()
        stopPlaybackOnly()
        restoreAudioState()
        releasePartialWakeLock()
        executor.shutdownNow()
        super.onDestroy()
    }
}
