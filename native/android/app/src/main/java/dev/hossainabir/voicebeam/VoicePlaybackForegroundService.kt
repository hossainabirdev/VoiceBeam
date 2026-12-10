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
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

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

        private const val FG_NOTIFICATION_ID = 41002
        private const val WORKER_ORIGIN = "https://voicebeam.hossainabirdev.workers.dev"
    }

    private val executor = Executors.newSingleThreadExecutor()
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var savedRingVolume: Int? = null
    private var savedMusicVolume: Int? = null
    private var savedMode: Int? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_STOP_ALL
        if (action == ACTION_STOP_ALL) {
            stopAllAndFinish()
            return START_NOT_STICKY
        }

        VoiceBeamMessagingService.ensureChannel(this)
        val senderName = intent?.getStringExtra(EXTRA_SENDER_NAME) ?: "VoiceBeam"
        promoteToForeground(senderName, action == ACTION_PLAY_VOICE_CLIP)

        if (action == ACTION_START_RING) {
            startLoudLoopingRing()
        } else if (action == ACTION_PLAY_VOICE_CLIP) {
            val audioUrl = intent?.getStringExtra(EXTRA_AUDIO_URL) ?: ""
            playIncomingVoiceClipLoudly(audioUrl)
        }

        return START_NOT_STICKY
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
            .setContentTitle(if (isVoiceClip) "Playing voice from $senderName" else "Ringing from $senderName")
            .setContentText("VoiceBeam loud audio path active")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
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

    private fun boostSpeakerAndAcquireFocus(useRingStream: Boolean) {
        val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (savedMode == null) savedMode = am.mode
        am.mode = AudioManager.MODE_NORMAL
        @Suppress("DEPRECATION")
        am.isSpeakerphoneOn = true

        val streamType = if (useRingStream) AudioManager.STREAM_RING else AudioManager.STREAM_MUSIC
        val maxVol = am.getStreamMaxVolume(streamType)
        if (useRingStream) {
            if (savedRingVolume == null) savedRingVolume = am.getStreamVolume(AudioManager.STREAM_RING)
        } else {
            if (savedMusicVolume == null) savedMusicVolume = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        }
        try {
            am.setStreamVolume(streamType, maxVol, 0)
        } catch {
            // DND restriction if user denied ACCESS_NOTIFICATION_POLICY
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val attrs = AudioAttributes.Builder()
                .setUsage(
                    if (useRingStream) AudioAttributes.USAGE_NOTIFICATION_RINGTONE
                    else AudioAttributes.USAGE_MEDIA
                )
                .setContentType(
                    if (useRingStream) AudioAttributes.CONTENT_TYPE_SONIFICATION
                    else AudioAttributes.CONTENT_TYPE_SPEECH
                )
                .build()
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attrs)
                .setWillPauseWhenDucked(false)
                .build()
            audioFocusRequest = req
            am.requestAudioFocus(req)
        }
    }

    private fun startLoudLoopingRing() {
        stopPlaybackOnly()
        boostSpeakerAndAcquireFocus(useRingStream = true)
        startStrongVibration()

        try {
            val ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            mediaPlayer = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                setDataSource(this@VoicePlaybackForegroundService, ringUri)
                isLooping = true
                setVolume(1.0f, 1.0f)
                prepare()
                start()
            }
        } catch {
            // Fallback to default notification sound if ringtone URI fails
        }
    }

    private fun playIncomingVoiceClipLoudly(rawUrl: String) {
        stopPlaybackOnly()
        boostSpeakerAndAcquireFocus(useRingStream = false)
        startShortAlertVibration()

        if (rawUrl.isBlank()) {
            stopAllAndFinish()
            return
        }

        val resolvedUrl = if (rawUrl.startsWith("http")) rawUrl else "$WORKER_ORIGIN$rawUrl"
        executor.execute {
            try {
                val tmpFile = File(cacheDir, "incoming_clip_${System.currentTimeMillis()}.wav")
                val conn = (URL(resolvedUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8000
                    readTimeout = 10000
                    val cookies = CookieManager.getInstance().getCookie(resolvedUrl)
                    if (!cookies.isNullOrBlank()) {
                        setRequestProperty("Cookie", cookies)
                    }
                }
                conn.inputStream.use { input ->
                    FileOutputStream(tmpFile).use { output ->
                        input.copyTo(output)
                    }
                }

                mediaPlayer = MediaPlayer().apply {
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    setDataSource(tmpFile.absolutePath)
                    setVolume(1.0f, 1.0f)
                    setOnCompletionListener {
                        tmpFile.delete()
                        stopAllAndFinish()
                    }
                    setOnErrorListener { _, _, _ ->
                        tmpFile.delete()
                        stopAllAndFinish()
                        true
                    }
                    prepare()
                    start()
                }
            } catch {
                stopAllAndFinish()
            }
        }
    }

    private fun startStrongVibration() {
        val v = getVibratorCompat() ?: return
        vibrator = v
        val pattern = longArrayOf(0, 500, 200, 500, 200, 600)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            v.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } else {
            @Suppress("DEPRECATION")
            v.vibrate(pattern, 0)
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

    private fun stopPlaybackOnly() {
        try {
            mediaPlayer?.stop()
        } catch {
            // ignore
        }
        try {
            mediaPlayer?.release()
        } catch {
            // ignore
        }
        mediaPlayer = null
        vibrator?.cancel()
    }

    private fun restoreAudioState() {
        val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
            am.abandonAudioFocusRequest(audioFocusRequest!!)
            audioFocusRequest = null
        }
        try {
            savedRingVolume?.let { am.setStreamVolume(AudioManager.STREAM_RING, it, 0) }
            savedMusicVolume?.let { am.setStreamVolume(AudioManager.STREAM_MUSIC, it, 0) }
            savedMode?.let { am.mode = it }
        } catch {
            // ignore
        }
        savedRingVolume = null
        savedMusicVolume = null
        savedMode = null
    }

    private fun stopAllAndFinish() {
        stopPlaybackOnly()
        restoreAudioState()
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(VoiceBeamMessagingService.NOTIFICATION_ID)
        sendBroadcast(Intent(IncomingVoiceActivity.ACTION_CLOSE_INCOMING_UI).setPackage(packageName))
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        stopPlaybackOnly()
        restoreAudioState()
        executor.shutdownNow()
        super.onDestroy()
    }
}
