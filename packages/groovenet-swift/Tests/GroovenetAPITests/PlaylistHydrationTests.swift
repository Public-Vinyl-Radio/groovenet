import Foundation
@testable import GroovenetAPI
import XCTest

/// The playlist "Argentina" (#1618): 13 references, all friend 6, hydrated over a fake server.
final class PlaylistHydrationTests: XCTestCase {
    /// Positions 0–12 as prod stores them; titles are what the batch returns.
    static let argentina: [(id: String, title: String)] = [
        ("28106221-B3", "Tu Órbita"), ("34956911-A1", "Tabú"), ("1001-A1", "Tres"), ("1001-A2", "Cuatro"),
        ("1001-B1", "Cinco"), ("1001-B2", "Seis"), ("1002-A1", "Siete"), ("1002-A2", "Ocho"),
        ("1002-B1", "Nueve"), ("1002-B2", "Diez"), ("1003-A1", "Once"), ("1003-A2", "Doce"),
        ("7067849-A3", "Viejas Mascarillas"),
    ]

    static func referencesJSON(_ entries: [(id: String, title: String)] = argentina, shuffled: Bool = false) -> String {
        var refs = entries.enumerated().map { index, entry in
            #"{"track_id":"\#(entry.id)","friend_id":6,"position":\#(index)}"#
        }
        if shuffled { refs.reverse() }
        return #"{"playlist_id":184,"playlist_name":"Argentina","owner_id":"u1","owner_name":null,"visibility":"private","tracks":[\#(refs.joined(separator: ","))]}"#
    }

    /// A track row as `GET /api/tracks/{id}` and the batch send it, with the nulls the failing rows had.
    static func trackJSON(_ id: String, title: String, nulls: Bool = true) -> String {
        let nullable = nulls
            ? #""youtube_url":null,"soundcloud_url":null,"key_confidence":null"#
            : #""youtube_url":"https://youtu.be/x","soundcloud_url":"https://soundcloud.com/x","key_confidence":0.8"#
        return """
            {"id":1,"track_id":"\(id)","friend_id":6,"title":"\(title)","artist":"Los Argentinos","album":"Disco",
             "year":"1975","original_year":null,"styles":["Folk"],"genres":["Latin"],"duration":"3:41",
             "duration_seconds":221,"position":"A3","discogs_url":"https://www.discogs.com/release/1",
             "apple_music_url":null,"spotify_url":null,"album_thumbnail":"https://i.discogs.com/a.jpg",
             "local_audio_url":null,"bpm":null,"key":null,"danceability":null,"mood_happy":null,
             "mood_sad":null,"mood_relaxed":null,"mood_aggressive":null,"notes":null,"local_tags":null,
             "release_id":"1","library_identifier":"ARG-007","has_vectors":false,"track_genres":[],
             "artist_credits":[{"id":3,"name":"Los Argentinos"}],"rating":null,"bpm_confidence":null,
             "audio_files":[],\(nullable)}
            """
    }

    func testRecordedPayloadsDecodeWithAndWithoutTheNullableFields() throws {
        for nulls in [true, false] {
            let track = try JSONDecoder().decode(
                Track.self, from: Data(Self.trackJSON("34956911-A1", title: "Tabú", nulls: nulls).utf8)
            )
            XCTAssertEqual(track.title, "Tabú")
            XCTAssertEqual(track.artist, "Los Argentinos")
            XCTAssertEqual(track.physicalIdentifier, "ARG-007")
            XCTAssertEqual(track.keyConfidence, nulls ? nil : 0.8)
        }
    }

    /// The v0.4.9 failure: the load is cancelled mid-flight after one fast entry finished. It must throw,
    /// not hand back a half-hydrated list for the screen to show.
    func testACancelledLoadThrowsInsteadOfReturningReferences() async throws {
        let server = FakeServer { request in
            switch (request.httpMethod, request.url?.path) {
            case ("GET", "/api/playlists/184/tracks"):
                return .init(body: Self.referencesJSON())
            default:
                return .init(body: "[]", delay: 5)
            }
        }
        let client = server.client()
        let load = Task { try await client.fetchTracks(for: 184) }
        try await Task.sleep(nanoseconds: 300_000_000)
        load.cancel()
        do {
            let tracks = try await load.value
            XCTFail("A cancelled load returned \(tracks.count) tracks, \(tracks.filter { $0.title != nil }.count) hydrated")
        } catch is CancellationError {
            // Expected.
        }
    }

