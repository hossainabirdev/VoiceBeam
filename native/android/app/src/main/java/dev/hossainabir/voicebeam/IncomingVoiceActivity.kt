package dev.hossainabir.voicebeam

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class IncomingVoiceActivity : AppCompatActivity() {

    companion object {
        const val ACTION_CLOSE_INCOMING_UI = "dev.hossainabir.voicebeam.CLOSE_INCOMING_UI"
    }

    private val closeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            finish()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            val km = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
            km.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }

        ContextCompat.registerReceiver(
            this,
            closeReceiver,
            IntentFilter(ACTION_CLOSE_INCOMING_UI),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        val senderId = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_SENDER_ID) ?: "FRIEND"
        val senderName = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_SENDER_NAME) ?: "@$senderId"
        val targetType = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_TARGET_TYPE) ?: "direct"
        val channelCode = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_CHANNEL_CODE) ?: ""
        val audioUrl = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_AUDIO_URL) ?: ""
        val msgId = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_MSG_ID) ?: ""
        val toneId = intent.getStringExtra(VoicePlaybackForegroundService.EXTRA_TONE_ID) ?: "chime"
        val isVoiceClip = intent.getBooleanExtra(VoicePlaybackForegroundService.EXTRA_IS_VOICE_CLIP, false)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#09090B"))
            setPadding(64, 96, 64, 96)
        }

        val badge = TextView(this).apply {
            text = if (isVoiceClip) "INCOMING LOUD VOICE CLIP" else "INCOMING VOICEBEAM RING"
            setTextColor(Color.parseColor("#FB923C"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }

        val callerTitle = TextView(this).apply {
            text = senderName
            setTextColor(Color.WHITE)
            textSize = 30f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, 28, 0, 8)
        }

        val callerHandle = TextView(this).apply {
            text = if (targetType == "channel" && channelCode.isNotBlank()) {
                "@$senderId · #$channelCode"
            } else {
                "@$senderId · Direct Voice"
            }
            setTextColor(Color.parseColor("#A1A1AA"))
            textSize = 16f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 72)
        }

        val buttonsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }

        val dismissBtn = Button(this).apply {
            text = "Dismiss"
            setBackgroundColor(Color.parseColor("#DC2626"))
            setTextColor(Color.WHITE)
            textSize = 16f
            setPadding(48, 36, 48, 36)
            setOnClickListener {
                startService(
                    Intent(this@IncomingVoiceActivity, VoicePlaybackForegroundService::class.java).apply {
                        action = VoicePlaybackForegroundService.ACTION_STOP_ALL
                    }
                )
                finish()
            }
        }

        val replyBtn = Button(this).apply {
            text = "Reply Live"
            setBackgroundColor(Color.parseColor("#F97316"))
            setTextColor(Color.parseColor("#09090B"))
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(48, 36, 48, 36)
            setOnClickListener {
                startService(
                    Intent(this@IncomingVoiceActivity, VoicePlaybackForegroundService::class.java).apply {
                        action = VoicePlaybackForegroundService.ACTION_STOP_ALL
                    }
                )
                val launch = Intent(this@IncomingVoiceActivity, MainActivity::class.java).apply {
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
                startActivity(launch)
                finish()
            }
        }

        val spacer = android.view.View(this).apply {
            layoutParams = LinearLayout.LayoutParams(40, 1)
        }

        buttonsRow.addView(dismissBtn)
        buttonsRow.addView(spacer)
        buttonsRow.addView(replyBtn)

        root.addView(badge)
        root.addView(callerTitle)
        root.addView(callerHandle)
        root.addView(buttonsRow)

        setContentView(root)
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(closeReceiver)
        } catch (e: Exception) {
            // ignore
        }
        super.onDestroy()
    }
}
