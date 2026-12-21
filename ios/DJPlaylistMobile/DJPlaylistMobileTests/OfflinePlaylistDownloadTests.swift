import AVFoundation
import Combine
import Foundation
import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

@MainActor
final class OfflinePlaylistDownloadTests: XCTestCase {
    func testRemovingASavedCopyPreservesTheActiveQueueAndSharedAudioAcrossRelaunch() async throws {
        let fixture = try Fixture(filenames: ["shared.wav", "unique.wav"], saveSnapshot: false)
        let first = try JSONDecoder().decode(Playlist.self, from: Data(#"{"id":12,"name":"Original"}"#.utf8))
        let second = try JSONDecoder().decode(Playlist.self, from: Data(#"{"id":13,"name":"Second"}"#.utf8))
        let serverURL = fixture.playlist.serverURL
        let store = fixture.makeStore()
        _ = store.reconcile([])
        try store.save(first, tracks: fixture.playlist.tracks, serverURL: serverURL)
        let audio = try fixture.playableAudio()
        for task in fixture.tasks { try fixture.complete(task, in: store, audio: audio) }
        try store.save(second, tracks: [fixture.playlist.tracks[0]], serverURL: serverURL)
        XCTAssertEqual(fixture.tasks.count, 2)

        let entries = try fixture.playlist.tracks.map { track in
            (track, try XCTUnwrap(store.localAudioURL(for: track, in: fixture.playlist)))
        }
        let player = AudioPlayerService(onPlaybackFilesChanged: store.playbackQueueChanged)
        try player.playDownloadedTracks(entries)
        try store.remove(fixture.playlist)
        XCTAssertEqual(player.queueTracks, fixture.playlist.tracks)
        XCTAssertEqual(player.currentTrack, entries[0].0)
        XCTAssertTrue(FileManager.default.fileExists(atPath: entries[1].1.path))
        player.skipToNext()
        XCTAssertEqual(player.currentTrack, entries[1].0)
        let advanced = expectation(description: "The unpinned track keeps playing")
        let progress = player.progress.$elapsedTime.first(where: { $0 > 0.25 }).sink { _ in
            advanced.fulfill()
        }
        await fulfillment(of: [advanced], timeout: 5)
        progress.cancel()
        player.stop()
        XCTAssertFalse(FileManager.default.fileExists(atPath: entries[1].1.path))

        let reopened = fixture.makeStore()
        _ = reopened.reconcile([])
        let saved = reopened.savedPlaylists(serverURL: serverURL)
        XCTAssertEqual(saved.map(\.id), [second.id])
        let remaining = try XCTUnwrap(saved.first)
        let shared = try XCTUnwrap(reopened.localAudioURL(for: remaining.tracks[0], in: remaining))
        XCTAssertEqual(shared, entries[0].1)
        try player.playDownloadedTracks([(remaining.tracks[0], shared)])
        XCTAssertEqual(player.currentTrack, remaining.tracks[0])
        player.stop()
    }

    func testAPlaylistWithUnavailableEntriesIsNotKeptOffline() throws {
        let fixture = try Fixture(filenames: ["keep.m4a"], saveSnapshot: false)
        let playlist = try JSONDecoder().decode(Playlist.self, from: Data(#"{"id":12,"name":"Argentina"}"#.utf8))
        let bare = try JSONDecoder().decode(Track.self, from: Data(#"{"track_id":"34956911-A1","friend_id":6}"#.utf8))
        let store = fixture.makeStore()
        _ = store.reconcile([])

        XCTAssertThrowsError(
            try store.save(playlist, tracks: fixture.playlist.tracks + [bare], serverURL: fixture.playlist.serverURL)
        ) { error in
            XCTAssertEqual(error as? OfflineSaveError, .unavailableTracks(1))
            XCTAssertEqual(error.localizedDescription, "1 track in this playlist could not be loaded. Try again in a moment.")
        }
        XCTAssertEqual(OfflineSaveError.unavailableTracks(3).errorDescription, "3 tracks in this playlist could not be loaded. Try again in a moment.")
        XCTAssertTrue(store.savedPlaylists(serverURL: fixture.playlist.serverURL).isEmpty)
        XCTAssertTrue(fixture.tasks.isEmpty)
    }

    func testRemovingDuringInitialDownloadRejectsOldCallbacksAfterRepinning() throws {
        let fixture = try Fixture(filenames: ["keep.m4a"], saveSnapshot: false)
        let playlist = try JSONDecoder().decode(Playlist.self, from: Data(#"{"id":12,"name":"Original"}"#.utf8))
        let store = fixture.makeStore()
        _ = store.reconcile([])
        try store.save(playlist, tracks: fixture.playlist.tracks, serverURL: fixture.playlist.serverURL)
        let oldTask = try XCTUnwrap(fixture.tasks.last)
        let journal = fixture.directory.appendingPathComponent("pending-audio.json")
        let staleJournal = try Data(contentsOf: journal)
        try store.remove(fixture.playlist)
        XCTAssertEqual(fixture.cancelledTransfers.count, 1)

        try staleJournal.write(to: journal)
        let reopened = fixture.makeStore()
        XCTAssertTrue(reopened.reconcile([oldTask]).isEmpty)
        XCTAssertNil(reopened.latestCopy(of: fixture.playlist))
        try reopened.save(playlist, tracks: fixture.playlist.tracks, serverURL: fixture.playlist.serverURL)
        let newTask = try XCTUnwrap(fixture.tasks.last)
        XCTAssertNotEqual(oldTask.key, newTask.key)
        try fixture.complete(oldTask, in: reopened)
        XCTAssertNil(reopened.localAudioURL(for: fixture.playlist.tracks[0], in: fixture.playlist))
        try fixture.complete(newTask, in: reopened)
        XCTAssertNotNil(reopened.localAudioURL(for: fixture.playlist.tracks[0], in: fixture.playlist))
    }

    func testRelaunchReclaimsAudioDeferredForThePreviousProcessQueue() throws {
        let fixture = try Fixture(filenames: ["keep.m4a"])
        let store = fixture.makeStore()
        _ = store.reconcile([])
        try store.downloadMissingAudio(for: fixture.playlist)
        try fixture.complete(fixture.task(for: "keep.m4a"), in: store)
        let file = try XCTUnwrap(store.localAudioURL(for: fixture.playlist.tracks[0], in: fixture.playlist))
        store.playbackQueueChanged([file])
        try store.remove(fixture.playlist)
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))

        let reopened = fixture.makeStore()
        _ = reopened.reconcile([])
        XCTAssertNil(reopened.latestCopy(of: fixture.playlist))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testRemovingDuringRefreshDownloadInvalidatesTasksAndAStaleJournal() async throws {
        let fixture = try Fixture(filenames: ["keep.m4a"])
        let store = fixture.makeStore()
        _ = store.reconcile([])
        try await store.refresh(fixture.playlist, using: fixture.refreshClient())
        let added = try fixture.task(for: "added.m4a")
        let late = try fixture.task(for: "other.m4a")
        try fixture.complete(added, in: store)
        let journal = fixture.directory.appendingPathComponent("pending-audio.json")
        let interruptedRemovalJournal = try Data(contentsOf: journal)
        let pending = try JSONDecoder().decode(PendingCandidate.self, from: interruptedRemovalJournal)
        let track = try XCTUnwrap(pending.candidate.tracks.first)
        let file = try XCTUnwrap(store.localAudioURL(for: track, in: pending.candidate))

        try store.remove(fixture.playlist)
        XCTAssertEqual(fixture.cancelledTransfers, [pending.id])
        XCTAssertNil(store.progress(for: fixture.playlist))
        XCTAssertFalse(store.isBusy)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: journal.path))
        try fixture.complete(late, in: store)
        XCTAssertNil(store.localAudioURL(for: pending.candidate.tracks[2], in: pending.candidate))

        // A process can exit after writing the index and before deleting the transfer journal.
        try interruptedRemovalJournal.write(to: journal)
        let reopened = fixture.makeStore()
        try fixture.complete(late, in: reopened)
        XCTAssertTrue(reopened.reconcile([late]).isEmpty)
        XCTAssertTrue(reopened.savedPlaylists(serverURL: fixture.playlist.serverURL).isEmpty)
        XCTAssertNil(reopened.localAudioURL(for: pending.candidate.tracks[2], in: pending.candidate))
    }

    func testOtherPlaylistsRefreshRetainsSharedAudioDuringRemoval() async throws {
        let fixture = try Fixture(filenames: ["added.m4a"])
        let second = SavedPlaylist(id: 13, name: "Second", serverURL: fixture.playlist.serverURL, tracks: [])
        _ = try fixture.snapshots.save(second)
        let store = fixture.makeStore()
        _ = store.reconcile([])
        try store.downloadMissingAudio(for: fixture.playlist)
        try fixture.complete(fixture.task(for: "added.m4a"), in: store)
        let shared = try XCTUnwrap(store.localAudioURL(for: fixture.playlist.tracks[0], in: fixture.playlist))
        try await store.refresh(second, using: fixture.refreshClient())

        try store.remove(fixture.playlist)
        XCTAssertTrue(fixture.cancelledTransfers.isEmpty)
        XCTAssertTrue(FileManager.default.fileExists(atPath: shared.path))
        try fixture.complete(fixture.task(for: "other.m4a"), in: store)
        let refreshed = try XCTUnwrap(store.latestCopy(of: second))
        XCTAssertEqual(store.localAudioURL(for: refreshed.tracks[1], in: refreshed), shared)
        XCTAssertNil(store.latestCopy(of: fixture.playlist))
    }

    func testRemovingWhileForegroundRefreshFetchesMetadataSkipsALateResponse() async throws {
        try await checkRemovalDuringMetadataFetch(response: "success")
    }

    func testRemovingWhileForegroundRefreshFetchesMetadataSkipsALateNetworkError() async throws {
        try await checkRemovalDuringMetadataFetch(response: "networkError")
    }

    private func checkRemovalDuringMetadataFetch(response: String) async throws {
        let fixture = try Fixture(filenames: ["keep.m4a"])
        let second = SavedPlaylist(id: 13, name: "Second", serverURL: fixture.playlist.serverURL, tracks: [])
        _ = try fixture.snapshots.save(second)
        let store = fixture.makeStore()
        _ = store.reconcile([])
        let fetching = expectation(forNotification: RefreshProtocol.fetching, object: nil)
        let finished = expectation(description: "Foreground refresh finished")
        Task {
            await store.refreshPinnedPlaylists(serverURL: fixture.playlist.serverURL,
                                               using: fixture.refreshClient(delayedResponse: response))
            finished.fulfill()
        }
        await fulfillment(of: [fetching], timeout: 5)
        XCTAssertEqual(store.progress(for: fixture.playlist), 0)
        try store.remove(fixture.playlist)
        XCTAssertFalse(store.isBusy)

        let downloading = expectation(description: "Only the remaining playlist queues downloads")
        downloading.expectedFulfillmentCount = 2
        fixture.onEnqueue = { downloading.fulfill() }
        RefreshProtocol.allowResponse.signal()
        await fulfillment(of: [downloading], timeout: 5)
        for task in fixture.tasks { try fixture.complete(task, in: store) }
        await fulfillment(of: [finished], timeout: 5)
        XCTAssertEqual(fixture.tasks.count, 2)
        XCTAssertNil(store.latestCopy(of: fixture.playlist))
        XCTAssertEqual(store.latestCopy(of: second)?.tracks.map(\.trackID), ["other", "added"])
    }

    private struct PendingCandidate: Decodable {
        let id: UUID
        let candidate: SavedPlaylist
    }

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

    func testForegroundRefreshWaitsForReconciliationAndUpdatesPinnedPlaylistsInOrder() async throws {
        let fixture = try Fixture(filenames: ["other.m4a", "keep.m4a", "removed.m4a"])
        let missing = SavedPlaylist(id: 11, name: "Missing on server", serverURL: fixture.playlist.serverURL, tracks: [])
        let second = SavedPlaylist(id: 13, name: "Second", serverURL: fixture.playlist.serverURL, tracks: [])
        let elsewhere = SavedPlaylist(id: 14, name: "Elsewhere", serverURL: URL(string: "https://elsewhere.test")!, tracks: [])
        _ = try fixture.snapshots.save(missing)
        _ = try fixture.snapshots.save(second)
        _ = try fixture.snapshots.save(elsewhere)
        let original = fixture.makeStore()
        _ = original.reconcile([])
        try original.downloadMissingAudio(for: fixture.playlist)
        for task in fixture.tasks { try fixture.complete(task, in: original) }
        let previousFile = try XCTUnwrap(original.localAudioURL(for: fixture.playlist.tracks[1], in: fixture.playlist))

        let reopened = fixture.makeStore()
        let starting = expectation(description: "Foreground refresh requested before reconciliation")
        let finished = expectation(description: "Foreground refresh finished")
        Task {
            starting.fulfill()
            await reopened.refreshPinnedPlaylists(serverURL: fixture.playlist.serverURL, using: fixture.refreshClient())
            finished.fulfill()
        }
        await fulfillment(of: [starting], timeout: 5)
        XCTAssertEqual(fixture.tasks.count, 3)

        let downloading = expectation(description: "Only the added track is queued")
        fixture.onEnqueue = { downloading.fulfill() }
        _ = reopened.reconcile([])
        await fulfillment(of: [downloading], timeout: 5)
        let coalesced = expectation(description: "Overlapping foreground event returned")
        Task {
            await reopened.refreshPinnedPlaylists(serverURL: fixture.playlist.serverURL, using: fixture.refreshClient())
            coalesced.fulfill()
        }
        await fulfillment(of: [coalesced], timeout: 5)
        XCTAssertEqual(reopened.latestCopy(of: fixture.playlist), fixture.playlist)
        XCTAssertEqual(reopened.latestCopy(of: second), second)

        try fixture.complete(fixture.task(for: "added.m4a"), in: reopened)
        await fulfillment(of: [finished], timeout: 5)
        let updated = try XCTUnwrap(reopened.latestCopy(of: fixture.playlist))
        XCTAssertEqual(updated.tracks.map(\.trackID), ["added", "keep", "other"])
        XCTAssertEqual(reopened.localAudioURL(for: updated.tracks[1], in: updated), previousFile)
        XCTAssertEqual(reopened.latestCopy(of: missing), missing)
        XCTAssertEqual(reopened.latestCopy(of: second)?.tracks.map(\.trackID), ["other", "added"])
        XCTAssertEqual(reopened.latestCopy(of: elsewhere), elsewhere)
        XCTAssertEqual(fixture.tasks.count, 4)

        await reopened.refreshPinnedPlaylists(serverURL: fixture.playlist.serverURL, using: fixture.refreshClient())
        XCTAssertEqual(fixture.tasks.count, 4)
    }

    func testForegroundRefreshWaitsForActiveOrRestoredManualTransfer() async throws {
        for restoreTransfer in [false, true] {
            let fixture = try Fixture(filenames: ["keep.m4a"])
            let second = SavedPlaylist(id: 13, name: "Second", serverURL: fixture.playlist.serverURL, tracks: [])
            _ = try fixture.snapshots.save(second)
            let original = fixture.makeStore()
            _ = original.reconcile([])
            try await original.refresh(fixture.playlist, using: fixture.refreshClient())

            let store = restoreTransfer ? fixture.makeStore() : original
            if restoreTransfer {
                XCTAssertEqual(store.reconcile(fixture.tasks), Set(fixture.tasks.map(\.id)))
            }
            let starting = expectation(description: "Foreground refresh requested during manual transfer")
            let finished = expectation(description: "Foreground refresh finished after manual transfer")
            Task {
                starting.fulfill()
                await store.refreshPinnedPlaylists(serverURL: fixture.playlist.serverURL, using: fixture.refreshClient())
                finished.fulfill()
            }
            await fulfillment(of: [starting], timeout: 5)
            XCTAssertEqual(store.latestCopy(of: second), second)
            XCTAssertEqual(fixture.tasks.count, 3)

            for task in fixture.tasks { try fixture.complete(task, in: store) }
            await fulfillment(of: [finished], timeout: 5)
            XCTAssertEqual(store.latestCopy(of: fixture.playlist)?.tracks.map(\.trackID), ["added", "keep", "other"])
            XCTAssertEqual(store.latestCopy(of: second)?.tracks.map(\.trackID), ["other", "added"])
            XCTAssertEqual(fixture.tasks.count, 3)
        }
    }

    func testFailedForegroundRefreshPreservesPreviousCopy() async throws {
        let fixture = try Fixture(filenames: ["keep.m4a"])
        let store = fixture.makeStore()
        _ = store.reconcile([])
        try store.downloadMissingAudio(for: fixture.playlist)
        try fixture.complete(fixture.task(for: "keep.m4a"), in: store)
        let previousFile = try XCTUnwrap(store.localAudioURL(for: fixture.playlist.tracks[0], in: fixture.playlist))

        await store.refreshPinnedPlaylists(serverURL: fixture.playlist.serverURL, using: fixture.refreshClient(offline: true))
        XCTAssertEqual(fixture.tasks.count, 1)
        XCTAssertEqual(store.latestCopy(of: fixture.playlist), fixture.playlist)
        XCTAssertNil(store.error(for: fixture.playlist))

        let downloading = expectation(description: "Both new tracks queued")
        downloading.expectedFulfillmentCount = 2
        fixture.onEnqueue = { downloading.fulfill() }
        let finished = expectation(description: "Foreground refresh finished after a failed transfer")
        Task {
            await store.refreshPinnedPlaylists(serverURL: fixture.playlist.serverURL, using: fixture.refreshClient())
            finished.fulfill()
        }
        await fulfillment(of: [downloading], timeout: 5)
        try fixture.complete(fixture.task(for: "added.m4a"), in: store)
        store.didComplete(try fixture.task(for: "other.m4a"), error: URLError(.networkConnectionLost))
        await fulfillment(of: [finished], timeout: 5)
        XCTAssertEqual(store.latestCopy(of: fixture.playlist), fixture.playlist)
        XCTAssertEqual(try fixture.snapshots.load(), [fixture.playlist])
        XCTAssertEqual(try Data(contentsOf: previousFile), Fixture.audio)
    }

    @MainActor
    private final class Fixture {
        nonisolated static let audio = Data("playlist audio".utf8)

        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let snapshots: OfflinePlaylistSnapshots
        let playlist: SavedPlaylist
        private(set) var tasks: [OfflineAudioTask] = []
        private(set) var cancelledTransfers: [UUID] = []
        var onEnqueue: (() -> Void)?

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
            OfflinePlaylistStore(directory: directory, enqueue: { [unowned self] url, key in
                let id = tasks.count + 1
                tasks.append(OfflineAudioTask(id: id, key: key, source: url, fraction: 0))
                onEnqueue?()
                return id
            }, cancel: { [unowned self] in cancelledTransfers.append($0) })
        }

        func task(for filename: String) throws -> OfflineAudioTask {
            let url = DownloadService.audioURL(filename: filename, serverURL: playlist.serverURL)
            return try XCTUnwrap(tasks.first { $0.source == url })
        }

        func complete(_ task: OfflineAudioTask, in store: OfflinePlaylistStore, status: Int = 200,
                      audio: Data = Fixture.audio) throws {
            let temp = directory.appendingPathComponent(UUID().uuidString)
            try audio.write(to: temp)
            defer { try? FileManager.default.removeItem(at: temp) }
            store.didDownload(task, location: temp, status: status)
            store.didComplete(task, error: nil)
        }

        func playableAudio() throws -> Data {
            let url = directory.appendingPathComponent("fixture.wav")
            let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 8_000, channels: 1))
            let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 80_000))
            buffer.frameLength = buffer.frameCapacity
            let samples = try XCTUnwrap(buffer.floatChannelData?[0])
            for index in 0 ..< Int(buffer.frameLength) {
                samples[index] = 0.1 * sin(Float(index) * 2 * .pi * 440 / 8_000)
            }
            let file = try AVAudioFile(forWriting: url, settings: format.settings)
            try file.write(from: buffer)
            file.close()
            return try Data(contentsOf: url)
        }

        func refreshClient(offline: Bool = false, delayedResponse: String? = nil) -> APIClient {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.protocolClasses = [RefreshProtocol.self]
            var query: [URLQueryItem] = []
            if offline { query.append(URLQueryItem(name: "offline", value: "true")) }
            if let delayedResponse { query.append(URLQueryItem(name: "delay", value: delayedResponse)) }
            let url = query.isEmpty ? playlist.serverURL : playlist.serverURL.appending(queryItems: query)
            return APIClient(serverURL: url, session: URLSession(configuration: configuration))
        }
    }
}

private final class RefreshProtocol: URLProtocol {
    static let fetching = Notification.Name("OfflinePlaylistDownloadTests.fetching")
    static let allowResponse = DispatchSemaphore(value: 0)

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url else { return }
        if url.query == "offline=true" {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let content: String
        if url.path == "/api/playlists/12/tracks" {
            if url.query?.hasPrefix("delay=") == true {
                NotificationCenter.default.post(name: Self.fetching, object: nil)
                _ = Self.allowResponse.wait(timeout: .now() + 10)
                if url.query == "delay=networkError" {
                    client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
                    return
                }
            }
            content = """
                {"playlist_name":"Updated","tracks":[
                  {"track_id":"added","local_audio_url":"audio/added.m4a"},
                  {"track_id":"keep","local_audio_url":"audio/keep.m4a"},
                  {"track_id":"other","local_audio_url":"audio/other.m4a"}]}
                """
        } else if url.path == "/api/playlists/13/tracks" {
            content = """
                {"playlist_name":"Second","tracks":[
                  {"track_id":"other","local_audio_url":"audio/other.m4a"},
                  {"track_id":"added","local_audio_url":"audio/added.m4a"}]}
                """
        } else {
            let response = HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(content.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
