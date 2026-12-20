import CoreGraphics
import GroovenetAPI
import NowPlaying
import UIKit
import XCTest
@testable import DJPlaylistMobile

// Covers on the lock screen (#1551): downscaling, the pipeline the extension runs, and the
// caches that must not outlive a server. Fakes only; nothing reaches a server or a player.

private let serverA = URL(string: "https://a.example.test")!
private let serverB = URL(string: "https://b.example.test")!

private func jpeg(width: Int, height: Int) -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format)
    return renderer.jpegData(withCompressionQuality: 0.9) { context in
        UIColor.red.setFill()
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    }
}

private func entry(_ id: String = "e1", track: String = "t1") -> ServerQueueEntry {
    ServerQueueEntry(id: id, trackID: track, friendID: 1, title: "T", artist: "A")
}

private func attributes(server: URL = serverA, artwork: String? = nil) -> PlayerSessionAttributes {
    let player = ServerPlayer(
        id: "lounge", name: "Lounge", engineID: "primary", availabilityPolicy: "ask", revision: 1, assignedOutput: nil,
        state: ServerPlayerState(
            queue: [entry()], currentEntryID: "e1", status: .playing, position: 0, duration: 100, volume: 40,
            desiredOutput: "speaker", checkpoint: false, error: nil
        )
    )
    return PlayerSessionAttributes(player: player, serverURL: server, artworkURL: artwork.flatMap(URL.init(string:)))!
}

final class ArtworkDownscalerTests: XCTestCase {
    func testALargeCoverIsShrunkToTheLongestEdge() throws {
        let image = try ArtworkDownscaler.downscale(jpeg(width: 2000, height: 1500), maxPixels: 300)
        XCTAssertEqual(max(image.width, image.height), 300)
        XCTAssertEqual(image.width, 300)
        XCTAssertEqual(image.height, 225, "aspect ratio kept")
    }

    func testASmallCoverIsNotEnlarged() throws {
        let image = try ArtworkDownscaler.downscale(jpeg(width: 100, height: 100), maxPixels: 600)
        XCTAssertEqual(image.width, 100)
    }

    func testTheDecodeFitsTheMemoryLeft() {
        let zoomed = CGSize(width: 829, height: 829)
        // The phone's log: 1,998 KB left. 829 px is a 2.7 MB bitmap; the cap keeps it well under.
        let capped = ArtworkDownscaler.maxPixels(for: zoomed, availableBytes: 1_998 * 1024)
        XCTAssertLessThan(capped * capped * 4, 1_998 * 1024 / 2)
        XCTAssertGreaterThan(capped, 300)
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: zoomed, availableBytes: 64 << 20), 829, "plenty of memory: as asked")
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: zoomed, availableBytes: 0), 829, "unknown (the simulator): as asked")
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: zoomed, availableBytes: 1000), ArtworkDownscaler.minimumPixels)
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: CGSize(width: 200, height: 200), availableBytes: 64 << 20), 200)
    }

    func testTheSourceSizeIsReadWithoutDecoding() {
        XCTAssertEqual(ArtworkDownscaler.pixelSize(of: jpeg(width: 640, height: 480)), CGSize(width: 640, height: 480))
        XCTAssertNil(ArtworkDownscaler.pixelSize(of: Data("nope".utf8)))
    }

    /// The extension hands the system JPEG data. `ArtworkRepresentation(cgImage:)` used to throw for a
    /// thumbnail's CGImage; iOS 27 accepts it, so only the path the extension relies on is asserted.
    func testTheSystemAcceptsAThumbnailsJPEGData() throws {
        let image = try ArtworkDownscaler.downscale(jpeg(width: 800, height: 800), maxPixels: 200)
        let encoded = try ArtworkDownscaler.jpegData(from: image)
        XCTAssertNoThrow(try ArtworkRepresentation(data: encoded))
    }

    func testBytesThatAreNotAnImageThrow() {
        XCTAssertThrowsError(try ArtworkDownscaler.downscale(Data("<html>nope</html>".utf8), maxPixels: 300)) {
            XCTAssertEqual($0 as? ArtworkDownscaler.Failure, .notAnImage)
        }
        XCTAssertThrowsError(try ArtworkDownscaler.downscale(Data(), maxPixels: 300))
    }

    func testTheRequestedSizeIsClamped() {
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: CGSize(width: 300, height: 200)), 300)
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: CGSize(width: 100.2, height: 400)), 400)
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: CGSize(width: 10, height: 10)), ArtworkDownscaler.minimumPixels)
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: CGSize(width: 9000, height: 9000)), ArtworkDownscaler.maximumPixels)
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: .zero), ArtworkDownscaler.fallbackPixels)
        XCTAssertEqual(ArtworkDownscaler.maxPixels(for: CGSize(width: CGFloat.infinity, height: 1)), ArtworkDownscaler.fallbackPixels)
    }
}

