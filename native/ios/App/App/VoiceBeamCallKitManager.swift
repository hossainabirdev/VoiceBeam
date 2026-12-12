import Foundation
import AVFoundation
import UIKit
import UserNotifications

/**
 * VoiceBeamCallKitManager
 *
 * Speaker-only iOS audio auto-play coordinator (no CallKit call screen UI).
 * Incoming voice clips and ring pings play directly through the device speaker
 * while preserving system notification alerts.
 */
final class VoiceBeamCallKitManager: NSObject {

    static let shared = VoiceBeamCallKitManager()

    private var audioPlayer: AVAudioPlayer?
    private(set) var latestVoipToken: String? = nil

    private override init() {
        super.init()
    }

    func registerForVoipPushes() {
        // CallKit / VoIP call screen UI is intentionally disabled:
        // incoming voice and rings auto-play directly through the speaker.
        latestVoipToken = nil
    }

    func playClipUrlLoudly(_ url: URL) {
        URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
            guard
                let self = self,
                error == nil,
                let http = response as? HTTPURLResponse,
                (200...299).contains(http.statusCode),
                let data = data
            else {
                return
            }
            DispatchQueue.main.async {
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

    func configureLoudSpeakerSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(
            .playback,
            mode: .spokenAudio,
            options: [.duckOthers]
        )
        try? session.setActive(true)
        try? session.overrideOutputAudioPort(.speaker)
    }

    func stopAudio() {
        audioPlayer?.stop()
        audioPlayer = nil
    }
}
