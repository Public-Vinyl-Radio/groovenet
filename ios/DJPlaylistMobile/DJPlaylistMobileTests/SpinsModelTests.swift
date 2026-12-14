import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

private final class SpinsStub: URLProtocol {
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
final class SpinsModelTests: XCTestCase {
    private let utc = TimeZone(identifier: "UTC")!
    private let now = Date(timeIntervalSince1970: 1_793_200_000) // 2026-10-28

    override func setUp() {
        SpinsStub.handler = nil
        SpinsStub.requests = []
    }

    private func makeModel(month: String? = nil) -> SpinsModel {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [SpinsStub.self]
        let client = APIClient(serverURL: URL(string: "https://groovenet.test")!, session: URLSession(configuration: configuration))
        return SpinsModel(service: PlaylistService(client: client), friendID: 7, month: month, timeZone: utc, now: { self.now })
    }

    private func spin(_ id: Int, at: String = "2026-10-27T19:00:00.000Z") -> String {
        """
        {"session":{"id":\(id),"friend_id":7,"release_id":"r\(id)","medium":"vinyl","selection_mode":"tracks","played_at":"\(at)"},
         "selections":[],"track_events":[{"friend_id":7,"release_id":"r\(id)","track_id":"t\(id)","played_at":"\(at)","ordinal":0,
         "position_snapshot":"A1","title_snapshot":"Track \(id)"}],"derived":{"is_full_album_spin":false},"album":null}
        """
    }

