import GroovenetAPI
import Foundation
import MediaPlayer
import UIKit

/// Lock-screen integration: Now Playing info, the artwork cache and the
/// remote commands. Talks to the player service only through closures
/// (#1485).
@MainActor
final class NowPlayingController {
    struct Handlers {
        var play: () -> Void
        var pause: () -> Void
        var next: () -> MPRemoteCommandHandlerStatus
        var previous: () -> MPRemoteCommandHandlerStatus
        var seek: (Double) -> Void
    }

    /// What the Now Playing card shows right now.
    struct Snapshot {
        var entry: QueueEntry
        var index: Int
        var count: Int
        var isPlaying: Bool
        var elapsed: Double
        /// Streamed tracks only; offline playback never loads artwork.
        var artworkURL: URL?
        var loadsArtwork: Bool
    }

    private let publish: ([String: Any]?) -> Void
    private let artworkLoader: (URL) async -> MPMediaItemArtwork?
    private var artworkLoadTask: Task<Void, Never>?
    private var cachedArtwork: MPMediaItemArtwork?
    private var cachedArtworkTrackID: String?
    /// Called when artwork arrives, so the owner can refresh the card.
    var onArtworkLoaded: () -> Void = {}

    init(
        publish: @escaping ([String: Any]?) -> Void = { MPNowPlayingInfoCenter.default().nowPlayingInfo = $0 },
        artworkLoader: @escaping (URL) async -> MPMediaItemArtwork? = NowPlayingController.loadArtwork
    ) {
        self.publish = publish
        self.artworkLoader = artworkLoader
    }

    func configureRemoteCommands(_ handlers: Handlers) {
        let commandCenter = MPRemoteCommandCenter.shared()

        commandCenter.playCommand.removeTarget(nil)
        commandCenter.pauseCommand.removeTarget(nil)
        commandCenter.nextTrackCommand.removeTarget(nil)
        commandCenter.previousTrackCommand.removeTarget(nil)
        commandCenter.changePlaybackPositionCommand.removeTarget(nil)

        commandCenter.playCommand.addTarget { _ in
            MainActor.assumeIsolated { handlers.play() }
            return .success
        }

        commandCenter.pauseCommand.addTarget { _ in
            MainActor.assumeIsolated { handlers.pause() }
            return .success
        }

        commandCenter.nextTrackCommand.addTarget { _ in
            MainActor.assumeIsolated { handlers.next() }
        }

        commandCenter.previousTrackCommand.addTarget { _ in
            MainActor.assumeIsolated { handlers.previous() }
        }

        commandCenter.changePlaybackPositionCommand.addTarget { event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            MainActor.assumeIsolated { handlers.seek(event.positionTime) }
            return .success
        }
    }

    /// Clears the card and drops the artwork cache.
    func clear() {
        artworkLoadTask?.cancel()
        cachedArtwork = nil
        cachedArtworkTrackID = nil
        publish(nil)
    }

    func refresh(_ snapshot: Snapshot?) {
        guard let snapshot else {
            publish(nil)
            return
        }

        let track = snapshot.entry.track
        publish(Self.info(for: snapshot, artwork: cachedArtworkTrackID == track.id ? cachedArtwork : nil))

        guard snapshot.loadsArtwork, cachedArtworkTrackID != track.id else { return }
        artworkLoadTask?.cancel()
        cachedArtwork = nil
        cachedArtworkTrackID = track.id
        let trackID = track.id
        guard let artworkURL = snapshot.artworkURL else { return }
        artworkLoadTask = Task { [weak self] in
            guard let self else { return }
            if let artwork = await self.artworkLoader(artworkURL) {
                guard self.cachedArtworkTrackID == trackID else { return }
                self.cachedArtwork = artwork
                self.onArtworkLoaded()
            }
        }
    }

    static func info(for snapshot: Snapshot, artwork: MPMediaItemArtwork?) -> [String: Any] {
        let track = snapshot.entry.track
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: track.displayTitle,
            MPMediaItemPropertyArtist: track.displayArtist,
            MPNowPlayingInfoPropertyPlaybackRate: snapshot.isPlaying ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyPlaybackQueueIndex: snapshot.index,
            MPNowPlayingInfoPropertyPlaybackQueueCount: snapshot.count,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: snapshot.elapsed
        ]
        if let duration = track.playbackDurationSeconds {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }
        if let artwork {
            info[MPMediaItemPropertyArtwork] = artwork
        }
        return info
    }

    nonisolated static func loadArtwork(from url: URL) async -> MPMediaItemArtwork? {
        do {
            let (data, _) = try await URLSession.shared.data(from: url)
            guard let image = UIImage(data: data) else { return nil }
            return MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        } catch {
            return nil
        }
    }
}