final class PlayerSessionArtworkTests: XCTestCase {
    private final class Calls: @unchecked Sendable {
        var resolved: [String] = []
        var loaded: [URL] = []
    }

    private func artwork(_ calls: Calls, resolved: URL? = URL(string: "https://cdn.test/r.jpg"), data: Data) -> PlayerSessionArtwork {
        PlayerSessionArtwork(
            resolve: { server, track, _ in
                calls.resolved.append("\(server.absoluteString) \(track)")
                return resolved
            },
            load: { url in
                calls.loaded.append(url)
                return data
            }
        )
    }

    func testAKnownURLIsLoadedAndDownscaledToTheRequestedSize() async throws {
        let calls = Calls()
        let image = try await artwork(calls, data: jpeg(width: 1600, height: 1600))
            .image(for: attributes(artwork: "https://cdn.test/a.jpg"), size: CGSize(width: 256, height: 256))
        XCTAssertEqual(image.width, 256)
        XCTAssertEqual(calls.loaded, [URL(string: "https://cdn.test/a.jpg")!])
        XCTAssertEqual(calls.resolved, [], "no lookup when the app already resolved it")
    }

    func testWithoutAURLTheExtensionLooksTheCoverUp() async throws {
        let calls = Calls()
        _ = try await artwork(calls, data: jpeg(width: 800, height: 800)).image(for: attributes(), size: CGSize(width: 200, height: 200))
        XCTAssertEqual(calls.resolved, ["https://a.example.test t1"])
        XCTAssertEqual(calls.loaded, [URL(string: "https://cdn.test/r.jpg")!])
    }

    func testNoCoverAnywhereIsAnError() async {
        let calls = Calls()
        do {
            _ = try await artwork(calls, resolved: nil, data: Data()).image(for: attributes(), size: .zero)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? ArtworkRepresentation.ArtworkRepresentationError, .noRepresentationAvailable)
        }
        XCTAssertEqual(calls.loaded, [])
    }

    func testAnUnreadableServerURLHasNoCover() async {
        var a = attributes()
        a.serverURL = ""
        do {
            _ = try await artwork(Calls(), data: Data()).image(for: a, size: .zero)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? ArtworkRepresentation.ArtworkRepresentationError, .noRepresentationAvailable)
        }
    }

    func testABadImageAndALoadFailureReachTheCaller() async {
        do {
            _ = try await artwork(Calls(), data: Data("nope".utf8)).image(for: attributes(artwork: "https://cdn.test/a.jpg"), size: .zero)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? ArtworkDownscaler.Failure, .notAnImage)
        }
        let failing = PlayerSessionArtwork(resolve: { _, _, _ in nil }, load: { _ in throw PlayerSessionError.artworkUnavailable(status: 404) })
        do {
            _ = try await failing.image(for: attributes(artwork: "https://cdn.test/a.jpg"), size: .zero)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? PlayerSessionError, .artworkUnavailable(status: 404))
            XCTAssertEqual((error as? PlayerSessionError)?.errorDescription, "The cover couldn't be loaded (HTTP 404).")
            XCTAssertEqual(PlayerSessionError.artworkUnavailable(status: nil).errorDescription, "The cover couldn't be loaded (HTTP ?).")
        }
    }

    func testAFoundCoverIsLookedUpOncePerServerAndAMissIsRetried() async throws {
        final class Counter: @unchecked Sendable { var calls: [String] = [] }
        let counter = Counter()
        let answers = LockedCache<String, URL>()
        answers["https://a.example.test|t1#1"] = URL(string: "https://cdn.test/1.jpg")
        let resolve = PlayerSessionArtwork.memoizing { server, track, friend in
            counter.calls.append("\(server.host ?? "") \(track)")
            return answers["\(server.absoluteString)|\(track)#\(friend)"]
        }
        let first = try await resolve(serverA, "t1", 1)
        let second = try await resolve(serverA, "t1", 1)
        XCTAssertEqual(first, URL(string: "https://cdn.test/1.jpg"))
        XCTAssertEqual(second, first)
        XCTAssertEqual(counter.calls, ["a.example.test t1"], "the second ask is answered from memory")

        let other = try await resolve(serverB, "t1", 1)
        XCTAssertNil(other, "another server is another lookup")
        _ = try await resolve(serverB, "t1", 1)
        XCTAssertEqual(counter.calls.count, 3, "a miss isn't remembered")
    }

    func testCoversAreDownloadedThroughADiskCache() {
        let session = PlayerSessionArtwork.makeCoverSession()
        XCTAssertNotNil(session.configuration.urlCache)
        XCTAssertEqual(session.configuration.requestCachePolicy, .returnCacheDataElseLoad)
        XCTAssertEqual(session.configuration.urlCache?.memoryCapacity, 0, "nothing held in the extension's memory")
    }

    @MainActor
    func testTheSystemsCacheKeyIncludesTheServer() {
        XCTAssertNotEqual(
            PlayerRemoteSession.artworkID(for: attributes(server: serverA)),
            PlayerRemoteSession.artworkID(for: attributes(server: serverB))
        )
        XCTAssertEqual(PlayerRemoteSession.artworkID(for: attributes(server: serverA)), "https://a.example.test|t1#1")
    }
}

