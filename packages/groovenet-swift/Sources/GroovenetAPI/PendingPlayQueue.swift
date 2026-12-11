import Foundation

/// Plays heard on the phone, kept in a JSON file until the API has them, so
/// plays made offline (#1429) are sent later with their real `played_at`.
public actor PendingPlayQueue {
    public struct FlushResult: Equatable, Sendable {
        public let sent: Int
        public let dropped: Int
        public let remaining: Int

        public init(sent: Int, dropped: Int, remaining: Int) {
            self.sent = sent
            self.dropped = dropped
            self.remaining = remaining
        }
    }

    /// A phone that never reaches the server should not grow this forever.
    public static let maxPending = 500

    private let fileURL: URL
    private var flushing = false

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    public func pending() -> [DigitalPlay] {
        guard let data = try? Data(contentsOf: fileURL) else { return [] }
        return (try? Self.decoder.decode([DigitalPlay].self, from: data)) ?? []
    }

    /// Adds a play, once per entry (track, library, start time).
    public func enqueue(_ play: DigitalPlay) {
        var plays = pending().filter { !Self.sameEntry($0, play) }
        plays.append(play)
        save(plays)
    }

    /// Sends pending plays oldest first. Logged and duplicate plays leave the
    /// queue, as do ones the API refuses for good; a network or server failure
    /// stops the flush and keeps the rest for the next attempt.
    public func flush(
        using send: @Sendable (DigitalPlay) async throws -> DigitalPlayResult
    ) async -> FlushResult {
        guard !flushing else { return FlushResult(sent: 0, dropped: 0, remaining: pending().count) }
        flushing = true
        defer { flushing = false }
        var sent = 0
        var dropped = 0
        for play in pending() {
            do {
                _ = try await send(play)
                sent += 1
            } catch {
                guard Self.isPermanent(error) else { break }
                dropped += 1
            }
            save(pending().filter { !Self.sameEntry($0, play) })
        }
        return FlushResult(sent: sent, dropped: dropped, remaining: pending().count)
    }

    /// A 4xx other than a timeout or rate limit: retrying can never succeed.
    static func isPermanent(_ error: Error) -> Bool {
        guard case let APIError.serverError(status, _) = error else { return false }
        return (400 ..< 500).contains(status) && status != 408 && status != 429
    }

    private static func sameEntry(_ a: DigitalPlay, _ b: DigitalPlay) -> Bool {
        a.trackID == b.trackID && a.friendID == b.friendID
            && abs(a.playedAt.timeIntervalSince(b.playedAt)) < 0.001
    }

    private func save(_ plays: [DigitalPlay]) {
        do {
            try FileManager.default.createDirectory(
                at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true
            )
            try Self.encoder.encode(Array(plays.suffix(Self.maxPending))).write(to: fileURL, options: .atomic)
        } catch {
            // A full disk loses the queue's newest state, never playback.
        }
    }

    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .millisecondsSince1970
        return encoder
    }()

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        return decoder
    }()
}
