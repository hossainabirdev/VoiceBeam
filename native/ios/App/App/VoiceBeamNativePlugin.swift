import Foundation
import AVFoundation
import Capacitor
import UIKit
import UserNotifications

@objc(VoiceBeamNativePlugin)
public class VoiceBeamNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "VoiceBeamNativePlugin"
    public let jsName = "VoiceBeamNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkPermissionsStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openPermissionSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getFcmToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getVoipToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPendingLaunchAction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopIncomingAlert", returnType: CAPPluginReturnPromise)
    ]

    public override func load() {
        super.load()
        VoiceBeamCallKitManager.shared.registerForVoipPushes()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleCallKitAction(_:)),
            name: Notification.Name("VoiceBeamIncomingAction"),
            object: nil
        )
    }

    @objc private func handleCallKitAction(_ note: Notification) {
        guard let info = note.userInfo as? [String: Any] else { return }
        notifyListeners("incomingVoiceAction", data: info)
    }

    @objc func checkPermissionsStatus(_ call: CAPPluginCall) {
        let group = DispatchGroup()
        var notifState = "prompt"

        group.enter()
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                notifState = "granted"
            case .denied:
                notifState = "denied"
            default:
                notifState = "prompt"
            }
            group.leave()
        }

        let micPerm = AVAudioSession.sharedInstance().recordPermission
        let micState: String
        switch micPerm {
        case .granted:
            micState = "granted"
        case .denied:
            micState = "denied"
        default:
            micState = "prompt"
        }

        DispatchQueue.main.async {
            let bgRefresh = UIApplication.shared.backgroundRefreshStatus == .available ? "granted" : "denied"
            group.notify(queue: .main) {
                call.resolve([
                    "permissions": [
                        "notifications": notifState,
                        "microphone": micState,
                        "background_app_refresh": bgRefresh
                    ]
                ])
            }
        }
    }

    @objc func requestPermission(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        switch id {
        case "notifications":
            // NOTE: `.criticalAlert` requires Apple-approved
            // `com.apple.developer.usernotifications.critical-alerts` entitlement.
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                call.resolve(["state": granted ? "granted" : "denied"])
            }
        case "microphone":
            AVAudioSession.sharedInstance().requestRecordPermission { granted in
                call.resolve(["state": granted ? "granted" : "denied"])
            }
        default:
            openSettings(call)
        }
    }

    @objc func openPermissionSettings(_ call: CAPPluginCall) {
        openSettings(call)
    }

    private func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.resolve(["opened": false])
                return
            }
            UIApplication.shared.open(url, options: [:]) { success in
                call.resolve(["opened": success])
            }
        }
    }

    @objc func getFcmToken(_ call: CAPPluginCall) {
        call.resolve(["token": NSNull()])
    }

    @objc func getVoipToken(_ call: CAPPluginCall) {
        call.resolve(["token": VoiceBeamCallKitManager.shared.latestVoipToken ?? NSNull()])
    }

    @objc func getPendingLaunchAction(_ call: CAPPluginCall) {
        call.resolve([:])
    }

    @objc func stopIncomingAlert(_ call: CAPPluginCall) {
        VoiceBeamCallKitManager.shared.stopAudio()
        call.resolve()
    }
}
