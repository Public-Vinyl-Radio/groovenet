import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

private final class WidgetStub: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) -> (Int, String))?
    nonisolated(unsafe) static var requests: [URLRequest] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.requests.append(request)
        let (status, body) = Self.handler?(request) ?? (500, "{}")
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

@MainActor
final class SpinsWidgetLoaderTests: XCTestCase {
    private let utc = TimeZone(identifier: "UTC")!
    private var now = Date(timeIntervalSince1970: 1_793_200_000) // 2026-10-28
    private var suite = ""
    private var defaults: UserDefaults!

    override func setUp() {
        suite = "widget-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
        defaults.set("https://groovenet.test", forKey: SharedSettings.serverURLKey)
        defaults.set(7, forKey: SharedSettings.defaultFriendIDKey)
        WidgetStub.handler = nil
        WidgetStub.requests = []
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
    }

    private func loader(covers: @escaping (URL) async -> Data? = { _ in nil }) -> SpinsWidgetLoader {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [WidgetStub.self]
        var loader = SpinsWidgetLoader()
        loader.defaults = defaults
        loader.session = URLSession(configuration: configuration)
        loader.timeZone = utc
        loader.now = { self.now }
        loader.fetchCover = covers
        return loader
    }

    private func recap(spins: Int, hours: Double = 1.5, share: Double = 0.5) -> String {
        """
        {"stats":{"spins":{"value":\(spins),"previous":0},"hours":{"value":\(hours),"previous":0},"records_pulled":{"value":2,"previous":0},
         "new_to_rotation":{"value":1,"previous":0},"hours_known_share":\(share),"hours_known_spins":2},
         "split":{"vinyl":2,"digital":0},"genre_mix":{"current":[],"previous":[]}}
        """
    }

    private func spin(_ id: Int, cover: Bool = true) -> String {
        let thumbnail = cover ? "/covers/\(id).jpg" : nil
        let album = thumbnail.map { "{\"title\":\"Record \(id)\",\"artist\":\"Artist \(id)\",\"thumbnail\":\"\($0)\"}" } ?? "null"
        return """
        {"session":{"id":\(id),"friend_id":7,"release_id":"r\(id)","medium":"vinyl","selection_mode":"tracks","played_at":"2026-10-27T19:00:00.000Z"},
         "selections":[],"track_events":[{"friend_id":7,"release_id":"r\(id)","track_id":"t\(id)","played_at":"2026-10-27T19:00:00.000Z","ordinal":0,
         "title_snapshot":"Track \(id)","album_snapshot":"Record \(id)","artist_snapshot":"Artist \(id)"}],"derived":{"is_full_album_spin":false},"album":\(album)}
        """
    }

    private func serve(spins: Int, ids: [Int]) {
        let recapJSON = recap(spins: spins)
        let body = "{\"items\":[\(ids.map { spin($0) }.joined(separator: ","))],\"next_cursor\":null}"
        WidgetStub.handler = { request in
            switch request.url?.path {
            case "/api/spins/recap": return (200, recapJSON)
            case "/api/spins": return (200, body)
            default: return (404, "")
            }
        }
    }

    func testLoadsTheMonthsStatsAndTheLastThreeSpins() async {
        serve(spins: 12, ids: [1, 2, 3])
        let covered = Data([1, 2, 3])
        let state = await loader(covers: { _ in covered }).load()
        guard case let .data(snapshot) = state else { return XCTFail("expected data, got \(state)") }
        XCTAssertEqual(snapshot.spins, 12)
        XCTAssertEqual(snapshot.hours, "≈1.5")
        XCTAssertEqual(snapshot.month, "2026-10")
        XCTAssertEqual(snapshot.latest.map(\.id), [1, 2, 3])
        XCTAssertEqual(snapshot.latest.first?.title, "Record 1")
        XCTAssertEqual(snapshot.latest.first?.artist, "Artist 1")
        XCTAssertEqual(snapshot.latest.first?.cover, covered)
        XCTAssertEqual(snapshot.fetchedAt, now)
        let spinsQuery = WidgetStub.requests.first { $0.url?.path == "/api/spins" }?.url?.query ?? ""
        XCTAssertTrue(spinsQuery.contains("friend_id=7"))
        XCTAssertTrue(spinsQuery.contains("limit=3"))
        let recapQuery = WidgetStub.requests.first { $0.url?.path == "/api/spins/recap" }?.url?.query ?? ""
        XCTAssertTrue(recapQuery.contains("month=2026-10"))
        XCTAssertEqual(loader().cachedSnapshot(), snapshot)
    }

