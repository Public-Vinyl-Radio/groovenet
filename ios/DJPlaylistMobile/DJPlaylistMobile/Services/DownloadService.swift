import Combine
import Foundation

@MainActor
final class DownloadService: ObservableObject {
    @Published private(set) var downloadedFiles: [String] = []

    func refreshDownloadedFiles() {
        do {
            let urls = try FileManager.default.contentsOfDirectory(
                at: Self.downloadsDirectory,
                includingPropertiesForKeys: nil
            )
            downloadedFiles = urls.map(\.lastPathComponent).sorted()
        } catch {
            downloadedFiles = []
        }
    }

    func downloadTrack(_ track: Track, using client: APIClient) async throws {
        guard let filename = Self.filename(for: track) else {
            throw AudioPlayerError.missingAudioURL
        }
        guard let audioURL = Self.audioURL(filename: filename, serverURL: client.baseURL) else {
            throw APIError.invalidServerURL
        }

        let destination = Self.downloadedFileURL(for: filename)
        try await client.downloadFile(from: audioURL, to: destination)
        refreshDownloadedFiles()
    }

    static func audioURL(filename: String, serverURL: URL) -> URL? {
        var components = URLComponents(url: serverURL, resolvingAgainstBaseURL: false)
        components?.path = "/api/audio"
        components?.queryItems = [URLQueryItem(name: "filename", value: filename)]
        return components?.url
    }

    static func filename(for track: Track) -> String? {
        guard let raw = track.localAudioURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty else { return nil }
        let filename = extractFilename(from: raw)
        return filename.isEmpty ? nil : filename
    }

    private static func extractFilename(from raw: String) -> String {
        if let parsed = URL(string: raw) {
            if let nested = URLComponents(url: parsed, resolvingAgainstBaseURL: false)?
                .queryItems?
                .first(where: { $0.name == "filename" })?
                .value,
               !nested.isEmpty {
                return nested
            }
            let lastPath = parsed.lastPathComponent
            if !lastPath.isEmpty { return lastPath }
        }

        return raw
            .replacingOccurrences(of: "app/audio/", with: "")
            .replacingOccurrences(of: "audio/", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static var downloadsDirectory: URL {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        return base.appendingPathComponent("downloads", isDirectory: true)
    }
}

extension DownloadService {
    static func downloadedFileURL(for filename: String) -> URL {
        downloadsDirectory.appendingPathComponent(filename)
    }
}
