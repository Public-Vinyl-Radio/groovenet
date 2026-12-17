#if DEBUG
import Foundation
import NowPlaying
import os

/// SPIKE (#1542): launch with `-spikeRemoteSession http://127.0.0.1:8742` to start a remote
/// media session for the fake player. Not wired to anything else; replaced in the build step.
@MainActor
enum RemoteSessionSpike {
    static let log = Logger(subsystem: "groovenet.spike", category: "app")
    private static var session: AnyObject?

    static func startIfRequested() {
        guard let server = UserDefaults.standard.string(forKey: "spikeRemoteSession") else { return }
        guard #available(iOS 27, *) else {
            log.notice("iOS < 27: remote media sessions unavailable")
            return
        }
        Task {
            if let token = RemoteMediaSession<PlayerSessionAttributes>.pushToStartToken {
                log.notice("push-to-start token \(token.count) bytes")
            } else {
                log.notice("push-to-start token nil at launch")
            }
            Task {
                for await token in RemoteMediaSession<PlayerSessionAttributes>.pushToStartTokenUpdates {
                    log.notice("push-to-start token update \(token.map { String(format: "%02x", $0) }.joined())")
                }
            }
            let attributes = PlayerSessionAttributes(
                id: "lounge-spike", serverURL: server, playerID: "lounge", playerName: "Lounge",
                title: "Spike Track 1", artist: "Fake Artist", isPlaying: true, elapsed: 0,
                duration: 300, timestamp: Date(), volume: 0.3, revision: 0
            )
            do {
                let existing = try await RemoteMediaSession<PlayerSessionAttributes>.sessions()
                log.notice("existing sessions: \(existing.count)")
                for old in existing { try? await old.end() }
                let started = try await RemoteMediaSession.start(attributes: attributes)
                session = started
                log.notice("started session \(started.id) primary=\(started.isSystemPrimary)")
                try await started.requestToBecomeSystemPrimary()
                log.notice("requested primary; primary=\(started.isSystemPrimary)")
            } catch {
                log.error("remote session failed: \(String(describing: error))")
            }
        }
    }
}
#endif
