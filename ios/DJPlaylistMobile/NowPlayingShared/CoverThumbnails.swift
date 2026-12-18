import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import os
import UniformTypeIdentifiers

/// Small covers the app prepares for the lock-screen extension (#1551). The extension has about
/// 2 MB to spare, so it never decodes a full-size cover: it reads one of these, a ~20 KB JPEG the
/// app downloaded and shrank with all the memory the app has, from the shared app group.
nonisolated struct CoverThumbnails: Sendable {
    static let groupID = "group.groovenet.DJPlaylist-Mobile"
    /// Longest edge. The card is shown at a few hundred points, and this stays a small decode.
    static let pixels = 480
    static let keep = 60

    let directory: URL?

    init(directory: URL? = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID)?
        .appendingPathComponent("NowPlayingCovers", isDirectory: true)) {
        self.directory = directory
    }

    /// One file per cover URL.
    func file(for cover: URL) -> URL? {
        let name = SHA256.hash(data: Data(cover.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory?.appendingPathComponent("\(name).jpg")
    }

    func read(_ cover: URL) -> Data? {
        file(for: cover).flatMap { try? Data(contentsOf: $0) }
    }

    func has(_ cover: URL) -> Bool {
        file(for: cover).map { FileManager.default.fileExists(atPath: $0.path) } ?? false
    }

    /// Shrinks `fullSize` to a thumbnail and keeps it. Run in the app, not the extension.
    func store(fullSize: Data, for cover: URL) throws {
        guard let directory, let file = file(for: cover) else { return }
        let image = try ArtworkDownscaler.downscale(fullSize, maxPixels: Self.pixels)
        let jpeg = try ArtworkDownscaler.jpegData(from: image)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try jpeg.write(to: file, options: .atomic)
        prune()
    }

    /// Downloads and stores `cover` unless it's already there. Failures are left for the
    /// extension's own path.
    func prepare(_ cover: URL, load: @Sendable (URL) async throws -> Data) async {
        guard directory != nil, !has(cover) else { return }
        do {
            try store(fullSize: try await load(cover), for: cover)
            lockScreenLog.info("lock-screen thumbnail stored for \(cover.absoluteString, privacy: .public)")
        } catch {
            lockScreenLog.error("lock-screen thumbnail for \(cover.absoluteString, privacy: .public) failed: \(String(describing: error), privacy: .public)")
        }
    }

    /// The newest `keep` files stay.
    private func prune() {
        guard let directory,
              let files = try? FileManager.default.contentsOfDirectory(
                at: directory, includingPropertiesForKeys: [.contentModificationDateKey]
              ), files.count > Self.keep else { return }
        let dated = files.map { ($0, (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast) }
        for (file, _) in dated.sorted(by: { $0.1 < $1.1 }).prefix(files.count - Self.keep) {
            try? FileManager.default.removeItem(at: file)
        }
    }
}
