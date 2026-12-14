package dev.hossainabir.voicebeam

import android.Manifest
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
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
        private var lastSettingsOpenedAt: Long = 0L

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
        // Voice translate AUTO-OFF on UI open: plugin load means the
        // app UI is opening, so memory + the native closed-app mirror
        // are cleared — translate starts OFF for everyone. The mirror
        // only survives while the app stays closed/killed.
        VoiceTranslateEngine.clearSessionPrefs(context)
        VoiceBeamMessagingService.ensureChannel(context)
        VoicePlaybackForegroundService.flushPendingAcks(context)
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

        val prefs = ctx.getSharedPreferences(VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
        val notifGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED &&
                NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        } else {
            NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        }
        val notifAsked = prefs.getBoolean("notif_asked_once", false)
        val notifRefused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            (activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true || notifAsked)
        perms.put("notifications", if (notifGranted) "granted" else if (notifRefused) "denied" else "prompt")

        // 2. Microphone — check OS grant directly; track permanent denial so Android 11+ never loops.
        val micGranted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        val micAsked = prefs.getBoolean("mic_asked_once", false)
        val micRefused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            (activity?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) == true || micAsked)
        perms.put("microphone", if (micGranted) "granted" else if (micRefused) "denied" else "prompt")

        // 3. Full-screen intent (Android 14+ / API 34+)
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val fullScreenGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            nm.canUseFullScreenIntent()
        } else {
            true
        }
        perms.put("full_screen_intent", if (fullScreenGranted) "granted" else "prompt")

        // 4. Do Not Disturb access (API 23+)
        val dndGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            nm.isNotificationPolicyAccessGranted
        } else {
            true
        }
        perms.put("dnd_access", if (dndGranted) "granted" else "prompt")

        // 5. Ignore battery optimization (API 23+)
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pm.isIgnoringBatteryOptimizations(ctx.packageName)
        } else {
            true
        }
        perms.put("battery_optimization", if (batteryGranted) "granted" else "prompt")

        // 6. Autostart (OEM-specific). Android has no API to read OEM autostart toggle state.
        if (prefs.contains("autostart_confirmed")) {
            prefs.edit().remove("autostart_confirmed").apply()
        }
        perms.put("autostart", "prompt")

        call.resolve(JSObject().put("permissions", perms))
    }

    @PluginMethod
    fun requestPermission(call: PluginCall) {
        val id = call.getString("id") ?: ""
        val prefs = context.getSharedPreferences(VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
        when (id) {
            "microphone" -> {
                val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                    PackageManager.PERMISSION_GRANTED
                if (granted || getPermissionState("microphone") == PermissionState.GRANTED) {
                    call.resolve(JSObject().put("state", "granted"))
                } else {
                    prefs.edit().putBoolean("mic_asked_once", true).apply()
                    requestPermissionForAlias("microphone", call, "micPermissionCallback")
                }
            }
            "notifications" -> {
                val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                        PackageManager.PERMISSION_GRANTED &&
                        NotificationManagerCompat.from(context).areNotificationsEnabled()
                } else {
                    NotificationManagerCompat.from(context).areNotificationsEnabled()
                }
                if (granted || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                    getPermissionState("notifications") == PermissionState.GRANTED
                ) {
                    call.resolve(JSObject().put("state", "granted"))
                } else {
                    prefs.edit().putBoolean("notif_asked_once", true).apply()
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
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED || getPermissionState("microphone") == PermissionState.GRANTED
        val prefs = context.getSharedPreferences(VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
        val refused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            (activity?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) == true ||
                prefs.getBoolean("mic_asked_once", false))
        val state = if (granted) "granted" else if (refused) "denied" else "prompt"
        call.resolve(JSObject().put("state", state))
    }

    @PermissionCallback
    private fun notifPermissionCallback(call: PluginCall) {
        val granted = (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()
        val prefs = context.getSharedPreferences(VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
        val refused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            (activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true ||
                prefs.getBoolean("notif_asked_once", false))
        val state = if (granted) "granted" else if (refused) "denied" else "prompt"
        call.resolve(JSObject().put("state", state))
    }

    @PluginMethod
    fun openPermissionSettings(call: PluginCall) {
        val id = call.getString("id") ?: ""
        val opened = openExactSettingsScreen(id)
        call.resolve(JSObject().put("opened", opened))
    }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim() ?: ""
        if (!rawUrl.startsWith("https://")) {
            call.resolve(JSObject().put("opened", false))
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } catch (_: Throwable) {
            call.resolve(JSObject().put("opened", false))
        }
    }

    @PluginMethod
    fun getFcmToken(call: PluginCall) {
        val prefs = context.getSharedPreferences(VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE)
        val cached = prefs.getString(VoiceBeamMessagingService.KEY_FCM_TOKEN, null)
        // Always ask Firebase for the CURRENT token. The prefs cache can be
        // stale (allowBackup restores it across reinstalls, tokens rotate),
        // and returning it forever uploads a dead token. Cache is only a
        // fallback if the Firebase call itself fails.
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { token ->
                if (!token.isNullOrBlank()) {
                    prefs.edit().putString(VoiceBeamMessagingService.KEY_FCM_TOKEN, token).apply()
                    call.resolve(JSObject().put("token", token))
                } else {
                    call.resolve(JSObject().put("token", cached))
                }
            }
            .addOnFailureListener {
                call.resolve(JSObject().put("token", cached))
            }
    }

    @PluginMethod
    fun getDeviceInfo(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("manufacturer", Build.MANUFACTURER ?: "")
                .put("brand", Build.BRAND ?: "")
                .put("model", Build.MODEL ?: "")
                .put("sdk", Build.VERSION.SDK_INT)
        )
    }

    @PluginMethod
    fun getPushDiagnostics(call: PluginCall) {
        val prefs = context.getSharedPreferences(
            VoiceBeamMessagingService.PREFS_NAME, Context.MODE_PRIVATE
        )
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val ignoringBattery = try {
            pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
        } catch (_: Throwable) { false }
        call.resolve(
            JSObject()
                .put("manufacturer", Build.MANUFACTURER ?: "")
                .put("brand", Build.BRAND ?: "")
                .put("model", Build.MODEL ?: "")
                .put("sdk", Build.VERSION.SDK_INT)
                .put("tokenRegistered", !prefs.getString(VoiceBeamMessagingService.KEY_FCM_TOKEN, null).isNullOrBlank())
                .put("lastPushAt", prefs.getLong(VoiceBeamMessagingService.KEY_LAST_PUSH_AT, 0L))
                .put("lastPushType", prefs.getString(VoiceBeamMessagingService.KEY_LAST_PUSH_TYPE, "") ?: "")
                .put("ignoringBatteryOptimizations", ignoringBattery)
                .put("notificationsEnabled", NotificationManagerCompat.from(context).areNotificationsEnabled())
        )
    }

    @PluginMethod
    fun getAppVersion(call: PluginCall) {
        // Installed APK versionName, stamped at build time from
        // LATEST_APK_VERSION in worker/index.ts (see apply-native.mjs).
        val version = try {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName
        } catch (e: Exception) {
            null
        }
        call.resolve(JSObject().put("version", version))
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

    @PluginMethod
    fun setTranslatePrefs(call: PluginCall) {
        val prefsObj = call.getObject("prefs")
        val prefs = mutableMapOf<String, String>()
        if (prefsObj != null) {
            val keys = prefsObj.keys()
            while (keys.hasNext()) {
                val friendId = keys.next()
                val code = prefsObj.optString(friendId, "")
                if (friendId.isNotBlank() && code.isNotBlank()) {
                    prefs[friendId] = code
                }
            }
        }
        VoiceTranslateEngine.setSessionPrefs(context, prefs)
        // Preload on-device models for each distinct target right away.
        prefs.values.distinct().forEach { target ->
            VoiceTranslateEngine.preload(context, target)
        }
        call.resolve()
    }

    @PluginMethod
    fun preloadTranslate(call: PluginCall) {
        val targetLang = call.getString("targetLang") ?: ""
        if (targetLang.isBlank()) {
            call.resolve(JSObject().put("ready", false))
            return
        }
        // Resolves when the on-demand language pack is present (or
        // failed) so the UI can show downloading -> ready honestly.
        VoiceTranslateEngine.preload(context, targetLang) { ready ->
            call.resolve(JSObject().put("ready", ready))
        }
    }


    private fun packStatusObject(
        status: VoiceTranslateEngine.PackStatus
    ): JSObject {
        fun arr(list: List<String>): com.getcapacitor.JSArray {
            val out = com.getcapacitor.JSArray()
            for (item in list) out.put(item)
            return out
        }
        return JSObject()
            .put("targetLang", status.targetLang)
            .put("translateReady", status.translateReady)
            .put("recognitionInstalled", arr(status.recognitionInstalled))
            .put("recognitionPending", arr(status.recognitionPending))
            .put("recognitionDownloadable", arr(status.recognitionDownloadable))
            .put("sdk", status.sdk)
            .put("recognizerAvailable", status.recognizerAvailable)
    }

    @PluginMethod
    fun getTranslatePackStatus(call: PluginCall) {
        val targetLang = call.getString("targetLang") ?: ""
        if (targetLang.isBlank()) {
            call.reject("targetLang required")
            return
        }
        VoiceTranslateEngine.packStatus(context, targetLang) { status ->
            call.resolve(packStatusObject(status))
        }
    }

    @PluginMethod
    fun downloadTranslatePacks(call: PluginCall) {
        val targetLang = call.getString("targetLang") ?: ""
        if (targetLang.isBlank()) {
            call.reject("targetLang required")
            return
        }
        VoiceTranslateEngine.downloadPacks(context, targetLang) { status ->
            call.resolve(packStatusObject(status))
        }
    }

    @PluginMethod
    fun translateAndSpeak(call: PluginCall) {
        val audioUrl = call.getString("audioUrl") ?: ""
        val targetLang = call.getString("targetLang") ?: ""
        if (audioUrl.isBlank() || targetLang.isBlank()) {
            call.resolve(JSObject().put("spoken", false).put("reason", "missing-args"))
            return
        }
        VoiceTranslateEngine.translateAndSpeak(context, audioUrl, targetLang) { result ->
            val out = JSObject().put("spoken", result.spoken)
            if (!result.sourceLang.isNullOrBlank()) out.put("sourceLang", result.sourceLang)
            if (!result.reason.isNullOrBlank()) out.put("reason", result.reason)
            call.resolve(out)
        }
    }

    @PluginMethod
    fun setKeepScreenOn(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        val act = activity
        if (act == null) {
            call.resolve(JSObject().put("active", false))
            return
        }
        act.runOnUiThread {
            if (enabled) {
                act.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                act.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            val active = (act.window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0
            call.resolve(JSObject().put("active", active))
        }
    }

    private fun openExactSettingsScreen(id: String): Boolean {
        val now = System.currentTimeMillis()
        if (now - lastSettingsOpenedAt < 650L) {
            return false
        }
        lastSettingsOpenedAt = now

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
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    candidates.add(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
                }
            }
            "battery_optimization" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    candidates.add(
                        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(pkgUri)
                    )
                    candidates.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                }
            }
            "autostart" -> {
                candidates.addAll(buildOemAutostartIntents())
            }
            // Xiaomi (MIUI/HyperOS) push-reliability screens. Every
            // candidate is resolveActivity-guarded; app-info fallback
            // below catches ROMs where these do not exist.
            "xiaomi_autostart" -> {
                candidates.add(Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")))
                candidates.add(Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity")).putExtra("extra_pkgname", context.packageName))
            }
            "xiaomi_battery" -> {
                candidates.add(Intent().setComponent(ComponentName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity")).putExtra("package_name", context.packageName).putExtra("package_label", "VoiceBeam"))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    candidates.add(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(pkgUri))
                    candidates.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                }
            }
            "xiaomi_popup" -> {
                // Other permissions (background pop-up / lock screen):
                // MIUI permissions editor, else app info where the
                // toggles live on HyperOS.
                candidates.add(Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity")).putExtra("extra_pkgname", context.packageName))
                candidates.add(Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.permissions.AppPermissionsEditorActivity")).putExtra("extra_pkgname", context.packageName))
            }
            "oem_battery" -> {
                // Brand battery screens first, standard Android fallback.
                candidates.add(Intent().setComponent(ComponentName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity")).putExtra("package_name", context.packageName).putExtra("package_label", "VoiceBeam"))
                candidates.add(Intent().setComponent(ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity")))
                candidates.add(Intent().setComponent(ComponentName("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity")))
                candidates.add(Intent().setComponent(ComponentName("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity")))
                candidates.add(Intent().setComponent(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.power.ui.HwPowerManagerActivity")))
                candidates.add(Intent().setComponent(ComponentName("com.transsion.phonemaster", "com.transsion.phonemaster.activity.MainActivity")))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    candidates.add(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(pkgUri))
                    candidates.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                }
            }
            "app_info" -> {
                candidates.add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(pkgUri))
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
            Intent().setComponent(ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity")),
            Intent().setComponent(ComponentName("com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerControlActivity")),
            Intent().setComponent(ComponentName("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity")),
            Intent().setComponent(ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity")),
            // Vivo family (Vivo / iQOO, FuntouchOS/OriginOS) background
            // start-up managers; resolveActivity guards every candidate.
            Intent().setComponent(ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")),
            Intent().setComponent(ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.PurviewTabActivity")),
            Intent().setComponent(ComponentName("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity")),
            Intent().setComponent(ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")),
            Intent().setComponent(ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManagerActivity")),
            Intent().setComponent(ComponentName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity")),
            Intent().setComponent(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")),
            Intent().setComponent(ComponentName("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity")),
            Intent().setComponent(ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity")),
            Intent().setComponent(ComponentName("com.samsung.android.sm", "com.samsung.android.sm.battery.ui.BatteryActivity")),
            // Transsion (Infinix/Tecno/Itel) Phone Master auto-start managers.
            Intent().setComponent(ComponentName("com.transsion.phonemaster", "com.transsion.phonemaster.activity.MainActivity")),
            Intent().setComponent(ComponentName("com.transsion.phonemanager", "com.transsion.phonemanager.activity.MainActivity")),
            Intent().setComponent(ComponentName("com.transsion.batterymanager", "com.transsion.batterymanager.BatteryManagerActivity")),
            Intent().setComponent(ComponentName("com.cyin.himgr", "com.cyin.himgr.activity.MainActivity")),
            Intent().setComponent(ComponentName("com.transsion.phonemaster", "com.phonemaster.activity.MainActivity")),
            Intent().setComponent(ComponentName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"))
        )
    }
}