    /// Answers the batch with the rows it was asked for, in `order`, minus `omit`; single GETs from `singles`.
    static func batchServer(
        references: String = referencesJSON(),
        titles: [String: String] = Dictionary(uniqueKeysWithValues: argentina.map { ($0.id, $0.title) }),
        omit: Set<String> = [],
        batchStatus: Int = 200,
        reverseBatch: Bool = true,
        batchDelay: TimeInterval = 0,
        singles: @escaping @Sendable (String) -> FakeServer.Response = { _ in .init(status: 404, body: #"{"error":"Track not found"}"#) }
    ) -> FakeServer {
        FakeServer { request in
            switch (request.httpMethod, request.url?.path) {
            case ("GET", "/api/playlists/184/tracks"):
                return .init(body: references)
            case ("POST", "/api/tracks/batch"):
                guard batchStatus == 200 else {
                    return .init(status: batchStatus, body: #"{"error":"Token scope does not allow this request"}"#, delay: batchDelay)
                }
                var rows = FakeServer.batchRefs(of: request)
                    .filter { !omit.contains($0.0) }
                    .map { trackJSON($0.0, title: titles[$0.0] ?? $0.0) }
                if reverseBatch { rows.reverse() }
                return .init(body: "[\(rows.joined(separator: ","))]", delay: batchDelay)
            case let ("GET", path?) where path.hasPrefix("/api/tracks/"):
                return singles(String(path.dropFirst("/api/tracks/".count)))
            default:
                return .init(status: 500, body: "unexpected \(request.httpMethod ?? "") \(request.url?.path ?? "")")
            }
        }
    }

    func testArgentinaHydratesInOneBatchInPlaylistOrder() async throws {
        // The server sends the references out of order and the batch answers in reverse.
        let server = Self.batchServer(references: Self.referencesJSON(shuffled: true))
        let tracks = try await server.client().fetchTracks(for: 184)

        XCTAssertEqual(tracks.map(\.trackID), Self.argentina.map(\.id))
        XCTAssertEqual(tracks.map(\.title), Self.argentina.map(\.title))
        XCTAssertEqual(tracks.first?.title, "Tu Órbita")
        XCTAssertEqual(tracks.last?.title, "Viejas Mascarillas")
        XCTAssertFalse(tracks.contains(where: \.isUnavailable))
        XCTAssertEqual(tracks.first?.position, "A3", "the record side, not the playlist slot")
        XCTAssertEqual(tracks.first?.physicalIdentifier, "ARG-007")
        XCTAssertEqual(server.paths("POST"), ["/api/tracks/batch"])
        XCTAssertEqual(server.paths("GET"), ["/api/playlists/184/tracks"])
        let batch = try XCTUnwrap(server.requests.first { $0.httpMethod == "POST" })
        XCTAssertEqual(FakeServer.batchRefs(of: batch).map(\.0), Self.argentina.map(\.id))
        XCTAssertEqual(Set(FakeServer.batchRefs(of: batch).map(\.1)), [6])
    }

    func testEntriesTheBatchOmitsAreFetchedOneByOneAndOthersShowAsUnavailable() async throws {
        let server = Self.batchServer(omit: ["34956911-A1", "1002-A1"]) { id in
            id == "34956911-A1"
                ? .init(body: Self.trackJSON(id, title: "Tabú"))
                : .init(status: 404, body: #"{"error":"Track not found"}"#)
        }
        let tracks = try await server.client().fetchTracks(for: 184)

        XCTAssertEqual(tracks.map(\.trackID), Self.argentina.map(\.id))
        XCTAssertEqual(tracks[1].title, "Tabú")
        XCTAssertTrue(tracks[6].isUnavailable)
        XCTAssertNil(tracks[6].position, "a playlist slot is not a record side")
        XCTAssertEqual(tracks[6].friendID, 6)
        XCTAssertEqual(tracks.filter(\.isUnavailable).count, 1)
        XCTAssertEqual(
            Set(server.paths("GET").filter { $0 != "/api/playlists/184/tracks" }),
            ["/api/tracks/34956911-A1", "/api/tracks/1002-A1"]
        )
    }

    func testARefusedBatchFallsBackToSingleRequestsWithBoundedConcurrency() async throws {
        let server = Self.batchServer(batchStatus: 403) { id in
            .init(body: Self.trackJSON(id, title: Self.argentina.first { $0.id == id }!.title), delay: 0.05)
        }
        let tracks = try await server.client().fetchTracks(for: 184)

        XCTAssertEqual(tracks.map(\.title), Self.argentina.map(\.title))
        XCTAssertEqual(server.paths("GET").count, 14)
        XCTAssertLessThanOrEqual(server.maxInFlight, APIClient.singleTrackConcurrency)
    }

    func testAnUnreadableBatchRowCostsOnlyThatEntry() async throws {
        let server = FakeServer { request in
            switch (request.httpMethod, request.url?.path) {
            case ("GET", "/api/playlists/184/tracks"):
                return .init(body: Self.referencesJSON(Array(Self.argentina.prefix(2))))
            case ("POST", "/api/tracks/batch"):
                return .init(body: "[\(Self.trackJSON("28106221-B3", title: "Tu Órbita")),{\"friend_id\":6}]")
            case ("GET", "/api/tracks/34956911-A1"):
                return .init(body: #"{"track_id":"34956911-A1","friend_id":6,"title":"Tabú"}"#)
            default:
                return .init(status: 500, body: "unexpected")
            }
        }
        let tracks = try await server.client().fetchTracks(for: 184)
        XCTAssertEqual(tracks.map(\.title), ["Tu Órbita", "Tabú"])
        XCTAssertNil(tracks[1].position, "slot 1 is not a record side")
    }

    func testALargePlaylistIsBatchedInChunksAndKeepsItsOrder() async throws {
        let entries = (0 ..< 250).map { (id: "big-\($0)", title: "Track \($0)") }
        let server = Self.batchServer(
            references: Self.referencesJSON(entries, shuffled: true),
            titles: Dictionary(uniqueKeysWithValues: entries.map { ($0.id, $0.title) })
        )
        let tracks = try await server.client().fetchTracks(for: 184)

        XCTAssertEqual(tracks.map(\.trackID), entries.map(\.id))
        XCTAssertFalse(tracks.contains(where: \.isUnavailable))
        let batches = server.requests.filter { $0.httpMethod == "POST" }.map { FakeServer.batchRefs(of: $0).count }
        XCTAssertEqual(batches, [100, 100, 50])
    }

    func testARepeatedEntryIsAskedForOnceAndShownTwice() async throws {
        let entries = [Self.argentina[0], Self.argentina[1], Self.argentina[0]]
        let server = Self.batchServer(references: Self.referencesJSON(entries))
        let tracks = try await server.client().fetchTracks(for: 184)

        XCTAssertEqual(tracks.map(\.title), ["Tu Órbita", "Tabú", "Tu Órbita"])
        let batch = try XCTUnwrap(server.requests.first { $0.httpMethod == "POST" })
        XCTAssertEqual(FakeServer.batchRefs(of: batch).count, 2)
    }

    func testCancellingWhileFetchingSinglesThrows() async throws {
        let server = Self.batchServer(batchStatus: 403) { id in
            .init(body: Self.trackJSON(id, title: id), delay: 5)
        }
        let client = server.client()
        let load = Task { try await client.fetchTracks(for: 184) }
        try await Task.sleep(nanoseconds: 300_000_000)
        load.cancel()
        do {
            _ = try await load.value
            XCTFail("A cancelled load returned tracks")
        } catch is CancellationError {}
    }

    func testAnOfflineSnapshotNeedsEveryTrack() async throws {
        let server = Self.batchServer(omit: ["1002-A1"])
        do {
            _ = try await server.client().fetchPlaylistDetails(for: 184, requireTrackDetails: true)
            XCTFail("An unavailable entry must fail the snapshot")
        } catch APIError.serverError(let status, _) {
            XCTAssertEqual(status, 404)
        }

        let complete = try await Self.batchServer().client().fetchPlaylistDetails(for: 184, requireTrackDetails: true)
        XCTAssertEqual(complete.playlistName, "Argentina")
        XCTAssertEqual(complete.tracks.map(\.trackID), Self.argentina.map(\.id))
    }

    func testAnOmittedEntryWithoutAnAnswerStillFailsTheSnapshot() async throws {
        // The batch omits it and the single GET is cancelled by nobody but fails with a transport error.
        let server = Self.batchServer(omit: ["1002-A1"]) { _ in .init(body: "", error: URLError(.timedOut)) }
        do {
            _ = try await server.client().fetchPlaylistDetails(for: 184, requireTrackDetails: true)
            XCTFail("expected a network error")
        } catch APIError.networkError {}
    }

    func testAddingATrackPatchesReferencesWithoutLoadingDetails() async throws {
        let patched = PatchRecorder()
        let server = FakeServer { request in
            switch (request.httpMethod, request.url?.path) {
            case ("GET", "/api/playlists/184/tracks"):
                return .init(body: Self.referencesJSON(Array(Self.argentina.prefix(3)), shuffled: true))
            case ("PATCH", "/api/playlists"):
                patched.set(FakeServer.batchRefs(of: request).map(\.0))
                return .init(status: 204, body: "")
            default:
                return .init(status: 500, body: "unexpected")
            }
        }
        try await server.client().addTrackToPlaylist(playlistID: 184, trackID: "new-1", friendID: 6)
        XCTAssertEqual(patched.value, Self.argentina.prefix(3).map(\.id) + ["new-1"])
        XCTAssertTrue(server.paths("POST").isEmpty)
    }

    func testALegacyArrayOfFullTracksKeepsItsOrder() {
        let tracks = [
            Track(trackID: "b", friendID: 6, releaseID: nil, position: "2", title: "B", artist: nil, albumName: nil,
                  physicalIdentifier: nil, duration: nil, albumThumbnailURL: nil, localAudioURL: nil, bpm: nil, embedding: nil),
            Track(trackID: "a", friendID: 6, releaseID: nil, position: "1", title: "A", artist: nil, albumName: nil,
                  physicalIdentifier: nil, duration: nil, albumThumbnailURL: nil, localAudioURL: nil, bpm: nil, embedding: nil),
        ]
        XCTAssertEqual(APIClient.playlistOrdered(tracks).map(\.trackID), ["a", "b"])
        var mixed = tracks
        mixed[0] = Track(trackID: "b", friendID: 6, releaseID: nil, position: "A2", title: "B", artist: nil, albumName: nil,
                         physicalIdentifier: nil, duration: nil, albumThumbnailURL: nil, localAudioURL: nil, bpm: nil, embedding: nil)
        XCTAssertEqual(APIClient.playlistOrdered(mixed).map(\.trackID), ["b", "a"], "record sides are not slots")
    }

    /// The hydration's endpoints exist with their verbs, and the batch body matches the documented one.
    /// Skips without `just generate-spec` unless GROOVENET_REQUIRE_OPENAPI=1, as the players check does.
    func testHydrationEndpointsMatchTheOpenAPIDocument() async throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        guard let data = try? Data(contentsOf: root.appendingPathComponent("openapi-generated.json")) else {
            if ProcessInfo.processInfo.environment["GROOVENET_REQUIRE_OPENAPI"] == "1" {
                XCTFail("Run just generate-spec before the required OpenAPI contract check")
            }
            throw XCTSkip("Run just generate-spec to check paths/verbs against the app contract")
        }
        let spec = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let paths = try XCTUnwrap(spec["paths"] as? [String: [String: Any]])

        let server = Self.batchServer(omit: ["1002-A1"])
        _ = try await server.client().fetchTracks(for: 184)
        let calls = Set(server.requests.map { "\($0.httpMethod ?? "GET") \($0.url?.path ?? "")" })
        XCTAssertEqual(calls, ["GET /api/playlists/184/tracks", "POST /api/tracks/batch", "GET /api/tracks/1002-A1"])
        for call in calls {
            let parts = call.split(separator: " ", maxSplits: 1).map(String.init)
            let match = paths.first { template, operations in
                guard operations[parts[0].lowercased()] != nil else { return false }
                let pattern = "^" + NSRegularExpression.escapedPattern(for: template)
                    .replacingOccurrences(of: #"\\\{[^}]+\\\}"#, with: "[^/]+", options: .regularExpression) + "$"
                return parts[1].range(of: pattern, options: .regularExpression) != nil
            }
            XCTAssertNotNil(match, "\(call) is missing from OpenAPI")
        }

        let batch = try XCTUnwrap(paths["/api/tracks/batch"]?["post"] as? [String: Any])
        let body = try XCTUnwrap(
            ((batch["requestBody"] as? [String: Any])?["content"] as? [String: Any])?["application/json"] as? [String: Any]
        )
        let schema = try XCTUnwrap(body["schema"] as? [String: Any])
        XCTAssertEqual(schema["required"] as? [String], ["tracks"])
        let item = try XCTUnwrap(((schema["properties"] as? [String: Any])?["tracks"] as? [String: Any])?["items"] as? [String: Any])
        XCTAssertEqual(Set(item["required"] as? [String] ?? []), ["track_id", "friend_id"])
        let sent = try XCTUnwrap(server.requests.first { $0.httpMethod == "POST" })
        let sentJSON = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(FakeServer.body(of: sent))) as? [String: Any])
        XCTAssertEqual(Set(sentJSON.keys), ["tracks"])
        let sentItem = try XCTUnwrap((sentJSON["tracks"] as? [[String: Any]])?.first)
        XCTAssertEqual(Set(sentItem.keys), ["track_id", "friend_id"])
    }

    func testDisplayArtistNeverInventsAFriend() {
        let reference = Track(trackID: "34956911-A1", friendID: 6, releaseID: nil, position: nil, title: nil, artist: nil,
                              albumName: nil, physicalIdentifier: nil, duration: nil, albumThumbnailURL: nil,
                              localAudioURL: nil, bpm: nil, embedding: nil)
        XCTAssertEqual(reference.displayArtist, "Unknown artist")
        XCTAssertTrue(reference.isUnavailable)
    }
}

final class PatchRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var _value: [String] = []
    var value: [String] { lock.withLock { _value } }
    func set(_ value: [String]) { lock.withLock { _value = value } }
}

/// A fake server on `URLProtocol`: responses can be delayed, and it counts what it served.
final class FakeServer: @unchecked Sendable {
    struct Response {
        var status = 200
        var body: String
        var delay: TimeInterval = 0
        var error: URLError?
    }

    let handler: @Sendable (URLRequest) throws -> Response
    private let lock = NSLock()
    private var _requests: [URLRequest] = []
    private var _inFlight = 0
    private var _maxInFlight = 0

    init(handler: @escaping @Sendable (URLRequest) throws -> Response) {
        self.handler = handler
    }

    var requests: [URLRequest] { lock.withLock { _requests } }
    var maxInFlight: Int { lock.withLock { _maxInFlight } }

    func paths(_ method: String) -> [String] {
        requests.filter { $0.httpMethod == method }.compactMap { $0.url?.path }
    }

    func client() -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FakeServerProtocol.self]
        FakeServerProtocol.server = self
        return APIClient(serverURL: URL(string: "https://groovenet.test")!, session: URLSession(configuration: configuration))
    }

