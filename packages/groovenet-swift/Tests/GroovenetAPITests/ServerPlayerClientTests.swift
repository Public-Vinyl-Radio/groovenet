import Foundation
@testable import GroovenetAPI
import XCTest

// The players API over a stubbed URLSession: request shapes, errors, and the
// SSE streams read off `URLSession.bytes`. No request leaves the process.

let playerJSON = """
{"id":"lounge","name":"Lounge","engine_id":"primary","availability_policy":"ask","revision":3,
 "assigned_output":"speaker","state":{"queue":[{"id":"\(entryA)","track_id":"t1","friend_id":1,
 "title":"Track","artist":"Artist"}],"current_entry_id":"\(entryA)","status":"playing","position":12.5,
 "duration":300,"volume":30,"desired_output":"speaker","checkpoint":false,
 "engine_session":{"engine_id":"primary","itemId":4,"queueVersion":2,"instance":"0123456789abcdef0123456789abcdef","sequence":9},
 "error":{"code":"PLAYBACK_INTERRUPTED","message":"went away","output":{"id":"spk","name":null,
 "lost_at":"2026-11-21T01:47:41.000Z","reason":"some_new_reason","detail":null,"back_at":null,"retried":true}}}}
"""

let deviceJSON = """
{"id":"speaker","name":"Speaker","description":"Lounge amp","assigned_player_id":"lounge","desired_by":["lounge"],
 "observed":{"availability":"occupied","observed_at":"2026-11-21T01:47:41.000Z","source":"home_assistant",
 "sender_identity":"foreign","sender_engine_id":null,"entity_id":"media_player.lounge"}}
"""

