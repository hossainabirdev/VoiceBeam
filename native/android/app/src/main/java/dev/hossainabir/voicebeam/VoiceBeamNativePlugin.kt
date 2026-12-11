package dev.hossainabir.voicebeam

import android.Manifest
import android.app.ActivityManager
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.firebase.messaging.FirebaseMessaging

@CapacitorPlugin(
    name = "VoiceBeamNative",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")
    ]
)
class VoiceBeamNativePlugin : Plugin() {

    companion object {
        private var activeInstance: VoiceBeamNativePlugin? = null
        private var pendingAction: JSObject? = null
        private const val KEY_AUTOSTART_CONFIRMED = "autostart_confirmed"

        fun notifyNewToken(token: String) {
            val payload = JSObject().put("token", token)
            activeInstance?.notifyListeners("fcmTokenUpdated", payload)
        }

        fun dispatchLaunchAction(
            action: String,
            msgId: String?,
            senderId: String?,
            senderName: String?,
            targetType: String?,
            channelCode: String?,
            audioUrl: String?,
            toneId: String?
        ) {
            val obj = JSObject().apply {
                put("action", action)
                if (!msgId.isNullOrBlank()) put("msgId", msgId)
                if (!senderId.isNullOrBlank()) put("senderId", senderId)
                if (!senderName.isNullOrBlank()) put("senderName", senderName)
                if (!targetType.isNullOrBlank()) put("targetType", targetType)
                if (!channelCode.isNullOrBlank()) put("channelCode", channelCode)
                if (!audioUrl.isNullOrBlank()) put("audioUrl", audioUrl)
                if (!toneId.isNullOrBlank()) put("toneId", toneId)
            }
            val instance = activeInstance
            if (instance != null) {
                instance.notifyListeners("incomingVoiceAction", obj)
            } else {
                pendingAction = obj
            }
        }
    }

    override fun load() {
        super.load()
        activeInstance = this
        VoiceBeamMessagingService.ensureChannel(context)
    }

    override fun handleOnDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun checkPermissionsStatus(call: PluginCall) {
        val perms = JSObject()
        val ctx = context

        // 1. Notifications (POST_NOTIFICATIONS + NotificationManager)
        // "denied" only when the user explicitly refused the runtime prompt
        // (shouldShowRequestPermissionRationale is true after a refusal).
        // Never asked yet, or only switched off in system settings = "prompt",
        // so the wizard offers to ask instead of showing a red "Denied".
        val notifGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED &&
                NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        } else {
            NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        }
        val notifRefused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true
        perms.put("notifications", if (notifGranted) "granted" else if (notifRefused) "denied" else "prompt")

