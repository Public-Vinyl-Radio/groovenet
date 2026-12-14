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
}
