import GroovenetAPI
import Foundation

struct QueueEntry: Identifiable {
    let track: Track
    let playbackURL: URL

    var id: String { track.id }
}

/// The ordered entries that are ready to play, the index of the current one,
/// and the tracks still waiting to be prepared (look-ahead). A plain value
/// type with no AVFoundation dependency, so the queue rules are unit tested
/// without a player (#1485).
struct PlaybackQueue {
    static let lookAheadCount = 3

    private(set) var entries: [QueueEntry] = []
    private(set) var currentIndex = 0
    private(set) var pending: [Track] = []

    var current: QueueEntry? { entries.indices.contains(currentIndex) ? entries[currentIndex] : nil }
    var isEmpty: Bool { entries.isEmpty }
    var entryIDs: [String] { entries.map(\.track.id) }
    var hasNext: Bool { currentIndex + 1 < entries.count || !pending.isEmpty }
    var itemsAhead: Int { entries.count - currentIndex - 1 }
    /// Whether the look-ahead has room for more prepared entries.
    var needsMoreEntries: Bool { itemsAhead < Self.lookAheadCount }
    /// Entries from the current one on; what the player should hold.
    var remainingEntries: [QueueEntry] { Array(entries[currentIndex...]) }
    /// Prepared and pending tracks, in play order.
    var allTracks: [Track] { entries.map(\.track) + pending }

    mutating func reset() {
        entries = []
        pending = []
        currentIndex = 0
    }

    mutating func setPending(_ tracks: [Track]) {
        pending = tracks
    }

    mutating func appendPending(_ tracks: [Track]) {
        pending.append(contentsOf: tracks)
    }

    /// Removes and returns the next look-ahead batch of pending tracks.
    mutating func takePendingBatch() -> [Track] {
        let batch = Array(pending.prefix(Self.lookAheadCount))
        pending.removeFirst(batch.count)
        return batch
    }

    /// Pending tracks not already queued or pending.
    func newTracks(from tracks: [Track]) -> [Track] {
        let known = Set(entryIDs + pending.map(\.id))
        return tracks.filter { !known.contains($0.id) }
    }

    mutating func replace(with newEntries: [QueueEntry], startAt startIndex: Int) {
        entries = newEntries
        currentIndex = startIndex
    }

    mutating func append(_ newEntries: [QueueEntry]) {
        entries.append(contentsOf: newEntries)
    }

    /// Moves to `index`; false when it is out of range or already current.
    mutating func jump(to index: Int) -> Bool {
        guard index >= 0, index < entries.count, index != currentIndex else { return false }
        currentIndex = index
        return true
    }

    /// Steps to the next prepared entry; false when there is none.
    mutating func advance() -> Bool {
        guard currentIndex + 1 < entries.count else { return false }
        currentIndex += 1
        return true
    }

    /// Steps past the prepared entries while the next batch is still being
    /// prepared, so the index points at the entry that is about to arrive.
    mutating func advancePastPrepared() {
        currentIndex += 1
    }

    /// Steps back one entry; false at the start.
    mutating func stepBack() -> Bool {
        guard currentIndex > 0 else { return false }
        currentIndex -= 1
        return true
    }

    /// Removes an upcoming entry or pending track by its position in
    /// `allTracks`. Returns the removed prepared entry's offset from the
    /// current one so the player item can be dropped, or nil for a pending
    /// track. `removed` is false when nothing was removed.
    mutating func remove(at index: Int) -> (removed: Bool, itemOffset: Int?) {
        guard index > currentIndex else { return (false, nil) }
        if index < entries.count {
            let offset = index - currentIndex
            entries.remove(at: index)
            return (true, offset)
        }
        let pendingIndex = index - entries.count
        guard pending.indices.contains(pendingIndex) else { return (false, nil) }
        pending.remove(at: pendingIndex)
        return (true, nil)
    }
}

extension Track {
    /// Duration for the progress bar and Now Playing, from the analysed
    /// seconds when present, else the displayed `m:ss` / `h:mm:ss` text.
    var playbackDurationSeconds: Double? {
        if let seconds = durationSeconds, seconds > 0 {
            return seconds
        }
        guard let duration = displayDuration else { return nil }
        let components = duration.split(separator: ":").map { Int($0) ?? 0 }
        if components.count == 2 {
            return Double((components[0] * 60) + components[1])
        }
        if components.count == 3 {
            return Double((components[0] * 3600) + (components[1] * 60) + components[2])
        }
        return nil
    }
}