final class ArtworkURLResolutionTests: XCTestCase {
    func testUploadsAreRelativeToTheServerAndDiscogsIsLeftAlone() {
        XCTAssertEqual(ArtworkURL.normalized(from: "/uploads/album-covers/apple_1.jpg", relativeTo: serverB)?.absoluteString, "https://b.example.test/uploads/album-covers/apple_1.jpg")
        XCTAssertEqual(ArtworkURL.normalized(from: "https://i.discogs.com/x.jpg", relativeTo: serverB)?.host, "i.discogs.com")
    }

    func testAbsoluteLANHostsAreRewrittenToTheServer() {
        let url = ArtworkURL.normalized(from: "https://groovenet.home.arpa/uploads/c.jpg", relativeTo: serverB)
        XCTAssertEqual(url?.absoluteString, "https://b.example.test/uploads/c.jpg")
    }
}

@MainActor
final class ArtworkCacheTests: XCTestCase {
    private func target() -> PlaybackTargetModel {
        PlaybackTargetModel(local: nil, defaults: UserDefaults(suiteName: UUID().uuidString)!)
    }

    func testAMissIsNotRemembered() async {
        let model = target()
        var answers: [URL?] = [nil, URL(string: "https://cdn.test/t1.jpg")]
        model.artworkLoader = { _, _ in answers.removeFirst() }
        let first = await model.artworkURL(for: entry())
        let second = await model.artworkURL(for: entry())
        let third = await model.artworkURL(for: entry())
        XCTAssertNil(first)
        XCTAssertEqual(second, URL(string: "https://cdn.test/t1.jpg"))
        XCTAssertEqual(third, second, "a hit is remembered")
        XCTAssertTrue(answers.isEmpty)
    }

    func testConnectingToAnotherServerForgetsTheCovers() async {
        let model = target()
        var lookups = 0
        model.artworkLoader = { _, _ in
            lookups += 1
            return URL(string: "https://host\(lookups).test/t1.jpg")
        }
        let before = await model.artworkURL(for: entry())
        model.connect(nil)
        let after = await model.artworkURL(for: entry())
        XCTAssertEqual(before?.host, "host1.test")
        XCTAssertEqual(after?.host, "host2.test")
    }

    func testAnAnswerForAServerThatWasLeftIsNotKept() async {
        let model = target()
        var release: CheckedContinuation<Void, Never>?
        model.artworkLoader = { _, _ in
            await withCheckedContinuation { release = $0 }
            return URL(string: "https://old.test/t1.jpg")
        }
        let pending = Task { await model.artworkURL(for: entry()) }
        while release == nil { await Task.yield() }
        model.connect(nil)
        model.artworkLoader = { _, _ in URL(string: "https://new.test/t1.jpg") }
        release?.resume()
        _ = await pending.value
        let fresh = await model.artworkURL(for: entry())
        XCTAssertEqual(fresh?.host, "new.test")
    }
}


final class CoverThumbnailsTests: XCTestCase {
    private var directory: URL!

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("covers-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: directory)
    }

    private let cover = URL(string: "https://a.example.test/uploads/album-covers/apple_1.jpg")!

