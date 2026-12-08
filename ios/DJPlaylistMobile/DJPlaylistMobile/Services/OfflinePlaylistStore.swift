import Combine
import CryptoKit
import Foundation

struct SavedPlaylist: Codable, Identifiable, Hashable {
    let id: Int
    let name: String
    let serverURL: URL
    let libraryID: Int?
    let tracks: [Track]
}

@MainActor
final class OfflinePlaylistStore: ObservableObject {
    @Published private var playlists: [SavedPlaylist] = []
    @Published private(set) var downloadProgress: Double?
    @Published private(set) var loadError: Error?

    private let directory: URL
    private var indexURL: URL { directory.appendingPathComponent("playlists.json") }

    init(directory: URL = URL.applicationSupportDirectory.appendingPathComponent("OfflinePlaylists")) {
        self.directory = directory
        loadPlaylists()
    }

    func loadPlaylists() {
        do {
            let data = try Data(contentsOf: indexURL)
            playlists = try JSONDecoder().decode([SavedPlaylist].self, from: data)
            loadError = nil
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            loadError = nil
        } catch {
            loadError = error
        }
    }

    func savedPlaylists(serverURL: URL?) -> [SavedPlaylist] {
        guard let serverURL, let server = origin(of: serverURL) else { return [] }

        // Older versions could save the same playlist under different default libraries.
        var seen: Set<Int> = []
        let matches = playlists.reversed().filter { playlist in
            origin(of: playlist.serverURL) == server && seen.insert(playlist.id).inserted
        }
        return Array(matches.reversed())
    }

    func save(_ playlist: Playlist, tracks: [Track], using client: APIClient) async throws {
        if let loadError { throw loadError }
        guard downloadProgress == nil else { return }
        let saved = SavedPlaylist(
            id: playlist.id, name: playlist.name, serverURL: client.baseURL,
            libraryID: nil, tracks: tracks
        )
        let server = origin(of: saved.serverURL)
        var updated = playlists.filter {
            !($0.id == saved.id && origin(of: $0.serverURL) == server)
        }
        updated.append(saved)

        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(updated).write(to: indexURL, options: .atomic)
        playlists = updated
        try await downloadMissingAudio(for: saved)
    }

    func downloadMissingAudio(for playlist: SavedPlaylist) async throws {
        guard downloadProgress == nil else { return }
        downloadProgress = 0
        defer { downloadProgress = nil }

        let client = APIClient(serverURL: playlist.serverURL)
        var firstError: Error?
        for (index, track) in playlist.tracks.enumerated() {
            if let filename = DownloadService.filename(for: track),
               localAudioURL(for: track, in: playlist) == nil,
               let source = DownloadService.audioURL(filename: filename, serverURL: client.baseURL) {
                do {
                    let destination = audioFileURL(filename: filename, in: playlist)
                    try await client.downloadFile(from: source, to: destination)
                    var file = destination
                    var values = URLResourceValues()
                    values.isExcludedFromBackup = true
                    try? file.setResourceValues(values)
                } catch is CancellationError {
                    throw CancellationError()
                } catch {
                    if firstError == nil { firstError = error }
                }
            }
            downloadProgress = Double(index + 1) / Double(playlist.tracks.count)
        }
        if let firstError { throw firstError }
    }

    func localAudioURL(for track: Track, in playlist: SavedPlaylist) -> URL? {
        guard let filename = DownloadService.filename(for: track) else { return nil }
        let url = audioFileURL(filename: filename, in: playlist)
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true, (values.fileSize ?? 0) > 0 else { return nil }
        return url
    }

    private func origin(of url: URL) -> URL? {
        guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return nil }
        var components = URLComponents()
        components.scheme = scheme
        components.host = host
        let defaultPort = scheme == "https" ? 443 : 80
        if let port = url.port, port != defaultPort {
            components.port = port
        }
        return components.url
    }

    private func audioFileURL(filename: String, in playlist: SavedPlaylist) -> URL {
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
