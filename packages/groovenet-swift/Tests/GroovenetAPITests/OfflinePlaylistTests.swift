import Foundation
import GroovenetAPI
import XCTest

final class OfflinePlaylistTests: XCTestCase {
    @MainActor
    func testRemovalPersistsByScopeAndRejectsAStaleRefreshCommit() throws {
        let (directory, store) = try makeStore()
        try writeLegacyIndex(in: directory)
        let copies = try store.load()
        let alias = try XCTUnwrap(URL(string: "https://groovenet.test"))
        let legacy = SavedPlaylist(id: 12, name: "Legacy", serverURL: alias, libraryID: 7, tracks: [])
        XCTAssertEqual(try store.remove(legacy), [copies[0], copies[2]])
        let reopened = OfflinePlaylistSnapshots(directory: directory)
        XCTAssertEqual(try reopened.load(), [copies[0], copies[2]])
        XCTAssertEqual(try reopened.remove(legacy), [copies[0], copies[2]])

        let removed = copies[1]
        let candidate = SavedPlaylist(id: removed.id, name: "Updated", serverURL: removed.serverURL,
                                      libraryID: removed.libraryID, tracks: [])
        XCTAssertThrowsError(try reopened.commitRefresh(candidate, replacing: removed))
        XCTAssertEqual(try reopened.load(), [copies[0], copies[2]])
    }

