import XCTest
@testable import DJPlaylistMobile

private final class RequestLog: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [URLRequest] = []
    var status = 200
    var failure: Error?
    func add(_ request: URLRequest) { lock.withLock { all.append(request) } }
    var requests: [URLRequest] { lock.withLock { all } }
}

private struct Offline: Error {}

final class ServerPushTokenSinkTests: XCTestCase {
    private let server = URL(string: "https://groovenet.example.ts.net")!
    private var defaults: UserDefaults!
    private var store: InMemoryTokenStore!
    private var log: RequestLog!

    override func setUp() {
        super.setUp()
        defaults = UserDefaults(suiteName: "push-sink-tests-\(UUID().uuidString)")
        store = InMemoryTokenStore(token: "HOUSEHOLD")
        log = RequestLog()
        defaults.set(server.absoluteString, forKey: PairedCredentials.pairedServerURLKey)
    }

    private func sink(environment: PushEnvironment? = nil) -> ServerPushTokenSink {
        let log = log!
        return ServerPushTokenSink(credentials: PairedCredentials(defaults: defaults, store: store), environment: environment) { request in
            log.add(request)
            if let failure = log.failure { throw failure }
            let response = HTTPURLResponse(url: request.url!, statusCode: log.status, httpVersion: nil, headerFields: nil)!
            return (Data(), response)
        }
    }

    private func body(_ request: URLRequest) throws -> [String: String] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: String])
    }

    func testRegistersTheStartTokenWithThePairedServer() async throws {
        await sink().pushToStartTokenChanged(Data([0xAB, 0x01]))
        let request = try XCTUnwrap(log.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "https://groovenet.example.ts.net/api/push/now-playing-tokens")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer HOUSEHOLD")
        XCTAssertEqual(try body(request), ["kind": "start", "token": "ab01", "server_url": server.absoluteString])
    }

    func testBothRegistrationsCarryTheBuildsPushEnvironment() async throws {
        let sink = sink(environment: .production)
        await sink.pushToStartTokenChanged(Data([0xAB]))
        await sink.sessionTokenChanged(Data([0x0F]), sessionID: "player-lounge", playerID: "lounge")
        XCTAssertEqual(log.requests.count, 2)
        for request in log.requests {
            XCTAssertEqual(try body(request)["environment"], "production")
        }
        log = RequestLog()
        await self.sink(environment: .sandbox).pushToStartTokenChanged(Data([0xAB]))
        XCTAssertEqual(try body(XCTUnwrap(log.requests.first))["environment"], "sandbox")
    }

    func testRegistersASessionTokenWithItsPlayer() async throws {
        await sink().sessionTokenChanged(Data([0x0F]), sessionID: "player-lounge", playerID: "lounge")
        XCTAssertEqual(try body(XCTUnwrap(log.requests.first)), [
            "kind": "session", "token": "0f", "player_id": "lounge", "session_id": "player-lounge",
            "server_url": server.absoluteString,
        ])
    }

    func testSendsNothingWhenNotPaired() async {
        store.delete()
        await sink().pushToStartTokenChanged(Data([1]))
        defaults.removeObject(forKey: PairedCredentials.pairedServerURLKey)
        await sink().unregisterAll()
        XCTAssertEqual(log.requests.count, 0)
    }

    func testDeletesAllTokensOrOnePlayersSessions() async throws {
        await sink().unregisterAll()
        await sink().unregister(playerID: "lounge")
        XCTAssertEqual(log.requests.map(\.httpMethod), ["DELETE", "DELETE"])
        XCTAssertEqual(try body(log.requests[0]), [:])
        XCTAssertEqual(try body(log.requests[1]), ["kind": "session", "player_id": "lounge"])
    }

    func testDeletesWithThePairingBeingForgotten() async throws {
        store.delete()
        let other = URL(string: "https://other.example.ts.net")!
        await sink().unregister(pairing: (other, "OLD"))
        let request = try XCTUnwrap(log.requests.first)
        XCTAssertEqual(request.url?.host, "other.example.ts.net")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer OLD")
    }

    func testSurvivesRefusalsAndFailures() async {
        log.status = 500
        await sink().pushToStartTokenChanged(Data([1]))
        log.failure = Offline()
        await sink().pushToStartTokenChanged(Data([1]))
        XCTAssertEqual(log.requests.count, 2)
    }
}
