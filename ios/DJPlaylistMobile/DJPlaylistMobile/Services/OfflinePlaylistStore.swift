import Combine
import Foundation
import GroovenetAPI

@MainActor
final class OfflinePlaylistStore: ObservableObject {
    @Published private var playlists: [SavedPlaylist] = []
    @Published private(set) var downloadProgress: Double?
    @Published private(set) var loadError: Error?

    private let snapshots = OfflinePlaylistSnapshots()

    init() {
        loadPlaylists()
    }

    func loadPlaylists() {
        do {
            playlists = try snapshots.load()
            loadError = nil
        } catch {
            loadError = error
        }
    }

    func savedPlaylists(serverURL: URL?) -> [SavedPlaylist] {
        snapshots.playlists(on: serverURL, from: playlists)
    }

    func latestCopy(of playlist: SavedPlaylist) -> SavedPlaylist? {
        playlists.last { $0.matchesScope(of: playlist) }
    }

    func save(_ playlist: Playlist, tracks: [Track], serverURL: URL) async throws {
        guard downloadProgress == nil else { return }
        let saved = SavedPlaylist(id: playlist.id, name: playlist.name, serverURL: serverURL, tracks: tracks)
        playlists = try snapshots.save(saved)
        loadError = nil
        try await downloadMissingAudio(for: saved)
    }

    func refresh(_ playlist: SavedPlaylist) async throws {
        guard downloadProgress == nil else { return }
        downloadProgress = 0
        defer { downloadProgress = nil }

        playlists = try await snapshots.refresh(playlist, using: APIClient(serverURL: playlist.serverURL)) { refreshed in
            try await transferMissingAudio(for: refreshed)
        }
        loadError = nil
    }

    func downloadMissingAudio(for playlist: SavedPlaylist) async throws {
        guard downloadProgress == nil else { return }
        downloadProgress = 0
        defer { downloadProgress = nil }

        try await transferMissingAudio(for: playlist)
    }

    func localAudioURL(for track: Track, in playlist: SavedPlaylist) -> URL? {
        snapshots.localAudioURL(for: track, in: playlist)
    }

    private func transferMissingAudio(for playlist: SavedPlaylist) async throws {
        var firstError: Error?
        for (index, track) in playlist.tracks.enumerated() {
            try Task.checkCancellation()
            if let audio = snapshots.missingAudio(for: track, in: playlist) {
                do {
                    guard let source = DownloadService.audioURL(filename: audio.filename, serverURL: playlist.serverURL) else {
                        throw APIError.invalidServerURL
                    }
                    try await DownloadService.downloadFile(from: source, to: audio.destination)
                    var file = audio.destination
                    var values = URLResourceValues()
                    values.isExcludedFromBackup = true
                    try? file.setResourceValues(values)
                } catch {
                    try Task.checkCancellation()
                    if error is CancellationError { throw error }
                    if firstError == nil { firstError = error }
                }
            }
            downloadProgress = Double(index + 1) / Double(playlist.tracks.count)
        }
        if let firstError { throw firstError }
    }
}