    func testAFullSizeCoverIsStoredAsASmallJPEG() throws {
        let store = CoverThumbnails(directory: directory)
        XCTAssertFalse(store.has(cover))
        XCTAssertNil(store.read(cover))
        let full = jpeg(width: 1200, height: 1200)
        try store.store(fullSize: full, for: cover)
        XCTAssertTrue(store.has(cover))
        let stored = try XCTUnwrap(store.read(cover))
        XCTAssertLessThan(stored.count, full.count)
        let size = try XCTUnwrap(ArtworkDownscaler.pixelSize(of: stored))
        XCTAssertEqual(max(size.width, size.height), CGFloat(CoverThumbnails.pixels))
    }

    func testEachCoverURLHasItsOwnFile() {
        let store = CoverThumbnails(directory: directory)
        XCTAssertNotEqual(store.file(for: cover), store.file(for: URL(string: "https://a.example.test/other.jpg")!))
        XCTAssertEqual(store.file(for: cover), store.file(for: cover))
    }

    func testWithoutAGroupContainerNothingIsKept() async throws {
        let store = CoverThumbnails(directory: nil)
        try store.store(fullSize: jpeg(width: 200, height: 200), for: cover)
        XCTAssertFalse(store.has(cover))
        XCTAssertNil(store.read(cover))
        var loads = 0
        await store.prepare(cover) { _ in loads += 1; return Data() }
        XCTAssertEqual(loads, 0)
    }

    func testPrepareDownloadsOnceAndSurvivesFailures() async throws {
        let store = CoverThumbnails(directory: directory)
        let full = jpeg(width: 900, height: 900)
        final class Count: @unchecked Sendable { var loads = 0 }
        let count = Count()
        await store.prepare(cover) { _ in count.loads += 1; return full }
        await store.prepare(cover) { _ in count.loads += 1; return full }
        XCTAssertEqual(count.loads, 1, "already prepared")
        XCTAssertTrue(store.has(cover))

        let broken = URL(string: "https://a.example.test/broken.jpg")!
        await store.prepare(broken) { _ in Data("nope".utf8) }
        await store.prepare(broken) { _ in throw URLError(.notConnectedToInternet) }
        XCTAssertFalse(store.has(broken), "a failure leaves the extension's own path")
    }

    func testOnlyTheNewestCoversAreKept() throws {
        let store = CoverThumbnails(directory: directory)
        let small = jpeg(width: 64, height: 64)
        for index in 0 ..< CoverThumbnails.keep + 5 {
            let url = URL(string: "https://a.example.test/\(index).jpg")!
            try store.store(fullSize: small, for: url)
            let file = try XCTUnwrap(store.file(for: url))
            try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSince1970: Double(1000 + index))], ofItemAtPath: file.path)
        }
        let left = try FileManager.default.contentsOfDirectory(atPath: directory.path)
        XCTAssertLessThanOrEqual(left.count, CoverThumbnails.keep + 1)
        XCTAssertFalse(store.has(URL(string: "https://a.example.test/0.jpg")!), "the oldest went")
        XCTAssertTrue(store.has(URL(string: "https://a.example.test/\(CoverThumbnails.keep + 4).jpg")!))
    }

    func testTheExtensionReadsThePreparedThumbnailWithoutDownloading() async throws {
        let store = CoverThumbnails(directory: directory)
        try store.store(fullSize: jpeg(width: 1200, height: 1200), for: cover)
        final class Count: @unchecked Sendable { var loads = 0 }
        let count = Count()
        var artwork = PlayerSessionArtwork(resolve: { _, _, _ in nil }, load: { _ in count.loads += 1; return Data() })
        artwork.thumbnails = store
        _ = try await artwork.cover(for: attributes(artwork: cover.absoluteString), size: CGSize(width: 829, height: 829))
        XCTAssertEqual(count.loads, 0)
    }

    func testWithoutAThumbnailTheExtensionDecodesItself() async throws {
        let full = jpeg(width: 800, height: 800)
        var artwork = PlayerSessionArtwork(resolve: { _, _, _ in nil }, load: { _ in full })
        artwork.thumbnails = CoverThumbnails(directory: directory)
        _ = try await artwork.cover(for: attributes(artwork: cover.absoluteString), size: CGSize(width: 200, height: 200))
        do {
            _ = try await artwork.cover(for: attributes(), size: .zero)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? ArtworkRepresentation.ArtworkRepresentationError, .noRepresentationAvailable)
        }
    }
}