    func testASpinWithoutACoverStillLoads() async {
        let recapJSON = recap(spins: 1)
        let body = "{\"items\":[\(spin(9, cover: false))],\"next_cursor\":null}"
        WidgetStub.handler = { request in request.url?.path == "/api/spins" ? (200, body) : (200, recapJSON) }
        let state = await loader(covers: { _ in XCTFail("no cover to fetch"); return nil }).load()
        guard case let .data(snapshot) = state else { return XCTFail("expected data") }
        XCTAssertNil(snapshot.latest.first?.cover)
        XCTAssertEqual(snapshot.latest.first?.title, "Record 9")
    }

    func testAMonthWithNoSpinsIsEmpty() async {
        serve(spins: 0, ids: [])
        let state = await loader().load()
        XCTAssertEqual(state, .empty(month: "2026-10"))
    }

    func testAFailedReadShowsTheLastGoodDataWithItsTime() async {
        serve(spins: 5, ids: [1])
        guard case let .data(good) = await loader().load() else { return XCTFail("expected data") }
        WidgetStub.handler = { _ in (500, "down") }
        now = now.addingTimeInterval(3600)
        let state = await loader().load()
        XCTAssertEqual(state, .stale(good))
    }

    func testAFailedReadWithNothingCachedIsOffline() async {
        WidgetStub.handler = { _ in (500, "down") }
        let state = await loader().load()
        XCTAssertEqual(state, .offline(lastGood: nil))
    }

    func testCachedDataFromAnotherMonthIsNotShownAsThisMonths() async {
        serve(spins: 5, ids: [1])
        guard case let .data(good) = await loader().load() else { return XCTFail("expected data") }
        WidgetStub.handler = { _ in (500, "down") }
        now = now.addingTimeInterval(40 * 86400)
        let state = await loader().load()
        XCTAssertEqual(state, .offline(lastGood: good.fetchedAt))
    }

    func testCachedDataFromAnotherLibraryIsNotShown() async {
        serve(spins: 5, ids: [1])
        guard case let .data(good) = await loader().load() else { return XCTFail("expected data") }
        defaults.set(8, forKey: SharedSettings.defaultFriendIDKey)
        WidgetStub.handler = { _ in (500, "down") }
        let state = await loader().load()
        XCTAssertEqual(state, .offline(lastGood: good.fetchedAt))
    }

    func testWithoutAServerOrLibraryTheWidgetAsksForSetup() async {
        defaults.removeObject(forKey: SharedSettings.defaultFriendIDKey)
        var state = await loader().load()
        XCTAssertEqual(state, .notConfigured)
        defaults.set(7, forKey: SharedSettings.defaultFriendIDKey)
        defaults.set("", forKey: SharedSettings.serverURLKey)
        state = await loader().load()
        XCTAssertEqual(state, .notConfigured)
        XCTAssertTrue(WidgetStub.requests.isEmpty)
    }

    func testTheTimelineAsksAgainAfterThirtyMinutes() {
        XCTAssertEqual(loader().timelineDate(), now.addingTimeInterval(1800))
    }

    func testACorruptCacheIsIgnored() {
        defaults.set(Data("nope".utf8), forKey: SpinsWidgetLoader.cacheKey)
        XCTAssertNil(loader().cachedSnapshot())
    }

    func testReloadTargetsTheSpinsWidgetKind() {
        let saved = WidgetReload.handler
        defer { WidgetReload.handler = saved }
        var kinds: [String] = []
        WidgetReload.handler = { kinds.append($0) }
        WidgetReload.spins()
        XCTAssertEqual(kinds, [SpinsWidgetKind.id])
        XCTAssertEqual(SpinsWidgetKind.url.absoluteString, "groovenet://spins")
        XCTAssertEqual(DeepLink.parse(SpinsWidgetKind.url), .spins(month: nil, friendID: nil))
    }
}

@MainActor
final class SharedSettingsTests: XCTestCase {
    private var legacyName = ""
    private var sharedName = ""
    private var legacy: UserDefaults!
    private var shared: UserDefaults!

    override func setUp() {
        legacyName = "legacy-\(UUID().uuidString)"
        sharedName = "shared-\(UUID().uuidString)"
        legacy = UserDefaults(suiteName: legacyName)
        shared = UserDefaults(suiteName: sharedName)
    }

