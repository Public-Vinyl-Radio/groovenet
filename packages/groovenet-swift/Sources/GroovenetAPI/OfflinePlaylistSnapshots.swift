import CryptoKit
import Foundation

public struct SavedPlaylist: Codable, Identifiable, Hashable, Sendable {
    public let id: Int
    public let name: String
    public let serverURL: URL
    public let libraryID: Int?
    public let tracks: [Track]

    public init(id: Int, name: String, serverURL: URL, libraryID: Int? = nil, tracks: [Track]) {
        self.id = id
        self.name = name
        self.serverURL = serverURL
        self.libraryID = libraryID
        self.tracks = tracks
    }

    public func matchesScope(of playlist: SavedPlaylist) -> Bool {
        id == playlist.id && libraryID == playlist.libraryID
            && serverURL.playlistOrigin == playlist.serverURL.playlistOrigin
    }
}

@MainActor
public struct OfflinePlaylistSnapshots {
    private let directory: URL
    private var indexURL: URL { directory.appendingPathComponent("playlists.json") }

    public init(directory: URL = URL.applicationSupportDirectory.appendingPathComponent("OfflinePlaylists")) {
        self.directory = directory
    }

    public func load() throws -> [SavedPlaylist] {
        do {
            let data = try Data(contentsOf: indexURL)
            return try JSONDecoder().decode([SavedPlaylist].self, from: data)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return []
        }
    }

    public func playlists(on serverURL: URL?, from snapshots: [SavedPlaylist]) -> [SavedPlaylist] {
        guard let origin = serverURL?.playlistOrigin else { return [] }

        // The iOS list shows the latest copy when a playlist has legacy copies in several libraries.
        var seen: Set<Int> = []
        let matches = snapshots.reversed().filter {
            $0.serverURL.playlistOrigin == origin && seen.insert($0.id).inserted
        }
        return Array(matches.reversed())
    }

    public func save(_ playlist: SavedPlaylist) throws -> [SavedPlaylist] {
        try write(playlist, replacingIn: load())
    }

    public func refresh(
        _ playlist: SavedPlaylist,
        using client: APIClient,
        prepareAudio: (SavedPlaylist) async throws -> Void
    ) async throws -> [SavedPlaylist] {
        let refreshed = try await prepareRefresh(playlist, using: client)
        try Task.checkCancellation()
        try await prepareAudio(refreshed)
        try Task.checkCancellation()
        return try commitRefresh(refreshed, replacing: playlist)
    }

    /// Fetch a candidate that can be persisted while its audio is prepared.
    public func prepareRefresh(_ playlist: SavedPlaylist, using client: APIClient) async throws -> SavedPlaylist {
        guard let origin = playlist.serverURL.playlistOrigin, client.baseURL.playlistOrigin == origin else {
            throw APIError.invalidServerURL
        }
        try checkCurrent(playlist, in: load())

        let detail = try await client.fetchPlaylistDetails(for: playlist.id, requireTrackDetails: true)
        return SavedPlaylist(
            id: playlist.id, name: detail.playlistName ?? playlist.name, serverURL: playlist.serverURL,
            libraryID: playlist.libraryID, tracks: detail.tracks
        )
    }

    /// Publish the prepared candidate after all its downloadable audio is on disk.
    public func commitRefresh(_ refreshed: SavedPlaylist, replacing playlist: SavedPlaylist) throws -> [SavedPlaylist] {
        guard refreshed.matchesScope(of: playlist), refreshed.serverURL == playlist.serverURL else {
            throw SnapshotError.changed
        }
        guard refreshed.tracks.allSatisfy({ missingAudio(for: $0, in: refreshed) == nil }) else {
            throw SnapshotError.missingAudio
        }

        let current = try load()
        // A process can exit after committing but before clearing its pending refresh.
        if current.last(where: { $0.matchesScope(of: playlist) }) == refreshed { return current }
        try checkCurrent(playlist, in: current)
        return try write(refreshed, replacingIn: current)
    }

    public func localAudioURL(for track: Track, in playlist: SavedPlaylist) -> URL? {
        guard let filename = track.audioFilename else { return nil }
        let url = audioFileURL(filename: filename, in: playlist)
        return hasAudio(at: url) ? url : nil
    }

    public func missingAudio(for track: Track, in playlist: SavedPlaylist) -> (filename: String, destination: URL)? {
        guard let filename = track.audioFilename else { return nil }
        let destination = audioFileURL(filename: filename, in: playlist)
        return hasAudio(at: destination) ? nil : (filename, destination)
    }

    private func checkCurrent(_ playlist: SavedPlaylist, in snapshots: [SavedPlaylist]) throws {
        guard snapshots.last(where: { $0.matchesScope(of: playlist) }) == playlist else {
            throw SnapshotError.changed
        }
    }

    private func write(_ playlist: SavedPlaylist, replacingIn snapshots: [SavedPlaylist]) throws -> [SavedPlaylist] {
        var updated = snapshots.filter { !$0.matchesScope(of: playlist) }
        updated.append(playlist)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(updated).write(to: indexURL, options: .atomic)
        return updated
    }

    private func hasAudio(at url: URL) -> Bool {
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]) else { return false }
        return values.isRegularFile == true && (values.fileSize ?? 0) > 0
    }

    private func audioFileURL(filename: String, in playlist: SavedPlaylist) -> URL {
        // Use the original URL spelling and library ID to find files written by the iOS app.
        let scope = digest("\(playlist.serverURL.absoluteString)\n\(playlist.libraryID.map(String.init) ?? "")")
        let suffix = (filename as NSString).pathExtension.lowercased()
        let fileExtension = suffix.range(of: "^[a-z0-9]{1,10}$", options: .regularExpression) == nil ? "m4a" : suffix
        return directory.appendingPathComponent("Audio", isDirectory: true)
            .appendingPathComponent(scope, isDirectory: true)
            .appendingPathComponent(digest(filename))
            .appendingPathExtension(fileExtension)
    }

    private func digest(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

private enum SnapshotError: LocalizedError {
    case changed
    case missingAudio

    var errorDescription: String? {
        switch self {
        case .changed: return "The saved playlist changed. Open the latest copy and try again."
        case .missingAudio: return "Some playlist audio could not be saved."
        }
    }
}

private extension URL {
    var playlistOrigin: URL? {
        guard let scheme = scheme?.lowercased(), let host = host?.lowercased() else { return nil }
        var components = URLComponents()
        components.scheme = scheme
        components.host = host
        let defaultPort = scheme == "https" ? 443 : 80
        if let port, port != defaultPort {
            components.port = port
        }
        return components.url
    }
}
