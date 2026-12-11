import Foundation

/// The slice of a track the tracker needs to log a play.
public struct ListenedTrack: Equatable, Sendable {
    public let trackID: String
    public let friendID: Int?
    public let releaseID: String?

    public init(trackID: String, friendID: Int?, releaseID: String?) {
        self.trackID = trackID
        self.friendID = friendID
        self.releaseID = releaseID
    }

    public init(_ track: Track) {
        self.init(trackID: track.trackID, friendID: track.friendID, releaseID: track.releaseID)
    }
}

/// A play that passed the shared rule, before an output is named.
public struct ListenedPlay: Equatable, Sendable {
    public let trackID: String
    public let friendID: Int
    public let releaseID: String
    public let playedAt: Date

    public init(trackID: String, friendID: Int, releaseID: String, playedAt: Date) {
        self.trackID = trackID
        self.friendID = friendID
        self.releaseID = releaseID
        self.playedAt = playedAt
    }
}

/// Counts listening on the phone with the shared rule (`PlayThreshold`), one
/// queue entry at a time: the Swift twin of the web app's LocalPlayTracker.
/// A new entry starts when the track changes, or when a track already logged
/// is restarted from the top, so a replay is a second play.
public struct ListeningTracker: Sendable {
    private struct Entry: Sendable {
        let trackID: String
        var startedAt: Date?
        var progress: ListenProgress
        var logged = false
    }

    /// Seconds from the start below which a jump back is a restart.
    static let restartSeconds: Double = 1.5

    private var entry: Entry?
    private let now: @Sendable () -> Date

    public init(now: @escaping @Sendable () -> Date = { Date() }) {
        self.now = now
    }

    /// Fold one position update in; returns the play the first time it counts.
    public mutating func update(
        track: ListenedTrack?,
        position: Double,
        duration: Double?,
        playing: Bool
    ) -> ListenedPlay? {
        guard let track else {
            entry = nil
            return nil
        }
        var current = entry(for: track.trackID, position: position)
        if playing, current.startedAt == nil { current.startedAt = now() }
        current.progress = PlayThreshold.advance(current.progress, position: position, playing: playing)
        defer { entry = current }
        guard !current.logged, let friendID = track.friendID, let releaseID = track.releaseID,
              let startedAt = current.startedAt else { return nil }
        let knownDuration = duration.flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
        guard PlayThreshold.isPlay(listened: current.progress.listened, duration: knownDuration) else {
            return nil
        }
        current.logged = true
        return ListenedPlay(trackID: track.trackID, friendID: friendID, releaseID: releaseID, playedAt: startedAt)
    }

    private func entry(for trackID: String, position: Double) -> Entry {
        if let entry, entry.trackID == trackID {
            let restarted = entry.logged && position < Self.restartSeconds
                && (entry.progress.lastPosition ?? 0) > position + Self.restartSeconds
            if !restarted { return entry }
        }
        return Entry(trackID: trackID, startedAt: nil, progress: ListenProgress(lastPosition: position))
    }
}