    override func tearDown() {
        legacy.removePersistentDomain(forName: legacyName)
        shared.removePersistentDomain(forName: sharedName)
    }

    func testMigrationMovesTheOldKeysOnce() {
        legacy.set("groovenet.local:3000", forKey: SharedSettings.serverURLKey)
        legacy.set(7, forKey: SharedSettings.defaultFriendIDKey)
        legacy.set("adam", forKey: SharedSettings.defaultFriendNameKey)
        legacy.set(true, forKey: SharedSettings.autoplayEnabledKey)
        legacy.set("rounded", forKey: SharedSettings.fontChoiceKey)
        SharedSettings.migrateLegacyDefaults(from: legacy, to: shared)
        XCTAssertEqual(shared.string(forKey: SharedSettings.serverURLKey), "groovenet.local:3000")
        XCTAssertEqual(SharedSettings.defaultFriendID(in: shared), 7)
        XCTAssertEqual(shared.string(forKey: SharedSettings.defaultFriendNameKey), "adam")
        XCTAssertTrue(shared.bool(forKey: SharedSettings.autoplayEnabledKey))
        XCTAssertEqual(Theme.FontChoice.stored(in: shared), .rounded)
        XCTAssertNil(legacy.object(forKey: SharedSettings.serverURLKey))
        XCTAssertEqual(SharedSettings.serverURL(in: shared)?.host, "groovenet.local")

        // A later change in the old place is not carried over again.
        legacy.set("elsewhere", forKey: SharedSettings.serverURLKey)
        SharedSettings.migrateLegacyDefaults(from: legacy, to: shared)
        XCTAssertEqual(shared.string(forKey: SharedSettings.serverURLKey), "groovenet.local:3000")
    }

    func testMigrationKeepsValuesAlreadyInTheSharedSuite() {
        shared.set("new.example", forKey: SharedSettings.serverURLKey)
        legacy.set("old.example", forKey: SharedSettings.serverURLKey)
        SharedSettings.migrateLegacyDefaults(from: legacy, to: shared)
        XCTAssertEqual(shared.string(forKey: SharedSettings.serverURLKey), "new.example")
    }

    func testMigrationIgnoresSameDefaults() {
        legacy.set("x", forKey: SharedSettings.serverURLKey)
        SharedSettings.migrateLegacyDefaults(from: legacy, to: legacy)
        XCTAssertEqual(legacy.string(forKey: SharedSettings.serverURLKey), "x")
    }

    func testFriendIDAndServerURLAreUnsetByDefault() {
        XCTAssertNil(SharedSettings.defaultFriendID(in: shared))
        XCTAssertNil(SharedSettings.serverURL(in: shared))
        XCTAssertEqual(Theme.FontChoice.stored(in: shared), .system)
    }

    func testAppStateReadsAndWritesTheSharedSuite() {
        shared.set("https://groovenet.test", forKey: SharedSettings.serverURLKey)
        shared.set(4, forKey: SharedSettings.defaultFriendIDKey)
        let saved = WidgetReload.handler
        defer { WidgetReload.handler = saved }
        var reloads = 0
        WidgetReload.handler = { _ in reloads += 1 }

        let state = AppState(defaults: shared)
        XCTAssertEqual(state.serverURLString, "https://groovenet.test")
        XCTAssertEqual(state.defaultFriendID, 4)
        state.updateServerURL("https://other.test")
        state.defaultFriendID = 9
        XCTAssertEqual(shared.string(forKey: SharedSettings.serverURLKey), "https://other.test")
        XCTAssertEqual(shared.integer(forKey: SharedSettings.defaultFriendIDKey), 9)
        state.defaultFriendID = nil
        XCTAssertNil(shared.object(forKey: SharedSettings.defaultFriendIDKey))
        XCTAssertEqual(reloads, 3)
    }

    func testArtworkURLsResolveAgainstTheServer() {
        let server = URL(string: "https://groovenet.test")!
        XCTAssertEqual(ArtworkURL.normalized(from: "/covers/1.jpg", relativeTo: server)?.absoluteString, "https://groovenet.test/covers/1.jpg")
        XCTAssertEqual(ArtworkURL.normalized(from: "http://localhost:3000/c.jpg", relativeTo: server)?.host, "groovenet.test")
        XCTAssertEqual(ArtworkURL.normalized(from: "https://i.discogs.com/x.jpg", relativeTo: server)?.host, "i.discogs.com")
        XCTAssertNil(ArtworkURL.normalized(from: "  ", relativeTo: server))
    }
}
