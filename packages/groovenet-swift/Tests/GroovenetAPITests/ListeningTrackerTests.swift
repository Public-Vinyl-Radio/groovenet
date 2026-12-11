import Foundation
import GroovenetAPI
import XCTest

final class ListeningTrackerTests: XCTestCase {
    private let track = ListenedTrack(trackID: "t1", friendID: 7, releaseID: "42")
    private let start = Date(timeIntervalSince1970: 1_797_000_000)

    private func play(
        _ tracker: inout ListeningTracker,
        _ positions: ClosedRange<Int>,
        track: ListenedTrack? = nil,
        duration: Double? = 200,
        playing: Bool = true
    ) -> [ListenedPlay] {
        positions.compactMap {
            tracker.update(track: track ?? self.track, position: Double($0), duration: duration, playing: playing)
        }
    }

    func testLogsOnceAtHalfDatedWhenTheEntryStarted() {
        let start = start
        var tracker = ListeningTracker(now: { start })
        XCTAssertEqual(play(&tracker, 0 ... 150), [
            ListenedPlay(trackID: "t1", friendID: 7, releaseID: "42", playedAt: start),
        ])
    }

    func testPausesAndSeeksDoNotCount() {
        var tracker = ListeningTracker()
        XCTAssertTrue(play(&tracker, 0 ... 50).isEmpty)
        XCTAssertTrue(play(&tracker, 51 ... 150, playing: false).isEmpty)
        XCTAssertTrue(play(&tracker, 180 ... 199).isEmpty)
    }

    func testAShortTrackNeverCountsAndAnUnknownDurationNeeds240() {
        var tracker = ListeningTracker()
        XCTAssertTrue(play(&tracker, 0 ... 25, duration: 25).isEmpty)
        var unknown = ListeningTracker()
        XCTAssertTrue(play(&unknown, 0 ... 239, duration: .nan).isEmpty)
        XCTAssertEqual(play(&unknown, 240 ... 240, duration: 0).count, 1)
    }

    func testAReplayFromTheTopIsASecondPlay() {
        var tracker = ListeningTracker()
        XCTAssertEqual(play(&tracker, 0 ... 120).count, 1)
        XCTAssertTrue(play(&tracker, 0 ... 99).isEmpty)
        XCTAssertEqual(play(&tracker, 100 ... 100).count, 1)
    }

    func testANewTrackIsANewEntryAndAnEmptyQueueForgets() {
        var tracker = ListeningTracker()
        XCTAssertTrue(play(&tracker, 0 ... 60).isEmpty)
        let other = ListenedTrack(trackID: "t2", friendID: 7, releaseID: "43")
        XCTAssertEqual(play(&tracker, 0 ... 100, track: other).map(\.trackID), ["t2"])
        XCTAssertNil(tracker.update(track: nil, position: 0, duration: nil, playing: false))
    }

    func testATrackWithoutLibraryOrReleaseIsNeverLogged() {
        var tracker = ListeningTracker()
        XCTAssertTrue(play(&tracker, 0 ... 150, track: ListenedTrack(trackID: "x", friendID: nil, releaseID: "1")).isEmpty)
        XCTAssertTrue(play(&tracker, 0 ... 150, track: ListenedTrack(trackID: "y", friendID: 7, releaseID: nil)).isEmpty)
    }

    func testBuildsFromAnAPITrack() throws {
        let data = Data(#"{"track_id":"t9","friend_id":7,"release_id":"42"}"#.utf8)
        let track = try JSONDecoder().decode(Track.self, from: data)
        XCTAssertEqual(ListenedTrack(track), ListenedTrack(trackID: "t9", friendID: 7, releaseID: "42"))
    }
}
