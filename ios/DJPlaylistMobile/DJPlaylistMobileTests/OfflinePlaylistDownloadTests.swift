import Foundation
import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

@MainActor
final class OfflinePlaylistDownloadTests: XCTestCase {
    func testReconcilesPendingTasksAndRestoresProgressWithoutStartingDuplicates() throws {
        let fixture = try Fixture(saveSnapshot: false)
        let original = fixture.makeStore()
        XCTAssertTrue(original.reconcile([]).isEmpty)
        let serverPlaylist = try JSONDecoder().decode(Playlist.self, from: Data(#"{"id":12,"name":"Original"}"#.utf8))
        try original.save(serverPlaylist, tracks: fixture.playlist.tracks, serverURL: fixture.playlist.serverURL)

        // Multiple playlist entries can reference the same audio file.
        XCTAssertEqual(fixture.tasks.count, 2)
        let keep = try fixture.task(for: "keep.m4a")
        let added = try fixture.task(for: "added.m4a")
        try fixture.complete(keep, in: original)
        XCTAssertEqual(original.progress(for: fixture.playlist), 0.5)

        let reopened = fixture.makeStore()
        let duplicate = OfflineAudioTask(id: 999, key: added.key, source: added.source, fraction: 0)
        let unrelated = OfflineAudioTask(id: 998, key: added.key, source: keep.source, fraction: 0)
        let running = OfflineAudioTask(id: added.id, key: added.key, source: added.source, fraction: 0.5)
        XCTAssertEqual(reopened.reconcile([keep, unrelated, running, duplicate]), [added.id])
        XCTAssertEqual(reopened.progress(for: fixture.playlist), 0.75)
        XCTAssertNotNil(reopened.localAudioURL(for: fixture.playlist.tracks[0], in: fixture.playlist))
        try reopened.downloadMissingAudio(for: fixture.playlist)
        XCTAssertEqual(fixture.tasks.count, 2)

        try fixture.complete(running, in: reopened)
        XCTAssertNil(reopened.progress(for: fixture.playlist))
        XCTAssertNil(reopened.error(for: fixture.playlist))
        XCTAssertNotNil(reopened.localAudioURL(for: fixture.playlist.tracks[2], in: fixture.playlist))
    }

    func testInterruptedAndFailedDownloadsCanBeRetriedWithoutRedownloadingSavedFiles() throws {
        let fixture = try Fixture()
        let original = fixture.makeStore()
        _ = original.reconcile([])
        try original.downloadMissingAudio(for: fixture.playlist)
        try fixture.complete(fixture.task(for: "keep.m4a"), in: original)

        let reopened = fixture.makeStore()
        _ = reopened.reconcile([])
        XCTAssertNil(reopened.progress(for: fixture.playlist))
        XCTAssertNotNil(reopened.error(for: fixture.playlist))
        try reopened.downloadMissingAudio(for: fixture.playlist)
        XCTAssertEqual(fixture.tasks.count, 3)
        let retry = try XCTUnwrap(fixture.tasks.last)

        try fixture.complete(retry, in: reopened, status: 503)
        XCTAssertNil(reopened.progress(for: fixture.playlist))
        XCTAssertNotNil(reopened.error(for: fixture.playlist))
        XCTAssertNil(reopened.localAudioURL(for: fixture.playlist.tracks[2], in: fixture.playlist))

        try reopened.downloadMissingAudio(for: fixture.playlist)
        XCTAssertEqual(fixture.tasks.count, 4)
        try fixture.complete(XCTUnwrap(fixture.tasks.last), in: reopened)
        XCTAssertNil(reopened.error(for: fixture.playlist))
    }

    func testRefreshKeepsLastPlayableCopyThroughRelaunchAndFailure() async throws {
        let fixture = try Fixture(filenames: ["keep.m4a"])
        let original = fixture.makeStore()
        _ = original.reconcile([])
        try original.downloadMissingAudio(for: fixture.playlist)
        try fixture.complete(fixture.task(for: "keep.m4a"), in: original)
        let previousFile = try XCTUnwrap(original.localAudioURL(for: fixture.playlist.tracks[0], in: fixture.playlist))

        let client = fixture.refreshClient()
        try await original.refresh(fixture.playlist, using: client)
        let added = try fixture.task(for: "added.m4a")
        let other = try fixture.task(for: "other.m4a")
        XCTAssertEqual(original.latestCopy(of: fixture.playlist), fixture.playlist)

        let reopened = fixture.makeStore()
        // The system can deliver downloaded files while task enumeration is still in flight.
        try fixture.complete(added, in: reopened)
        XCTAssertEqual(reopened.reconcile([added, other]), [other.id])
        XCTAssertEqual(reopened.latestCopy(of: fixture.playlist), fixture.playlist)
        reopened.didComplete(other, error: URLError(.networkConnectionLost))
        XCTAssertNotNil(reopened.error(for: fixture.playlist))
        XCTAssertEqual(try fixture.snapshots.load(), [fixture.playlist])
        XCTAssertEqual(try Data(contentsOf: previousFile), Fixture.audio)

        try await reopened.refresh(fixture.playlist, using: client)
        XCTAssertEqual(fixture.tasks.count, 4)
        let retry = try XCTUnwrap(fixture.tasks.last)
        XCTAssertEqual(retry.source, other.source)
        let resumedAgain = fixture.makeStore()
        XCTAssertEqual(resumedAgain.reconcile([retry]), [retry.id])
        try fixture.complete(retry, in: resumedAgain)

        let updated = try XCTUnwrap(resumedAgain.latestCopy(of: fixture.playlist))
        XCTAssertEqual(updated.name, "Updated")
        XCTAssertEqual(updated.tracks.map(\.trackID), ["added", "keep", "other"])
        XCTAssertEqual(resumedAgain.localAudioURL(for: updated.tracks[1], in: updated), previousFile)
        XCTAssertEqual(try fixture.snapshots.load(), [updated])
        XCTAssertNil(resumedAgain.error(for: fixture.playlist))
    }

    @MainActor
    private final class Fixture {
        static let audio = Data("playlist audio".utf8)

        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let snapshots: OfflinePlaylistSnapshots
        let playlist: SavedPlaylist
        private(set) var tasks: [OfflineAudioTask] = []

        init(filenames: [String] = ["keep.m4a", "keep.m4a", "added.m4a"], saveSnapshot: Bool = true) throws {
            snapshots = OfflinePlaylistSnapshots(directory: directory)
            let tracks = try filenames.enumerated().map { index, filename in
                try JSONDecoder().decode(Track.self, from: Data("""
                    {"track_id":"\(index)","local_audio_url":"audio/\(filename)"}
                    """.utf8))
            }
            playlist = SavedPlaylist(id: 12, name: "Original", serverURL: URL(string: "https://groovenet.test")!, tracks: tracks)
            if saveSnapshot { _ = try snapshots.save(playlist) }
        }

        deinit {
            try? FileManager.default.removeItem(at: directory)
        }

        func makeStore() -> OfflinePlaylistStore {
            OfflinePlaylistStore(directory: directory) { [unowned self] url, key in
                let id = tasks.count + 1
                tasks.append(OfflineAudioTask(id: id, key: key, source: url, fraction: 0))
                return id
            }
        }

        func task(for filename: String) throws -> OfflineAudioTask {
            let url = DownloadService.audioURL(filename: filename, serverURL: playlist.serverURL)
            return try XCTUnwrap(tasks.first { $0.source == url })
        }

        func complete(_ task: OfflineAudioTask, in store: OfflinePlaylistStore, status: Int = 200) throws {
            let temp = directory.appendingPathComponent(UUID().uuidString)
            try Self.audio.write(to: temp)
            defer { try? FileManager.default.removeItem(at: temp) }
            store.didDownload(task, location: temp, status: status)
            store.didComplete(task, error: nil)
        }

        func refreshClient() -> APIClient {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.protocolClasses = [RefreshProtocol.self]
            return APIClient(serverURL: playlist.serverURL, session: URLSession(configuration: configuration))
        }
    }
}

private final class RefreshProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url else { return }
        let content: String
        if url.path == "/api/playlists/12/tracks" {
            content = """
                {"playlist_name":"Updated","tracks":[
                  {"track_id":"added","local_audio_url":"audio/added.m4a"},
                  {"track_id":"keep","local_audio_url":"audio/keep.m4a"},
                  {"track_id":"other","local_audio_url":"audio/other.m4a"}]}
                """
        } else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(content.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