        // 2. Microphone — same rule: "denied" only after an explicit refusal.
        val micGranted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        val micRefused =
            activity?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) == true
        perms.put("microphone", if (micGranted) "granted" else if (micRefused) "denied" else "prompt")

        // 3. Full-screen intent (Android 14+ / API 34+)
        // This is a system toggle, off by default — never "denied", only "prompt"
        // until the user turns it on. Same for DND access and battery below.
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val fullScreenGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            nm.canUseFullScreenIntent()
        } else {
            true
        }
        perms.put("full_screen_intent", if (fullScreenGranted) "granted" else "prompt")

        // 4. Do Not Disturb access
        val dndGranted = nm.isNotificationPolicyAccessGranted
        perms.put("dnd_access", if (dndGranted) "granted" else "prompt")

        // 5. Ignore battery optimization
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryGranted = pm.isIgnoringBatteryOptimizations(ctx.packageName)
        perms.put("battery_optimization", if (batteryGranted) "granted" else "prompt")

        // 6. Autostart (OEM-specific). The OEM toggle state cannot be read back
        // from Android, so this flag is NEVER set to true by the app itself —
        // claiming "Granted" just because the settings screen was opened was a
        // lie. The row stays "prompt" (Fix button) and the user checks the
        // toggle manually in the OEM screen. See openExactSettingsScreen below.
        val prefs = ctx.getSharedPreferences(VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
        val autostartOpened = prefs.getBoolean(KEY_AUTOSTART_CONFIRMED, false)
        perms.put("autostart", if (autostartOpened) "granted" else "prompt")

        // 7. Background running / foreground service
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val bgRestricted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            am.isBackgroundRestricted
        } else {
            false
        }
        perms.put("background_service", if (!bgRestricted) "granted" else "denied")

        call.resolve(JSObject().put("permissions", perms))
    }

    @PluginMethod
    fun requestPermission(call: PluginCall) {
        val id = call.getString("id") ?: ""
        when (id) {
            "microphone" -> {
                if (getPermissionState("microphone") == PermissionState.GRANTED) {
                    call.resolve(JSObject().put("state", "granted"))
                } else {
                    requestPermissionForAlias("microphone", call, "micPermissionCallback")
                }
            }
            "notifications" -> {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                    getPermissionState("notifications") == PermissionState.GRANTED
                ) {
                    call.resolve(JSObject().put("state", "granted"))
                } else {
                    requestPermissionForAlias("notifications", call, "notifPermissionCallback")
                }
            }
            else -> {
                val opened = openExactSettingsScreen(id)
                call.resolve(JSObject().put("state", "prompt").put("opened", opened))
            }
        }
    }

    @PermissionCallback
    private fun micPermissionCallback(call: PluginCall) {
        val state = if (getPermissionState("microphone") == PermissionState.GRANTED) "granted" else "denied"
        call.resolve(JSObject().put("state", state))
    }

    @PermissionCallback
    private fun notifPermissionCallback(call: PluginCall) {
        val state = if (getPermissionState("notifications") == PermissionState.GRANTED) "granted" else "denied"
        call.resolve(JSObject().put("state", state))
    }

    @PluginMethod
    fun openPermissionSettings(call: PluginCall) {
        val id = call.getString("id") ?: ""
        val opened = openExactSettingsScreen(id)
        call.resolve(JSObject().put("opened", opened))
    }

    @PluginMethod
    fun getFcmToken(call: PluginCall) {
        val prefs = context.getSharedPreferences(VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
        val cached = prefs.getString(VoiceBeamMessagingService.KEY_FCM_TOKEN, null)
        if (!cached.isNullOrBlank()) {
            call.resolve(JSObject().put("token", cached))
            return
        }
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { token ->
                prefs.edit().putString(VoiceBeamMessagingService.KEY_FCM_TOKEN, token).apply()
                call.resolve(JSObject().put("token", token))
            }
            .addOnFailureListener {
                call.resolve(JSObject().put("token", null))
            }
    }

    @PluginMethod
    fun getVoipToken(call: PluginCall) {
        call.resolve(JSObject().put("token", null))
    }

    @PluginMethod
    fun getPendingLaunchAction(call: PluginCall) {
        val action = pendingAction
        pendingAction = null
        call.resolve(action ?: JSObject())
    }

    @PluginMethod
    fun stopIncomingAlert(call: PluginCall) {
        val stopIntent = Intent(context, VoicePlaybackForegroundService::class.java).apply {
            action = VoicePlaybackForegroundService.ACTION_STOP_ALL
        }
        context.startService(stopIntent)
        call.resolve()
    }

    private fun openExactSettingsScreen(id: String): Boolean {
        val pkgUri = Uri.parse("package:${context.packageName}")
        val candidates = mutableListOf<Intent>()

        when (id) {
            "notifications" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    candidates.add(
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    )
                }
            }
            "full_screen_intent" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    candidates.add(
                        Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).setData(pkgUri)
                    )
                }
            }
            "dnd_access" -> {
                candidates.add(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
            }
            "battery_optimization" -> {
                candidates.add(
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(pkgUri)
                )
                candidates.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
            "autostart" -> {
                // NOTE: do NOT set KEY_AUTOSTART_CONFIRMED here. Opening the OEM
                // settings screen is not proof the user turned the toggle on —
                // setting the flag here made the hub show a false "Granted".
                // The flag is only ever set by an explicit user confirmation
                // after returning (no such flow exists yet, so the row honestly
                // stays "prompt" and the user checks the toggle manually).
                candidates.addAll(buildOemAutostartIntents())
            }
        }

        // Universal fallback to this app's exact system details page
        candidates.add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(pkgUri))

        for (intent in candidates) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                if (intent.resolveActivity(context.packageManager) != null) {
                    context.startActivity(intent)
                    return true
                }
            } catch (e: Exception) {
                // try next candidate
            }
        }
        return false
    }

    private fun buildOemAutostartIntents(): List<Intent> {
        return listOf(
            Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
            Intent().setComponent(ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
            Intent().setComponent(ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity")),
            Intent().setComponent(ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")),
            Intent().setComponent(ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")),
            Intent().setComponent(ComponentName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity")),
            Intent().setComponent(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")),
            Intent().setComponent(ComponentName("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity")),
            Intent().setComponent(ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"))
        )
    }
}
