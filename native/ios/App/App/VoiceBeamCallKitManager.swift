import Foundation
import AVFoundation
import CallKit
import PushKit
import UIKit
import UserNotifications

/**
 * VoiceBeamCallKitManager
 *
 * Handles iOS PushKit VoIP wake-up + CallKit full-screen incoming call UI so
 * closed-app incoming rings and voice clips wake the device immediately.
 *
 * APPLE APPROVAL & CRITICAL ALERTS NOTE:
 * 1. Standard VoIP PushKit + CallKit:
 *    - Requires `UIBackgroundModes`: `voip`, `audio`, `remote-notification`, `fetch`.
 *    - iOS 13+ strictly requires calling `CXProvider.reportNewIncomingCall` synchronously
 *      inside `pushRegistry(_:didReceiveIncomingPushWith:for:completion:)` or iOS will
 *      terminate the app and stop future VoIP push delivery.
 * 2. APNs Payload Requirement:
 *    - Every APNs alert payload MUST include `aps.sound` (e.g. `"sound": "default"` or
 *      `"sound": "chime.caf"`).
 * 3. Silent / Focus / Do Not Disturb Bypass (Apple Approval Required):
 *    - Bypassing the iOS physical Silent switch and Focus/DND modes via `UNNotificationSound.defaultCritical`
 *      requires the `com.apple.developer.usernotifications.critical-alerts` entitlement,
 *      which MUST be explicitly requested from and approved by Apple in the Developer Portal
 *      before archiving for TestFlight / App Store distribution.
 */
final class VoiceBeamCallKitManager: NSObject, PKPushRegistryDelegate, CXProviderDelegate {

    static let shared = VoiceBeamCallKitManager()

    private let provider: CXProvider
    private let callController = CXCallController()
    private var voipRegistry: PKPushRegistry?
    private var audioPlayer: AVAudioPlayer?
    private var activeCallUUID: UUID?
    private var activeCallPayload: [AnyHashable: Any] = [:]

    private(set) var latestVoipToken: String?

    private override init() {
        let config = CXProviderConfiguration(localizedName: "VoiceBeam")
        config.supportsVideo = false
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = false
        config.ringtoneSound = "chime.caf"

        self.provider = CXProvider(configuration: config)
        super.init()
        self.provider.setDelegate(self, queue: .main)
    }

    func registerForVoipPushes() {
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        self.voipRegistry = registry
    }

    // MARK: - PKPushRegistryDelegate

    func pushRegistry(
        _ registry: PKPushRegistry,
        didUpdate pushCredentials: PKPushCredentials,
        for type: PKPushType
    ) {
        guard type == .voIP else { return }
        let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        self.latestVoipToken = token
    }

    func pushRegistry(
        _ registry: PKPushRegistry,
        didInvalidatePushTokenFor type: PKPushType
    ) {
        if type == .voIP {
            self.latestVoipToken = nil
        }
    }

    func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        guard type == .voIP else {
            completion()
            return
        }

        let data = payload.dictionaryPayload
        let pushType = (data["type"] as? String ?? "voice").lowercased()
        let senderId = (data["senderId"] as? String) ?? "FRIEND"
        let senderName = (data["senderName"] as? String) ?? "@\(senderId)"

        if pushType == "cancel" {
            if let uuid = activeCallUUID {
                provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
                activeCallUUID = nil
            }
            stopAudio()
            completion()
            return
        }

        let uuid = UUID()
        activeCallUUID = uuid
        activeCallPayload = data

        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: "@\(senderId)")
        update.localizedCallerName = senderName
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false

        // MUST be called synchronously before returning from PushKit delegate
        provider.reportNewIncomingCall(with: uuid, update: update) { _ in
            completion()
        }
    }

    // MARK: - CXProviderDelegate

    func providerDidReset(_ provider: CXProvider) {
        stopAudio()
        activeCallUUID = nil
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        configureLoudSpeakerSession()
        let clipUrlStr = (activeCallPayload["clipUrl"] as? String)
            ?? (activeCallPayload["audioUrl"] as? String)
            ?? ""
        NotificationCenter.default.post(
            name: Notification.Name("VoiceBeamIncomingAction"),
            object: nil,
            userInfo: [
                "action": clipUrlStr.isEmpty ? "reply_live" : "play_clip",
                "senderId": activeCallPayload["senderId"] as? String ?? "",
                "senderName": activeCallPayload["senderName"] as? String ?? "",
                "targetType": activeCallPayload["targetType"] as? String ?? "direct",
                "channelCode": activeCallPayload["channelCode"] as? String ?? "",
                "msgId": activeCallPayload["msgId"] as? String ?? "",
                "audioUrl": clipUrlStr
            ]
        )
        if !clipUrlStr.isEmpty, let url = URL(string: clipUrlStr) {
            playClipUrlLoudly(url, callUUID: action.callUUID)
        }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        stopAudio()
        activeCallUUID = nil
        action.fulfill()
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        configureLoudSpeakerSession()
    }

    private func playClipUrlLoudly(_ url: URL, callUUID: UUID) {
        URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
            guard
                let self = self,
                error == nil,
                let http = response as? HTTPURLResponse,
                (200...299).contains(http.statusCode),
                let data = data,
                self.activeCallUUID == callUUID
            else {
                return
            }
            DispatchQueue.main.async {
                guard self.activeCallUUID == callUUID else { return }
                self.configureLoudSpeakerSession()
                do {
                    let player = try AVAudioPlayer(data: data)
                    player.volume = 1.0
                    player.prepareToPlay()
                    player.play()
                    self.audioPlayer = player
                } catch {
                    // ignore decode failure
                }
            }
        }.resume()
    }

    private func configureLoudSpeakerSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(
            .playAndRecord,
            mode: .voiceChat,
            options: [.defaultToSpeaker, .allowBluetooth]
        )
        try? session.setActive(true)
        try? session.overrideOutputAudioPort(.speaker)
    }

    func stopAudio() {
        audioPlayer?.stop()
        audioPlayer = nil
    }
}
