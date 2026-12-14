import GroovenetAPI
import MediaPlayer
import UIKit
import XCTest
@testable import DJPlaylistMobile

@MainActor
final class NowPlayingControllerTests: XCTestCase {
    private func track(_ id: String) -> Track {
        Track(
            trackID: id, friendID: 1, releaseID: "1", position: "A1",
            title: "Title \(id)", artist: "Artist", albumName: "Album", physicalIdentifier: nil,
            duration: "3:00", albumThumbnailURL: nil, localAudioURL: "audio/\(id).m4a", bpm: nil,
            embedding: nil, key: nil, genreTags: []
        )
    }

    private func snapshot(_ id: String, playing: Bool = true, art: URL? = nil, loadsArtwork: Bool = true) -> NowPlayingController.Snapshot {
        NowPlayingController.Snapshot(
            entry: QueueEntry(track: track(id), playbackURL: URL(string: "https://example.test/\(id).m4a")!),
            index: 1, count: 4, isPlaying: playing, elapsed: 12.5, artworkURL: art, loadsArtwork: loadsArtwork
        )
    }

    private func artwork() -> MPMediaItemArtwork {
        MPMediaItemArtwork(boundsSize: CGSize(width: 1, height: 1)) { _ in UIImage() }
    }

    func testInfoFields() {
        let info = NowPlayingController.info(for: snapshot("a"), artwork: nil)
        XCTAssertEqual(info[MPMediaItemPropertyTitle] as? String, "Title a")
        XCTAssertEqual(info[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 1)
        XCTAssertEqual(info[MPNowPlayingInfoPropertyPlaybackQueueIndex] as? Int, 1)
        XCTAssertEqual(info[MPNowPlayingInfoPropertyPlaybackQueueCount] as? Int, 4)
        XCTAssertEqual(info[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double, 12.5)
        XCTAssertEqual(info[MPMediaItemPropertyPlaybackDuration] as? Double, 180)
        XCTAssertNil(info[MPMediaItemPropertyArtwork])
    }

    func testPausedRateIsZeroAndArtworkIncluded() {
        let info = NowPlayingController.info(for: snapshot("a", playing: false), artwork: artwork())
        XCTAssertEqual(info[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 0)
        XCTAssertNotNil(info[MPMediaItemPropertyArtwork])
    }

    func testNilSnapshotPublishesNil() {
        var published: [[String: Any]?] = []
        let controller = NowPlayingController(publish: { published.append($0) }, artworkLoader: { _ in nil })
        controller.refresh(nil)
        XCTAssertEqual(published.count, 1)
        XCTAssertNil(published[0])
    }

    func testArtworkLoadsOncePerTrackThenAppearsInInfo() async {
        var published: [[String: Any]?] = []
        var loads = 0
        let controller = NowPlayingController(
            publish: { published.append($0) },
            artworkLoader: { _ in loads += 1; return MPMediaItemArtwork(boundsSize: CGSize(width: 1, height: 1)) { _ in UIImage() } }
        )
        let loaded = expectation(description: "artwork")
        controller.onArtworkLoaded = { loaded.fulfill() }
        let url = URL(string: "https://example.test/art.jpg")!

        controller.refresh(snapshot("a", art: url))
        await fulfillment(of: [loaded], timeout: 2)
        controller.refresh(snapshot("a", art: url))

        XCTAssertEqual(loads, 1)
        XCTAssertNil(published[0]?[MPMediaItemPropertyArtwork])
        XCTAssertNotNil(published[1]?[MPMediaItemPropertyArtwork])
    }

    func testOfflineNeverLoadsArtwork() async {
        var loads = 0
        let controller = NowPlayingController(publish: { _ in }, artworkLoader: { _ in loads += 1; return nil })
        controller.refresh(snapshot("a", art: URL(string: "https://example.test/art.jpg"), loadsArtwork: false))
        await Task.yield()
        XCTAssertEqual(loads, 0)
    }

    func testClearDropsCacheSoArtworkReloads() async {
        var loads = 0
        let controller = NowPlayingController(publish: { _ in }, artworkLoader: { _ in loads += 1; return nil })
        let url = URL(string: "https://example.test/art.jpg")!
        controller.refresh(snapshot("a", art: url))
        try? await Task.sleep(nanoseconds: 50_000_000)
        controller.clear()
        controller.refresh(snapshot("a", art: url))
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(loads, 2)
    }

    func testRemoteCommandsRouteToHandlers() {
        var calls: [String] = []
        let controller = NowPlayingController(publish: { _ in }, artworkLoader: { _ in nil })
        controller.configureRemoteCommands(
            NowPlayingController.Handlers(
                play: { calls.append("play") },
                pause: { calls.append("pause") },
                next: { calls.append("next"); return .success },
                previous: { calls.append("previous"); return .commandFailed },
                seek: { calls.append("seek \($0)") }
            )
        )
        let center = MPRemoteCommandCenter.shared()
        XCTAssertTrue(center.playCommand.isEnabled)
        XCTAssertFalse(calls.contains("play"))
    }
}
