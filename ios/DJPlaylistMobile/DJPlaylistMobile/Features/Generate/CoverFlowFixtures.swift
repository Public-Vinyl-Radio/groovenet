#if DEBUG
import GroovenetAPI
import SwiftUI
import UIKit

/// Offline albums for simulator screenshots and scroll profiling: launch with
/// `-GroovenetCoverFlowFixture` (optionally `-GroovenetCoverFlowFixtureCount 1500`). Covers are
/// drawn into the caches directory, so nothing touches a server.
enum CoverFlowFixtures {
    static var isEnabled: Bool { ProcessInfo.processInfo.arguments.contains("-GroovenetCoverFlowFixture") }

    static func has(_ flag: String) -> Bool { ProcessInfo.processInfo.arguments.contains(flag) }

    /// A real rotation (the simulator has no scriptable one), so the size class changes as it does on a device.
    @MainActor static func rotateToLandscape() {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        scene?.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight))
    }

    static var count: Int {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-GroovenetCoverFlowFixtureCount"), i + 1 < args.count,
              let n = Int(args[i + 1]) else { return 1200 }
        return n
    }

    private static let artists = ["Marcos Valle", "Mac DeMarco", "Khruangbin", "Floating Points", "Nils Frahm", "Tame Impala", "Kali Malone", "Four Tet"]
    private static let words = ["Garra", "Night Drive", "Slow Light", "Paper Moon", "Static", "Open Air", "Harbour", "Weekend", "Violet", "Tidal"]

    static func albums() -> [Album] {
        (0..<count).map { i in
            Album(
                rawID: nil, releaseID: "\(1000 + i)", friendID: 1,
                artist: artists[i % artists.count], name: "\(words[i % words.count]) \(i / words.count + 1)",
                physicalIdentifier: "LP-\(100 + i)", coverURLString: coverURL(i).absoluteString,
                year: String(1968 + i % 55), label: "Fixture", format: "Vinyl", genres: ["Jazz"], styles: nil,
                trackCount: 9, ownership: i % 7 == 3 ? .wanted : .owned, originalYear: nil
            )
        }
    }

    static func tracks(for album: Album) -> [Track] {
        (0..<9).map { n in
            let side = n < 5 ? "A" : "B"
            let number = n < 5 ? n + 1 : n - 4
            return Track(
                trackID: "\(album.releaseID ?? "0")-\(n)", friendID: 1, releaseID: album.releaseID,
                position: "\(side)\(number)", title: "\(words[(n * 3) % words.count]) \(n + 1)",
                artist: album.artist, albumName: album.name, physicalIdentifier: album.physicalIdentifier,
                duration: "\(3 + n % 4):\(String(format: "%02d", (n * 13) % 60))", albumThumbnailURL: nil,
                localAudioURL: nil, bpm: nil, embedding: nil, discogsURL: nil, youtubeURL: nil,
                key: nil, genreTags: [], albumOwnership: nil, year: nil, originalYear: nil
            )
        }
    }

    private static let directory: URL = {
        let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("coverflow-fixture", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()

    private static func coverURL(_ i: Int) -> URL {
        let file = directory.appendingPathComponent("\(i % 40).png")
        if !FileManager.default.fileExists(atPath: file.path) {
            let hue = Double(i % 40) / 40
            let image = UIGraphicsImageRenderer(size: CGSize(width: 300, height: 300)).image { ctx in
                UIColor(hue: hue, saturation: 0.55, brightness: 0.85, alpha: 1).setFill()
                ctx.fill(CGRect(x: 0, y: 0, width: 300, height: 300))
                UIColor(hue: (hue + 0.12).truncatingRemainder(dividingBy: 1), saturation: 0.7, brightness: 0.45, alpha: 1).setFill()
                ctx.cgContext.fillEllipse(in: CGRect(x: 50, y: 50, width: 200, height: 200))
                UIColor.white.withAlphaComponent(0.9).setFill()
                ctx.cgContext.fillEllipse(in: CGRect(x: 135, y: 135, width: 30, height: 30))
            }
            try? image.pngData()?.write(to: file)
        }
        return file
    }
}
#endif