    @MainActor
    func testReclaimsOnlyUnusedFilesInTheOfflineCacheLayout() throws {
        let (directory, store) = try makeStore()
        try writeLegacyIndex(in: directory)
        let file = try writeLegacyAudio(in: directory)
        let copies = try store.load()
        let manager = FileManager.default
        let track = try XCTUnwrap(copies[1].tracks.first)
        let otherLibraryFile = try XCTUnwrap(store.missingAudio(for: track, in: copies[0])?.destination)
        try manager.createDirectory(at: otherLibraryFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("other library audio".utf8).write(to: otherLibraryFile)
        let unrelated = file.deletingLastPathComponent().appendingPathComponent("manual-download.flac")
        try Data("other download".utf8).write(to: unrelated)
        let link = file.deletingLastPathComponent()
            .appendingPathComponent(String(repeating: "a", count: 64) + ".flac")
        try manager.createSymbolicLink(at: link, withDestinationURL: unrelated)
        let otherFolder = directory.appendingPathComponent("Audio/Other")
        try manager.createDirectory(at: otherFolder, withIntermediateDirectories: true)
        let outOfScope = otherFolder.appendingPathComponent(file.lastPathComponent)
        try Data("other audio".utf8).write(to: outOfScope)
        let linkedScope = otherFolder.deletingLastPathComponent().appendingPathComponent(String(repeating: "b", count: 64))
        try manager.createSymbolicLink(at: linkedScope, withDestinationURL: otherFolder)

        try store.reclaimUnusedAudio(retaining: [])
        XCTAssertTrue(manager.fileExists(atPath: file.path))
        _ = try store.remove(copies[1])
        try store.reclaimUnusedAudio(retaining: [], pending: copies[1])
        XCTAssertTrue(manager.fileExists(atPath: file.path))
        try store.reclaimUnusedAudio(retaining: [file])
        XCTAssertTrue(manager.fileExists(atPath: file.path))
        try store.reclaimUnusedAudio(retaining: [])
        XCTAssertFalse(manager.fileExists(atPath: file.path))
        for retained in [otherLibraryFile, unrelated, link, outOfScope] {
            XCTAssertTrue(manager.fileExists(atPath: retained.path), retained.path)
        }
    }

    @MainActor
    func testLoadsLegacyIndexAndAudioWithServerAndLibraryScoping() throws {
        let (directory, store) = try makeStore()
        try writeLegacyIndex(in: directory)
        let legacyFile = try writeLegacyAudio(in: directory)

        let snapshots = try store.load()
        XCTAssertEqual(snapshots.map(\.libraryID), [nil, 7, 7])
        XCTAssertEqual(store.playlists(on: URL(string: "https://groovenet.test"), from: snapshots).map(\.name), ["Legacy"])
        XCTAssertEqual(store.playlists(on: URL(string: "https://groovenet.test:8443"), from: snapshots).map(\.name), ["Other server"])
        XCTAssertTrue(store.playlists(on: nil, from: snapshots).isEmpty)

        let matching = snapshots[1]
        let track = try XCTUnwrap(matching.tracks.first)
        XCTAssertEqual(store.localAudioURL(for: track, in: matching), legacyFile)
        XCTAssertNil(store.localAudioURL(for: try XCTUnwrap(snapshots[0].tracks.first), in: snapshots[0]))
        XCTAssertNil(store.localAudioURL(for: track, in: snapshots[2]))
    }

    @MainActor
    func testRefreshAppliesServerMembershipAndOrderAndReusesExistingAudio() async throws {
        let (directory, store) = try makeStore()
        try writeLegacyIndex(in: directory)
        let legacyFile = try writeLegacyAudio(in: directory)
        let original = try store.load()
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/playlists/12/tracks":
                return (200, """
                    {"playlist_name":"New order","tracks":[{"track_id":"silent"},{"track_id":"added","friend_id":7},
                     {"track_id":"keep","friend_id":7}]}
                    """)
            case "/api/tracks/added":
                return (200, #"{"track_id":"added","local_audio_url":"audio/added.m4a"}"#)
            case "/api/tracks/keep":
                return (200, #"{"track_id":"keep","local_audio_url":"/api/audio?filename=KEEP.FLAC"}"#)
            default:
                throw URLError(.unsupportedURL)
            }
        }

        let snapshots = try await store.refresh(original[1], using: client) { candidate in
            XCTAssertEqual(try store.load(), original)
            XCTAssertEqual(store.localAudioURL(for: candidate.tracks[2], in: candidate), legacyFile)
            let missing = candidate.tracks.compactMap { store.missingAudio(for: $0, in: candidate) }
            XCTAssertEqual(missing.map(\.filename), ["added.m4a"])
            let destination = try XCTUnwrap(missing.first?.destination)
            try Data("new audio".utf8).write(to: destination)
        }

        let refreshed = try XCTUnwrap(snapshots.last)
        XCTAssertEqual(refreshed.name, "New order")
        XCTAssertEqual(refreshed.tracks.map(\.trackID), ["silent", "added", "keep"])
        XCTAssertEqual(refreshed.serverURL, original[1].serverURL)
        XCTAssertEqual(refreshed.libraryID, 7)
        XCTAssertEqual(Array(snapshots.dropLast()), [original[0], original[2]])
        XCTAssertEqual(try store.load(), snapshots)
        XCTAssertEqual(try Data(contentsOf: legacyFile), Data("legacy audio".utf8))
    }

    @MainActor
    func testFailedTrackLookupPreservesPlayableSnapshot() async throws {
        let (directory, store) = try makeStore()
        try writeLegacyIndex(in: directory)
        let legacyFile = try writeLegacyAudio(in: directory)
        let original = try store.load()[1]
        let index = directory.appendingPathComponent("playlists.json")
        let originalData = try Data(contentsOf: index)
        let client = makeClient { request in
            if request.url?.path == "/api/playlists/12/tracks" {
                return (200, #"{"tracks":[{"track_id":"keep","friend_id":7}]}"#)
            }
            return (503, "Unavailable")
        }

        do {
            _ = try await store.refresh(original, using: client) { _ in
                XCTFail("Audio preparation should only run after track details load.")
            }
            XCTFail("Expected track lookup to fail.")
        } catch APIError.serverError(let status, _) {
            XCTAssertEqual(status, 503)
        }

        XCTAssertEqual(try Data(contentsOf: index), originalData)
        XCTAssertEqual(store.localAudioURL(for: original.tracks[0], in: original), legacyFile)
    }

    @MainActor
    func testFailedAudioPreparationPreservesSnapshotAndSupportsRetry() async throws {
        let (directory, store) = try makeStore()
        try writeLegacyIndex(in: directory)
        let legacyFile = try writeLegacyAudio(in: directory)
        let original = try store.load()
        let client = makeClient { _ in
            (200, #"[{"track_id":"new","local_audio_url":"/audio/new.m4a"}]"#)
        }

        do {
            _ = try await store.refresh(original[1], using: client) { candidate in
                let missing = try XCTUnwrap(store.missingAudio(for: candidate.tracks[0], in: candidate))
                try Data().write(to: missing.destination)
                throw URLError(.networkConnectionLost)
            }
            XCTFail("Expected audio preparation to fail.")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .networkConnectionLost)
        }

        do {
            _ = try await store.refresh(original[1], using: client) { candidate in
                XCTAssertNotNil(store.missingAudio(for: candidate.tracks[0], in: candidate))
            }
            XCTFail("Expected an empty audio file to block the update.")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Some playlist audio could not be saved.")
        }

        XCTAssertEqual(try store.load(), original)
        XCTAssertEqual(try Data(contentsOf: legacyFile), Data("legacy audio".utf8))

        let refreshed = try await store.refresh(original[1], using: client) { candidate in
            let missing = try XCTUnwrap(store.missingAudio(for: candidate.tracks[0], in: candidate))
            try Data("new audio".utf8).write(to: missing.destination)
        }
        XCTAssertEqual(refreshed.last?.name, "Legacy")
        XCTAssertEqual(refreshed.last?.tracks.map(\.trackID), ["new"])
        XCTAssertEqual(try store.load(), refreshed)
    }

    @MainActor
    func testWritesFirstSnapshotAndRejectsRefreshFromWrongServerOrStaleCopy() async throws {
        let (_, store) = try makeStore()
        XCTAssertTrue(try store.load().isEmpty)

        let url = try XCTUnwrap(URL(string: "https://groovenet.test"))
        let saved = SavedPlaylist(id: 12, name: "First", serverURL: url, tracks: [])
        XCTAssertEqual(try store.save(saved), [saved])
        let otherServer = try XCTUnwrap(URL(string: "https://groovenet.test:8443"))
        let wrongClient = makeClient(serverURL: otherServer) { _ in
            XCTFail("A refresh should never fetch a snapshot from a different server.")
            throw URLError(.unsupportedURL)
        }
        do {
            _ = try await store.refresh(saved, using: wrongClient) { _ in XCTFail("Unexpected audio preparation.") }
            XCTFail("Expected the server mismatch to fail.")
        } catch APIError.invalidServerURL {}

        let client = makeClient { _ in (200, #"{"tracks":[]}"#) }
        let newer = SavedPlaylist(id: 12, name: "Newer", serverURL: url, tracks: [])
        do {
            _ = try await store.refresh(saved, using: client) { _ in
                XCTAssertEqual(try store.save(newer), [newer])
            }
            XCTFail("Expected the newer snapshot to prevent a stale write.")
        } catch {
            XCTAssertEqual(error.localizedDescription, "The saved playlist changed. Open the latest copy and try again.")
        }
        XCTAssertEqual(try store.load(), [newer])
    }

    @MainActor
    func testPreparedRefreshCanBeReplayedAfterCommitAndRejectsDifferentScopes() throws {
        let (_, store) = try makeStore()
        let url = try XCTUnwrap(URL(string: "https://groovenet.test"))
        let original = SavedPlaylist(id: 12, name: "Original", serverURL: url, tracks: [])
        let refreshed = SavedPlaylist(id: 12, name: "Refreshed", serverURL: url, tracks: [])
        let differentLibrary = SavedPlaylist(id: 12, name: "Other library", serverURL: url, libraryID: 7, tracks: [])
        let alias = try XCTUnwrap(URL(string: "https://groovenet.test:443"))
        let differentAudioScope = SavedPlaylist(id: 12, name: "Other cache", serverURL: alias, tracks: [])
        _ = try store.save(original)

        XCTAssertThrowsError(try store.commitRefresh(differentLibrary, replacing: original))
        XCTAssertThrowsError(try store.commitRefresh(differentAudioScope, replacing: original))
        XCTAssertEqual(try store.load(), [original])
        XCTAssertEqual(try store.commitRefresh(refreshed, replacing: original), [refreshed])
        XCTAssertEqual(try store.commitRefresh(refreshed, replacing: original), [refreshed])
    }

    @MainActor
    private func makeStore() throws -> (URL, OfflinePlaylistSnapshots) {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try FileManager.default.removeItem(at: directory) }
        return (directory, OfflinePlaylistSnapshots(directory: directory))
    }

    private func writeLegacyIndex(in directory: URL) throws {
        let json = """
            [{"id":12,"name":"Unscoped","serverURL":"https://Groovenet.test:443/old",
              "tracks":[{"track_id":"keep","friend_id":7,"local_audio_url":"audio/KEEP.FLAC"}]},
             {"id":12,"name":"Legacy","serverURL":"https://Groovenet.test:443/old","libraryID":7,
              "tracks":[{"track_id":"keep","friend_id":7,"local_audio_url":"audio/KEEP.FLAC"},
                        {"track_id":"removed","friend_id":7},{"track_id":"silent"}]},
             {"id":12,"name":"Other server","serverURL":"https://groovenet.test:8443","libraryID":7,"tracks":[]}]
            """
        try Data(json.utf8).write(to: directory.appendingPathComponent("playlists.json"))
    }

    private func writeLegacyAudio(in directory: URL) throws -> URL {
        // The original iOS cache hashes the absolute URL plus library ID and hashes the filename separately.
        let folder = directory.appendingPathComponent("Audio/a8441a5788afcbad9d47f7af00a39d4f8377a9f3f5c7cb68d95c60749d695ba0")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent("b7908312573aaa49d9b85b37b9f052105583398058a8d5ee4fe8c105b446efd3.flac")
        try Data("legacy audio".utf8).write(to: file)
        return file
    }
}
