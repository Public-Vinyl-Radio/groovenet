import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class PlaybackQueueTests: XCTestCase {
    private func track(_ id: String, duration: String? = "3:00") -> Track {
        Track(
            trackID: id, friendID: 1, releaseID: "1", position: "A1",
            title: "T\(id)", artist: "A", albumName: "Album", physicalIdentifier: nil,
            duration: duration, albumThumbnailURL: nil, localAudioURL: "audio/\(id).m4a", bpm: nil,
            embedding: nil, key: nil, genreTags: []
        )
    }

    private func entry(_ id: String) -> QueueEntry {
        QueueEntry(track: track(id), playbackURL: URL(string: "https://example.test/\(id).m4a")!)
    }

    private func queue(_ ids: [String], at index: Int = 0, pending: [String] = []) -> PlaybackQueue {
        var queue = PlaybackQueue()
        queue.replace(with: ids.map(entry), startAt: index)
        queue.setPending(pending.map { track($0) })
        return queue
    }

    func testReplaceSetsCurrent() {
        let queue = queue(["a", "b", "c"], at: 1)
        XCTAssertEqual(queue.current?.id, queue.entries[1].id)
        XCTAssertEqual(queue.entryIDs, queue.entries.map(\.id))
        XCTAssertEqual(queue.remainingEntries.count, 2)
    }

    func testEmptyQueueHasNoCurrent() {
        let queue = PlaybackQueue()
        XCTAssertNil(queue.current)
        XCTAssertTrue(queue.isEmpty)
        XCTAssertFalse(queue.hasNext)
    }

    func testAdvanceStopsAtEnd() {
        var queue = queue(["a", "b"])
        XCTAssertTrue(queue.advance())
        XCTAssertEqual(queue.currentIndex, 1)
        XCTAssertFalse(queue.advance())
        XCTAssertEqual(queue.currentIndex, 1)
    }

    func testStepBackStopsAtStart() {
        var queue = queue(["a", "b"], at: 1)
        XCTAssertTrue(queue.stepBack())
        XCTAssertFalse(queue.stepBack())
        XCTAssertEqual(queue.currentIndex, 0)
    }

    func testJumpRejectsCurrentAndOutOfRange() {
        var queue = queue(["a", "b", "c"])
        XCTAssertFalse(queue.jump(to: 0))
        XCTAssertFalse(queue.jump(to: -1))
        XCTAssertFalse(queue.jump(to: 3))
        XCTAssertTrue(queue.jump(to: 2))
        XCTAssertEqual(queue.currentIndex, 2)
    }

    func testHasNextCountsPending() {
        XCTAssertFalse(queue(["a"]).hasNext)
        XCTAssertTrue(queue(["a"], pending: ["b"]).hasNext)
        XCTAssertTrue(queue(["a", "b"]).hasNext)
    }

    func testAdvancePastPreparedPointsAtIncomingEntry() {
        var queue = queue(["a"], pending: ["b"])
        XCTAssertFalse(queue.advance())
        queue.advancePastPrepared()
        XCTAssertEqual(queue.currentIndex, 1)
        XCTAssertNil(queue.current)
        queue.append([entry("b")])
        XCTAssertEqual(queue.current?.track.id, "b")
    }

    func testTakePendingBatchRespectsLookAhead() {
        var queue = queue(["a"], pending: ["b", "c", "d", "e", "f"])
        XCTAssertEqual(queue.takePendingBatch().map(\.id), ["b", "c", "d"])
        XCTAssertEqual(queue.takePendingBatch().map(\.id), ["e", "f"])
        XCTAssertTrue(queue.takePendingBatch().isEmpty)
    }

    func testNeedsMoreEntriesUntilLookAheadFull() {
        XCTAssertTrue(queue(["a", "b", "c"]).needsMoreEntries)
        XCTAssertFalse(queue(["a", "b", "c", "d"]).needsMoreEntries)
        XCTAssertEqual(queue(["a", "b", "c", "d"]).itemsAhead, 3)
    }

    func testNewTracksSkipsQueuedAndPending() {
        let queue = queue(["a"], pending: ["b"])
        XCTAssertEqual(queue.newTracks(from: ["a", "b", "c"].map { track($0) }).map(\.id), ["c"])
    }

    func testAllTracksPutsPendingLast() {
        XCTAssertEqual(queue(["a", "b"], pending: ["c"]).allTracks.map(\.id), ["a", "b", "c"])
    }

    func testRemovePreparedReturnsItemOffset() {
        var queue = queue(["a", "b", "c"])
        let result = queue.remove(at: 2)
        XCTAssertTrue(result.removed)
        XCTAssertEqual(result.itemOffset, 2)
        XCTAssertEqual(queue.entries.count, 2)
    }

    func testRemovePendingHasNoItemOffset() {
        var queue = queue(["a"], pending: ["b", "c"])
        let result = queue.remove(at: 2)
        XCTAssertTrue(result.removed)
        XCTAssertNil(result.itemOffset)
        XCTAssertEqual(queue.pending.map(\.id), ["b"])
    }

    func testRemoveIgnoresCurrentAndOutOfRange() {
        var queue = queue(["a", "b"], pending: ["c"])
        XCTAssertFalse(queue.remove(at: 0).removed)
        XCTAssertFalse(queue.remove(at: 9).removed)
        XCTAssertEqual(queue.allTracks.count, 3)
    }

    func testResetClearsEverything() {
        var queue = queue(["a", "b"], at: 1, pending: ["c"])
        queue.reset()
        XCTAssertTrue(queue.isEmpty)
        XCTAssertEqual(queue.currentIndex, 0)
        XCTAssertTrue(queue.pending.isEmpty)
    }

    func testAppendPending() {
        var queue = queue(["a"])
        queue.appendPending([track("b")])
        XCTAssertEqual(queue.pending.map(\.id), ["b"])
    }

    func testDurationParsing() {
        XCTAssertEqual(track("a", duration: "6:12").playbackDurationSeconds, 372)
        XCTAssertEqual(track("a", duration: "1:02:03").playbackDurationSeconds, 3723)
        XCTAssertNil(track("a", duration: "12").playbackDurationSeconds)
        XCTAssertNil(track("a", duration: nil).playbackDurationSeconds)
    }

    // MARK: Editing (#1543)

    private func ids(_ queue: PlaybackQueue) -> [String] { queue.allTracks.map(\.trackID) }

    func testInsertNextGoesBeforeEverythingUpcoming() {
        var queue = queue(["a", "b", "c"], pending: ["p"])
        XCTAssertTrue(queue.insertNext([track("n1"), track("n2")]))
        XCTAssertEqual(ids(queue), ["a", "n1", "n2", "b", "c", "p"])
        XCTAssertEqual(queue.entries.map(\.track.trackID), ["a"], "prepared entries after the current one go back to pending")
        XCTAssertEqual(queue.currentIndex, 0)
    }

    func testInsertNextSkipsTracksAlreadyQueued() {
        var queue = queue(["a", "b"], pending: ["p"])
        XCTAssertFalse(queue.insertNext([track("b"), track("p")]))
        XCTAssertEqual(ids(queue), ["a", "b", "p"])
        XCTAssertEqual(queue.entries.count, 2, "nothing changed, nothing demoted")
    }

    func testMoveWithinPreparedEntries() {
        var queue = queue(["a", "b", "c", "d"])
        XCTAssertTrue(queue.move(from: 1, to: 3))
        XCTAssertEqual(ids(queue), ["a", "c", "d", "b"])
        XCTAssertEqual(queue.entries.count, 4, "still prepared")
    }

    func testMoveInvolvingAPendingTrackDemotesTheEntriesAhead() {
        var queue = queue(["a", "b", "c"], pending: ["p", "q"])
        XCTAssertTrue(queue.move(from: 4, to: 1))
        XCTAssertEqual(ids(queue), ["a", "q", "b", "c", "p"])
        XCTAssertEqual(queue.entries.map(\.track.trackID), ["a"])
    }

    func testMoveRejectsTheCurrentTrackAndBadPositions() {
        var queue = queue(["a", "b", "c"], at: 1, pending: ["p"])
        XCTAssertFalse(queue.move(from: 1, to: 2), "the current track stays")
        XCTAssertFalse(queue.move(from: 2, to: 0), "nothing moves onto played tracks")
        XCTAssertFalse(queue.move(from: 2, to: 9))
        XCTAssertFalse(queue.move(from: 9, to: 2))
        XCTAssertFalse(queue.move(from: 2, to: 2))
        XCTAssertEqual(ids(queue), ["a", "b", "c", "p"])
    }

    func testShuffleKeepsThePlayedAndCurrentTracks() {
        var queue = queue(["a", "b", "c", "d"], at: 1, pending: ["p", "q"])
        queue.shuffleAhead()
        XCTAssertEqual(Array(ids(queue).prefix(2)), ["a", "b"])
        XCTAssertEqual(Set(ids(queue)), ["a", "b", "c", "d", "p", "q"])
        XCTAssertEqual(queue.entries.map(\.track.trackID), ["a", "b"])
    }

    func testABatchBeingPreparedIsPartOfTheQueueAndCanBeHandedBack() {
        var queue = queue(["a"], pending: ["p", "q", "r", "s"])
        let batch = queue.takePendingBatch()
        XCTAssertEqual(batch.map(\.trackID), ["p", "q", "r"])
        XCTAssertEqual(ids(queue), ["a", "p", "q", "r", "s"], "positions hold while it prepares")
        XCTAssertTrue(queue.hasNext)
        XCTAssertEqual(queue.newTracks(from: [track("p"), track("z")]).map(\.trackID), ["z"])

        queue.cancelPreparation()
        XCTAssertEqual(queue.pending.map(\.trackID), ["p", "q", "r", "s"])
        XCTAssertTrue(queue.preparing.isEmpty)

        _ = queue.takePendingBatch()
        queue.append([entry("p")])
        XCTAssertTrue(queue.preparing.isEmpty, "a finished batch is no longer in flight")
    }

    func testAutoplayMarksLastUntilTheQueueIsReplaced() {
        var queue = queue(["a"])
        queue.markAutoplay([track("x"), track("y")])
        XCTAssertEqual(queue.autoplayIDs, ["x", "y"])
        queue.setPending([track("p")])
        XCTAssertTrue(queue.autoplayIDs.isEmpty)
        queue.markAutoplay([track("x")])
        queue.reset()
        XCTAssertTrue(queue.autoplayIDs.isEmpty)
    }
}
