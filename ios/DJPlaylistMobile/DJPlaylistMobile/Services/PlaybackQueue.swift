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
    /// The batch being prepared right now: out of `pending`, not yet in `entries`.
    private(set) var preparing: [Track] = []
    /// Tracks the Autoplay setting fetched, so the queue shows them apart from what was queued (#1502).
    private(set) var autoplayIDs: Set<String> = []

    var current: QueueEntry? { entries.indices.contains(currentIndex) ? entries[currentIndex] : nil }
    var isEmpty: Bool { entries.isEmpty }
    var entryIDs: [String] { entries.map(\.track.id) }
    var hasNext: Bool { currentIndex + 1 < entries.count || !preparing.isEmpty || !pending.isEmpty }
    var itemsAhead: Int { entries.count - currentIndex - 1 }
    /// Whether the look-ahead has room for more prepared entries.
    var needsMoreEntries: Bool { itemsAhead < Self.lookAheadCount }
    /// Entries from the current one on; what the player should hold.
    var remainingEntries: [QueueEntry] { Array(entries[currentIndex...]) }
    /// Prepared and pending tracks, in play order.
    var allTracks: [Track] { entries.map(\.track) + preparing + pending }

    mutating func reset() {
        entries = []
        pending = []
        preparing = []
        autoplayIDs = []
        currentIndex = 0
    }

    mutating func setPending(_ tracks: [Track]) {
        pending = tracks
        preparing = []
        autoplayIDs = []
    }

    /// Remembers that these tracks came from Autoplay, not from the person.
    mutating func markAutoplay(_ tracks: [Track]) {
        autoplayIDs.formUnion(tracks.map(\.id))
    }

    /// Puts the prepared entries after the current one back in front of the pending
    /// tracks, so they can be reordered and prepared again.
    private mutating func demoteAhead() {
        guard currentIndex + 1 < entries.count else { return }
        let ahead = entries[(currentIndex + 1)...].map(\.track)
        entries.removeSubrange((currentIndex + 1)...)
        pending = ahead + pending
    }

    /// Queues `tracks` right after the current one, ahead of everything already
    /// upcoming. Tracks already in the queue stay where they are. False when nothing was new.
    @discardableResult
    mutating func insertNext(_ tracks: [Track]) -> Bool {
        let fresh = newTracks(from: tracks)
        guard !fresh.isEmpty else { return false }
        demoteAhead()
        pending = fresh + pending
        return true
    }

    /// Moves the upcoming track at `from` so it ends up at `to` (both positions in
    /// `allTracks`, past the current one). False when either is not upcoming.
    @discardableResult
    mutating func move(from: Int, to: Int) -> Bool {
        let total = allTracks.count
        guard from > currentIndex, to > currentIndex, from < total, to < total, from != to else { return false }
        if from < entries.count, to < entries.count {
            entries.insert(entries.remove(at: from), at: to)
            return true
        }
        // A pending track is involved, and prepared entries can only be a prefix: the
        // ones ahead go back to pending and are prepared again in the new order.
        demoteAhead()
        let offset = currentIndex + 1
        pending.insert(pending.remove(at: from - offset), at: to - offset)
        return true
    }

    /// Shuffles everything after the current track.
    mutating func shuffleAhead() {
        demoteAhead()
        pending.shuffle()
    }

    mutating func appendPending(_ tracks: [Track]) {
        pending.append(contentsOf: tracks)
    }

    /// Removes and returns the next look-ahead batch of pending tracks.
    mutating func takePendingBatch() -> [Track] {
        let batch = Array(pending.prefix(Self.lookAheadCount))
        pending.removeFirst(batch.count)
        preparing = batch
        return batch
    }

    /// Gives an unfinished batch back to the front of `pending`, before an edit.
    mutating func cancelPreparation() {
        pending = preparing + pending
        preparing = []
    }

    /// Pending tracks not already queued or pending.
    func newTracks(from tracks: [Track]) -> [Track] {
        let known = Set(allTracks.map(\.id))
        return tracks.filter { !known.contains($0.id) }
    }

    mutating func replace(with newEntries: [QueueEntry], startAt startIndex: Int) {
        entries = newEntries
        currentIndex = startIndex
    }

    mutating func append(_ newEntries: [QueueEntry]) {
        preparing = []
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
