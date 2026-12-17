import Foundation
import GroovenetAPI
import NowPlaying

/// What a lock-screen session knows about one house player (#1542). The app encodes it when it
/// starts or updates the session; the extension decodes it in `session(_:)` and `update(_:)`.
/// A push from the server (#1550) will carry the same JSON under `aps.attributes`, so every
/// date is a number of seconds since 1970: APNs drops a push whose dates are strings.
nonisolated struct PlayerSessionAttributes: RemoteMediaSessionAttributes, Equatable, Sendable {
    enum Status: String, Codable, Sendable {
        case playing, loading, paused, interrupted
    }

    /// One session per player, so the lock screen keeps its place across track changes.
    var id: String
    var serverURL: String
    var playerID: String
    var playerName: String
    var entryID: String
    var trackID: String
    var friendID: Int
    var title: String
    var artist: String
    /// Absolute; nil until the app looked it up. The extension then looks it up itself.
    var artworkURL: String?
    var status: Status
    /// Seconds into the track at `positionTimestamp`; the system extrapolates from there.
    var position: Double
    /// Seconds since 1970.
    var positionTimestamp: Double
    var duration: Double?
    /// 0–1, as `absoluteVolume` wants it; the server's is 0–100.
    var volume: Double
    var hasNext: Bool
    var hasPrevious: Bool
    var revision: Int

    static func sessionID(for playerID: String) -> String { "player-\(playerID)" }

    /// The session for `player`, or nil when nothing is on its queue or it stopped: then the
    /// card goes. An error (a lost speaker) keeps the card, shown as interrupted.
    init?(player: ServerPlayer, serverURL: URL, artworkURL: URL?, now: Date = Date()) {
        let queue = player.state.queue
        guard let index = queue.firstIndex(where: { $0.id == player.state.currentEntryID }) else { return nil }
        let status: Status
        switch player.state.status {
        case .playing: status = .playing
        case .loading: status = .loading
        case .paused: status = .paused
        case .error: status = .interrupted
        case .stopped, .ended, .other: return nil
        }
        let entry = queue[index]
        id = Self.sessionID(for: player.id)
        self.serverURL = serverURL.absoluteString
        playerID = player.id
        playerName = player.name
        entryID = entry.id
        trackID = entry.trackID
        friendID = entry.friendID
        title = entry.title
        artist = entry.artist
        self.artworkURL = artworkURL?.absoluteString
        self.status = status
        position = max(0, player.state.position)
        positionTimestamp = now.timeIntervalSince1970
        duration = player.state.duration.flatMap { $0 > 0 ? $0 : nil }
        volume = min(max(player.state.volume / 100, 0), 1)
        hasNext = index < queue.count - 1
        hasPrevious = index > 0
        self.revision = player.revision
    }

    /// Whether `other` is worth an update: anything but the position moving on. A seek bumps
    /// the player's revision, so it still counts; position events alone don't.
    func differsFromProgress(of other: PlayerSessionAttributes) -> Bool {
        var a = self
        var b = other
        a.position = 0
        a.positionTimestamp = 0
        b.position = 0
        b.positionTimestamp = 0
        return a != b
    }
}