final class ServerPlayerClientTests: XCTestCase {
    private func makePlayerClient(
        token: String? = "household-token",
        handler: @escaping (URLRequest) throws -> (Int, String)
    ) -> ServerPlayerClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PlayerStubProtocol.self]
        PlayerStubProtocol.handler = handler
        PlayerStubProtocol.requests = []
        addTeardownBlock {
            PlayerStubProtocol.handler = nil
            PlayerStubProtocol.requests = []
        }
        return ServerPlayerClient(
            serverURL: URL(string: "https://groovenet.test")!,
            session: URLSession(configuration: configuration),
            token: { token }
        )
    }

    func testListsPlayersWithTheBearerTokenAndDecodesLeniently() async throws {
        let client = makePlayerClient { request in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.absoluteString, "https://groovenet.test/api/players")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer household-token")
            return (200, #"{"players":[\#(playerJSON)]}"#)
        }

        let players = try await client.list()

        XCTAssertEqual(players.count, 1)
        let lounge = try XCTUnwrap(players.first)
        XCTAssertEqual(lounge.engineID, "primary")
        XCTAssertEqual(lounge.assignedOutput, "speaker")
        XCTAssertEqual(lounge.state.status, .playing)
        XCTAssertEqual(lounge.state.position, 12.5)
        XCTAssertEqual(lounge.state.queue.first?.trackID, "t1")
        XCTAssertEqual(lounge.state.engineSession?.itemID, 4)
        XCTAssertEqual(lounge.state.error?.output?.reason, "some_new_reason")
        XCTAssertEqual(lounge.state.error?.output?.retried, true)
        XCTAssertNil(lounge.state.error?.output?.name)
    }

    func testGetsOnePlayerWithoutATokenWhenNoneIsSet() async throws {
        let client = makePlayerClient(token: nil) { request in
            XCTAssertEqual(request.url?.path, "/api/players/lounge")
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            return (200, playerJSON)
        }
        let lounge = try await client.get("lounge")
        XCTAssertEqual(lounge.id, "lounge")
    }

    func testSkipsAnEmptyToken() async throws {
        let client = makePlayerClient(token: "") { request in
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            return (200, playerJSON)
        }
        _ = try await client.get("lounge")
    }

    func testListsDevicesWithTheirObservedAvailability() async throws {
        let client = makePlayerClient { request in
            XCTAssertEqual(request.url?.path, "/api/players/lounge/devices")
            // A field a newer server adds is ignored.
            let newer = deviceJSON.replacingOccurrences(of: #""entity_id":"#, with: #""future_field":1,"entity_id":"#)
            return (200, #"{"devices":[\#(newer)]}"#)
        }
        let devices = try await client.devices("lounge")
        XCTAssertEqual(devices.first?.observed.availability, .occupied)
        XCTAssertEqual(devices.first?.observed.senderIdentity, "foreign")
        XCTAssertEqual(devices.first?.observed.entityID, "media_player.lounge")
        XCTAssertEqual(devices.first?.assignedPlayerID, "lounge")
        XCTAssertEqual(devices.first?.description, "Lounge amp")
    }

    func testPostsACommandWithItsRevisionAndDecodesTheTransfer() async throws {
        let client = makePlayerClient { request in
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.url?.path, "/api/players/lounge/commands")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
            let body = try JSONSerialization.jsonObject(with: try XCTUnwrap(request.bodyData)) as! NSObject
            XCTAssertEqual(body, json(["type": "pause", "expected_revision": 3]))
            return (200, #"{"player":\#(playerJSON),"transfer":{"from_player":\#(playerJSON),"detached":true,"attached":false,"error":{"code":"X","message":"m"}}}"#)
        }
        let outcome = try await client.command("lounge", ServerPlayerCommandRequest(.pause, expectedRevision: 3))
        XCTAssertEqual(outcome.player.revision, 3)
        XCTAssertEqual(outcome.transfer?.detached, true)
        XCTAssertEqual(outcome.transfer?.error, ServerPlayerTransfer.Failure(code: "X", message: "m"))
    }

    func testReadsTheRefusalCodeAndMessageFromTheBody() async {
        let client = makePlayerClient { _ in
            (409, #"{"error":"Speaker availability is unknown","code":"AVAILABILITY_UNKNOWN"}"#)
        }
        do {
            _ = try await client.command("lounge", ServerPlayerCommandRequest(.play()))
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(
                error as? ServerPlayerAPIError,
                ServerPlayerAPIError(status: 409, code: "AVAILABILITY_UNKNOWN", message: "Speaker availability is unknown")
            )
            XCTAssertEqual(error.localizedDescription, "Speaker availability is unknown")
        }
    }

    func testFallsBackToMessageThenTheStatus() {
        XCTAssertEqual(ServerPlayerAPIError(status: 400, body: Data(#"{"message":"bad"}"#.utf8)).message, "bad")
        XCTAssertEqual(ServerPlayerAPIError(status: 502, body: Data("<html>".utf8)).message, "HTTP 502")
        XCTAssertNil(ServerPlayerAPIError(status: 502, body: Data()).code)
    }

    func testReportsMalformedBodiesAsDecodingErrors() async {
        let client = makePlayerClient { _ in (200, #"{"players":[{}]}"#) }
        do {
            _ = try await client.list()
            XCTFail("expected a decoding error")
        } catch APIError.decodingError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testMapsTransportFailuresAndCancellation() async {
        let failing = makePlayerClient { _ in throw URLError(.cannotConnectToHost) }
        do {
            _ = try await failing.get("lounge")
            XCTFail("expected a network error")
        } catch APIError.networkError {
        } catch {
            XCTFail("unexpected \(error)")
        }
        let cancelled = makePlayerClient { _ in throw URLError(.cancelled) }
        do {
            _ = try await cancelled.get("lounge")
            XCTFail("expected cancellation")
        } catch is CancellationError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testRejectsANonHTTPResponse() async {
        let client = makePlayerClient { _ in (0, "{}") }
        do {
            _ = try await client.get("lounge")
            XCTFail("expected an invalid response")
        } catch APIError.invalidResponse {
        } catch {
            XCTFail("unexpected \(error)")
        }
        do {
            for try await _ in client.events("lounge") {}
            XCTFail("expected an invalid response")
        } catch APIError.invalidResponse {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testThePathReplacesTheServerURLsPath() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PlayerStubProtocol.self]
        PlayerStubProtocol.handler = { request in
            XCTAssertEqual(request.url?.absoluteString, "https://groovenet.test:3000/api/players/lounge")
            return (200, playerJSON)
        }
        defer { PlayerStubProtocol.handler = nil }
        let client = ServerPlayerClient(
            serverURL: URL(string: "https://groovenet.test:3000/ignored/?q=1")!,
            session: URLSession(configuration: configuration)
        )
        _ = try await client.get("lounge")
    }

    func testEncodesThePlayerIDInThePath() {
        XCTAssertEqual(ServerPlayerClient.path("lounge"), "/api/players/lounge")
        XCTAssertEqual(ServerPlayerClient.path("a/b c"), "/api/players/a%2Fb%20c")
    }

    func testBuildsFromAnAPIClientsServer() {
        let api = APIClient(serverURL: URL(string: "https://home.test:3000")!)
        XCTAssertEqual(ServerPlayerClient(api: api).baseURL, api.baseURL)
    }

    // MARK: Streams

    private func snapshotData(sequence: Int, revision: Int = 3) -> String {
        let player = playerJSON.replacingOccurrences(of: "\"revision\":3", with: "\"revision\":\(revision)")
            .replacingOccurrences(of: "\n", with: "")
        return #"{"type":"snapshot","player":\#(player),"worker_instance":"\#(workerA)","sequence":\#(sequence)}"#
    }

    func testStreamsOnePlayersSnapshotsAndPositionsSkippingHeartbeatsAndOtherEvents() async throws {
        let position = #"{"type":"position","player_id":"lounge","revision":3,"current_entry_id":null,"position":20,"duration":null,"observed_at":"now","worker_instance":"\#(workerA)","sequence":2}"#
        let body = """
        : heartbeat

        event: snapshot
        data: \(snapshotData(sequence: 1))

        event: ignored
        data: {}

        event: position\r
        data: \(position)\r
        \r

        """
        let client = makePlayerClient { request in
            XCTAssertEqual(request.url?.path, "/api/players/lounge/events")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "text/event-stream")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer household-token")
            return (200, body)
        }
        var events: [ServerPlayerStreamEvent] = []
        for try await event in client.events("lounge") { events.append(event) }
        XCTAssertEqual(events.map(\.sequence), [1, 2])
        XCTAssertEqual(events.map(\.workerInstance), [workerA, workerA])
        guard case let .position(tick) = events[1] else { return XCTFail("expected a position") }
        XCTAssertEqual(tick.position, 20)
        XCTAssertNil(tick.currentEntryID)
    }

    func testStreamsAllPlayers() async throws {
        let players = #"{"type":"players","players":[],"worker_instance":"\#(workerA)","sequence":1}"#
        let client = makePlayerClient { request in
            XCTAssertEqual(request.url?.path, "/api/players/events")
            return (200, "event: players\ndata: \(players)\n\nevent: snapshot\ndata: \(self.snapshotData(sequence: 2))\n\n")
        }
        var events: [ServerPlayersStreamEvent] = []
        for try await event in client.allEvents() { events.append(event) }
        XCTAssertEqual(events.count, 2)
        guard case let .players(first) = events[0], case let .snapshot(second) = events[1] else {
            return XCTFail("unexpected \(events)")
        }
        XCTAssertEqual(first.players, [])
        XCTAssertEqual(second.sequence, 2)
    }

    func testEndsTheStreamOnAMalformedOrMistypedEvent() async {
        for data in [#"{"type":"snapshot"}"#, #"{"type":"players","players":[],"worker_instance":"w","sequence":1}"#, "nope"] {
            let client = makePlayerClient { _ in (200, "event: snapshot\ndata: \(data)\n\n") }
            do {
                for try await _ in client.events("lounge") {}
                XCTFail("expected a decoding error for \(data)")
            } catch APIError.decodingError {
            } catch {
                XCTFail("unexpected \(error)")
            }
        }
        let client = makePlayerClient { _ in (200, "event: snapshot\ndata: {\"type\":\"position\"}\n\n") }
        do {
            for try await _ in client.allEvents() {}
            XCTFail("expected a decoding error")
        } catch APIError.decodingError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testThrowsTheRefusalWhenTheStreamIsRejected() async {
        let client = makePlayerClient { _ in (401, #"{"error":"Unauthorized","code":"UNAUTHORIZED"}"#) }
        do {
            for try await _ in client.events("lounge") {}
            XCTFail("expected a refusal")
        } catch {
            XCTAssertEqual(error as? ServerPlayerAPIError, ServerPlayerAPIError(status: 401, code: "UNAUTHORIZED", message: "Unauthorized"))
        }
    }

    @MainActor
    func testSubscribeRelaysEventsThenReportsTheEndedStream() async {
        let client = makePlayerClient { _ in (200, "event: snapshot\ndata: \(self.snapshotData(sequence: 1))\n\n") }
        var events: [ServerPlayerStreamEvent] = []
        var ended: [Error?] = []
        _ = client.subscribe("lounge", onEvent: { events.append($0) }, onDisconnect: { ended.append($0) })
        await until { !ended.isEmpty }
        XCTAssertEqual(events.map(\.sequence), [1])
        XCTAssertEqual(ended.first??.localizedDescription, "Remote event connection lost.")
        XCTAssertEqual(ended.first as? ServerPlayerStreamError, .ended)
    }

    @MainActor
    func testSubscribeAllReportsAFailedStream() async {
        let client = makePlayerClient { _ in (503, #"{"error":"Player worker unavailable","code":"WORKER_UNAVAILABLE"}"#) }
        var ended: [Error?] = []
        _ = client.subscribeAll(onEvent: { _ in XCTFail("no events") }, onDisconnect: { ended.append($0) })
        await until { !ended.isEmpty }
        XCTAssertEqual((ended.first as? ServerPlayerAPIError)?.code, "WORKER_UNAVAILABLE")
    }

    @MainActor
    func testUnsubscribingReportsNothing() async throws {
        var continuation: AsyncThrowingStream<Int, Error>.Continuation!
        let stream = AsyncThrowingStream<Int, Error> { continuation = $0 }
        var events: [Int] = []
        var ended = 0
        let stop = ServerPlayerClient.relay(stream, onEvent: { events.append($0) }, onDisconnect: { _ in ended += 1 })
        continuation.yield(1)
        await until { events == [1] }
        stop()
        continuation.yield(2)
        continuation.finish(throwing: TestError("late"))
        await drain()
        XCTAssertEqual(events, [1])
        XCTAssertEqual(ended, 0)
        let finished = AsyncThrowingStream<Int, Error> { $0.finish() }
        let stopped = ServerPlayerClient.relay(finished, onEvent: { _ in }, onDisconnect: { _ in ended += 1 })
        stopped()
        await drain()
        XCTAssertEqual(ended, 0)
    }
}

extension URLRequest {
    /// URLProtocol sees the body as a stream.
    var bodyData: Data? {
        if let httpBody { return httpBody }
        guard let stream = httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}

final class PlayerStubProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) throws -> (Int, String))?
    nonisolated(unsafe) static var requests: [URLRequest] = []

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.requests.append(request)
        do {
            let handler = try XCTUnwrap(Self.handler)
            let (status, body) = try handler(request)
            let url = try XCTUnwrap(request.url)
            // Status 0 answers with a bare URLResponse, as a non-HTTP scheme would.
            let response: URLResponse = status == 0
                ? URLResponse(url: url, mimeType: nil, expectedContentLength: body.utf8.count, textEncodingName: nil)
                : try XCTUnwrap(HTTPURLResponse(
                    url: url,
                    statusCode: status,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                ))
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}
