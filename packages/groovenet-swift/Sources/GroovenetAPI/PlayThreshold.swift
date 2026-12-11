import Foundation

// What counts as a play of a digital track (#1434). A port of
// packages/groovenet-contracts/src/playThreshold.ts, the rule the server
// player daemon and the web app use. Change both together:
// packages/groovenet-contracts/fixtures/play-threshold.json holds position
// sequences that PlayThresholdTests and the TypeScript tests both replay.

/// Seconds actually played of one queue entry, excluding pauses and seeks.
public struct ListenProgress: Codable, Equatable, Sendable {
    public var listened: Double
    /// The last position seen, or nil before the first update.
    public var lastPosition: Double?

    public init(listened: Double = 0, lastPosition: Double? = 0) {
        self.listened = listened
        self.lastPosition = lastPosition
    }

    public static let initial = ListenProgress()
}

public enum PlayThreshold {
    /// A track shorter than this is never a play.
    public static let minTrackSeconds: Double = 30
    /// Half of the track, or this many seconds, whichever comes first.
    public static let maxThresholdSeconds: Double = 240
    public static let thresholdFraction: Double = 0.5
    /// The largest forward jump between two updates that still counts as listening.
    public static let maxStepSeconds: Double = 5

    /// Seconds of play that make a play, or nil when the track can never be one.
    /// An unknown duration is judged by the absolute limit alone.
    public static func threshold(duration: Double?) -> Double? {
        guard let duration else { return maxThresholdSeconds }
        guard duration.isFinite, duration >= minTrackSeconds else { return nil }
        return min(duration * thresholdFraction, maxThresholdSeconds)
    }

    /// Fold one position update into the running total. Only forward progress
    /// while playing counts; a backward or oversized jump is a seek.
    public static func advance(
        _ progress: ListenProgress,
        position: Double,
        playing: Bool,
        maxStep: Double = maxStepSeconds
    ) -> ListenProgress {
        guard position.isFinite else { return progress }
        let delta = progress.lastPosition.map { position - $0 } ?? 0
        let counted = playing && delta > 0 && delta <= maxStep ? delta : 0
        return ListenProgress(listened: progress.listened + counted, lastPosition: position)
    }

    /// Whether `listened` seconds of a track of this duration is a play.
    public static func isPlay(listened: Double, duration: Double?) -> Bool {
        guard let threshold = threshold(duration: duration) else { return false }
        return listened >= threshold
    }
}