    private func page(_ ids: [Int], next: String?) -> String {
        "{\"items\":[\(ids.map { spin($0) }.joined(separator: ","))],\"limit\":50,\"offset\":0,\"next_cursor\":\(next.map { "\"\($0)\"" } ?? "null")}"
    }

    private let recapJSON = """
    {"stats":{"spins":{"value":2,"previous":0},"hours":{"value":1,"previous":0},"records_pulled":{"value":2,"previous":0},
     "new_to_rotation":{"value":1,"previous":0},"hours_known_share":1,"hours_known_spins":2},
     "split":{"vinyl":2,"digital":0},"genre_mix":{"current":[],"previous":[]}}
    """

    private func route(spins: @escaping (URLRequest) -> (Int, String)) {
        SpinsStub.handler = { [recapJSON] request in
            let path = request.url?.path ?? ""
            if path == "/api/spins/recap" { return (200, recapJSON) }
            if path == "/api/spins" { return spins(request) }
            return (204, "")
        }
    }

    func testStartsOnTheCurrentMonthAndLoadsRecapAndLog() async {
        route { _ in (200, self.page([1, 2], next: nil)) }
        let model = makeModel()
        XCTAssertEqual(model.month, "2026-10")
        XCTAssertTrue(model.isCurrentMonth)
        XCTAssertFalse(model.canGoForward)
        XCTAssertEqual(model.recapTitle, "OCTOBER SO FAR")
        await model.load()
        XCTAssertEqual(model.entries.count, 2)
        XCTAssertEqual(model.logState, .loaded)
        XCTAssertEqual(model.recap.value?.split.vinyl, 2)
        XCTAssertFalse(model.hasMore)
        XCTAssertFalse(model.isEmpty)
        XCTAssertEqual(model.days.first?.spinCount, 2)
        let query = SpinsStub.requests.first { $0.url?.path == "/api/spins" }?.url?.query ?? ""
        XCTAssertTrue(query.contains("friend_id=7"))
        XCTAssertTrue(query.contains("from=2026-10-01T00:00:00.000Z"))
        XCTAssertTrue(query.contains("to=2026-10-31T23:59:59.999Z"))
        XCTAssertTrue(query.contains("limit=50"))
        XCTAssertFalse(query.contains("medium="))
    }

    func testAnEarlierMonthIsARecapAndNextStopsAtTheCurrentMonth() async {
        route { _ in (200, self.page([], next: nil)) }
        let model = makeModel(month: "2026-09")
        XCTAssertEqual(model.recapTitle, "SEPTEMBER RECAP")
        XCTAssertTrue(model.canGoForward)
        await model.shift(by: 1)
        XCTAssertEqual(model.month, "2026-10")
        await model.shift(by: 1)
        XCTAssertEqual(model.month, "2026-10")
        await model.shift(by: -1)
        XCTAssertEqual(model.month, "2026-09")
        await model.select(month: "2026-09")
        XCTAssertTrue(model.isEmpty)
        XCTAssertEqual(makeModel(month: "2030-01").month, "2026-10")
    }

    func testTheSourceFilterPassesMediumAndReloadsOnlyOnChange() async {
        route { _ in (200, self.page([1], next: nil)) }
        let model = makeModel()
        await model.select(source: .all)
        XCTAssertTrue(SpinsStub.requests.isEmpty)
        await model.select(source: .digital)
        XCTAssertEqual(SpinsStub.requests.last?.url?.query?.contains("medium=digital"), true)
        XCTAssertEqual(SpinSourceFilter.digital.medium, "digital")
        XCTAssertNil(SpinSourceFilter.all.medium)
        XCTAssertEqual(SpinSourceFilter.vinyl.title, "Vinyl")
        XCTAssertEqual(SpinSourceFilter.vinyl.id, "vinyl")
    }

    func testLoadMoreFollowsTheCursorAndDropsRepeats() async {
        route { request in
            request.url?.query?.contains("cursor=c1") == true
                ? (200, self.page([2, 3], next: nil))
                : (200, self.page([1, 2], next: "c1"))
        }
        let model = makeModel()
        await model.loadLog()
        XCTAssertTrue(model.hasMore)
        await model.loadMore()
        XCTAssertEqual(model.entries.map(\.session.id), [1, 2, 3])
        XCTAssertFalse(model.hasMore)
        await model.loadMore()
        XCTAssertEqual(model.entries.count, 3)
    }

    func testALoadMoreFailureKeepsTheLogAndCanRetry() async {
        var fail = true
        route { request in
            if request.url?.query?.contains("cursor=") == true {
                return fail ? (500, #"{"error":"boom"}"#) : (200, self.page([2], next: nil))
            }
            return (200, self.page([1], next: "c1"))
        }
        let model = makeModel()
        await model.loadLog()
        await model.loadMore()
        XCTAssertNotNil(model.moreError)
        XCTAssertEqual(model.entries.count, 1)
        XCTAssertTrue(model.hasMore)
        fail = false
        await model.loadMore()
        XCTAssertNil(model.moreError)
        XCTAssertEqual(model.entries.count, 2)
    }

    func testALogFailureIsInlineAndRetryable() async {
        var fail = true
        route { _ in fail ? (500, #"{"error":"down"}"#) : (200, self.page([1], next: nil)) }
        let model = makeModel()
        await model.load()
        if case .failed = model.logState {} else { XCTFail("expected a failure") }
        XCTAssertTrue(model.entries.isEmpty)
        XCTAssertFalse(model.isEmpty)
        fail = false
        await model.loadLog()
        XCTAssertEqual(model.logState, .loaded)
    }

    func testARecapFailureLeavesTheLogAlone() async {
        SpinsStub.handler = { request in
            request.url?.path == "/api/spins/recap" ? (500, #"{"error":"x"}"#) : (200, self.page([1], next: nil))
        }
        let model = makeModel()
        await model.load()
        if case .failed = model.recap {} else { XCTFail("expected a recap failure") }
        XCTAssertEqual(model.entries.count, 1)
    }

    func testDeleteRefreshesTheLogAndRecap() async throws {
        var deleted = false
        SpinsStub.handler = { request in
            let path = request.url?.path ?? ""
            if request.httpMethod == "DELETE" { deleted = true; return (200, #"{"success":true}"#) }
            if path == "/api/spins/recap" { return (200, self.recapJSON) }
            return (200, self.page(deleted ? [2] : [1, 2], next: nil))
        }
        let model = makeModel()
        await model.load()
        let first = try XCTUnwrap(model.entries.first)
        let ok = await model.delete(first)
        XCTAssertTrue(ok)
        XCTAssertEqual(model.entries.map(\.session.id), [2])
        XCTAssertEqual(SpinsStub.requests.filter { $0.httpMethod == "DELETE" }.first?.url?.query, "friend_id=7")
        XCTAssertEqual(SpinsStub.requests.filter { $0.httpMethod == "DELETE" }.first?.url?.path, "/api/spins/1")
    }

    func testAFailedDeleteReportsAndKeepsTheLog() async throws {
        SpinsStub.handler = { request in
            if request.httpMethod == "DELETE" { return (500, #"{"error":"nope"}"#) }
            return request.url?.path == "/api/spins/recap" ? (200, self.recapJSON) : (200, self.page([1], next: nil))
        }
        let model = makeModel()
        await model.load()
        let ok = await model.delete(try XCTUnwrap(model.entries.first))
        XCTAssertFalse(ok)
        XCTAssertNotNil(model.deleteError)
        XCTAssertEqual(model.entries.count, 1)
        model.clearDeleteError()
        XCTAssertNil(model.deleteError)
    }

    func testTrackStatsRequest() async throws {
        SpinsStub.handler = { _ in (200, #"{"play_count":3,"last_played_at":"2026-10-27T19:00:00.000Z"}"#) }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [SpinsStub.self]
        let client = APIClient(serverURL: URL(string: "https://groovenet.test")!, session: URLSession(configuration: configuration))
        let stats = try await PlaylistService(client: client).fetchSpinTrackStats(friendID: 7, trackID: "a b")
        XCTAssertEqual(stats.playCount, 3)
        XCTAssertEqual(SpinsStub.requests.last?.url?.path, "/api/spins/track-stats")
        XCTAssertEqual(SpinsStub.requests.last?.url?.query, "friend_id=7&track_id=a%20b")
    }
}