    fileprivate func begin(_ request: URLRequest) {
        lock.withLock {
            _requests.append(request)
            _inFlight += 1
            _maxInFlight = max(_maxInFlight, _inFlight)
        }
    }

    fileprivate func end() {
        lock.withLock { _inFlight -= 1 }
    }

    static func body(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(contentsOf: buffer.prefix(count))
        }
        return data
    }

    /// The `{tracks: [{track_id, friend_id}]}` a batch request carried.
    static func batchRefs(of request: URLRequest) -> [(String, Int)] {
        guard let data = body(of: request),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let tracks = json["tracks"] as? [[String: Any]] else { return [] }
        return tracks.compactMap { entry in
            guard let id = entry["track_id"] as? String, let friend = entry["friend_id"] as? Int else { return nil }
            return (id, friend)
        }
    }
}

private final class FakeServerProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var server: FakeServer?
    private var cancelled = false
    private let lock = NSLock()

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let server = Self.server else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        server.begin(request)
        let response: FakeServer.Response
        do {
            response = try server.handler(request)
        } catch {
            server.end()
            client?.urlProtocol(self, didFailWithError: error)
            return
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + response.delay) { [self] in
            defer { server.end() }
            if lock.withLock({ cancelled }) { return }
            if let error = response.error {
                client?.urlProtocol(self, didFailWithError: error)
                return
            }
            let http = HTTPURLResponse(
                url: request.url!, statusCode: response.status, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(response.body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {
        lock.withLock { cancelled = true }
    }
}
