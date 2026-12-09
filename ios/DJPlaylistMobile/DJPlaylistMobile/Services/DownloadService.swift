import GroovenetAPI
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
        guard let filename = track.audioFilename else {
            throw AudioPlayerError.missingAudioURL
        }
        guard let audioURL = Self.audioURL(filename: filename, serverURL: client.baseURL) else {
            throw APIError.invalidServerURL
        }

        let destination = Self.downloadedFileURL(for: filename)
        try await Self.downloadFile(from: audioURL, to: destination)
        refreshDownloadedFiles()
    }

    static func downloadFile(from absoluteURL: URL, to destinationURL: URL) async throws {
        let (tempFileURL, response) = try await URLSession.shared.download(from: absoluteURL)
        guard let httpResponse = response as? HTTPURLResponse,
              (200 ..< 300).contains(httpResponse.statusCode) else {
            throw APIError.invalidResponse
        }

        let fm = FileManager.default
        let parent = destinationURL.deletingLastPathComponent()
        try fm.createDirectory(at: parent, withIntermediateDirectories: true)

        if fm.fileExists(atPath: destinationURL.path) {
            try fm.removeItem(at: destinationURL)
        }

        try fm.moveItem(at: tempFileURL, to: destinationURL)
    }

    static func audioURL(filename: String, serverURL: URL) -> URL? {
        var components = URLComponents(url: serverURL, resolvingAgainstBaseURL: false)
        components?.path = "/api/audio"
        components?.queryItems = [URLQueryItem(name: "filename", value: filename)]
        return components?.url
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
