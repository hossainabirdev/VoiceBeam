# VoiceBeam release (R8) keep rules.
# Capacitor bridge: plugin classes/methods are reached by reflection from JS.
-keep class com.getcapacitor.** { *; }
-keep class dev.hossainabir.voicebeam.** { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod *;
    @android.webkit.JavascriptInterface *;
}
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod
# Firebase Cloud Messaging (service + token handling via reflection/manifest).
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**
# Kotlin coroutines metadata used at runtime.
-keepattributes RuntimeVisibleAnnotations, RuntimeVisibleParameterAnnotations
-dontwarn kotlinx.coroutines.**
