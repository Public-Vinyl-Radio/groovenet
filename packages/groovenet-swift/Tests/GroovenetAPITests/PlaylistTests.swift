import Foundation
import GroovenetAPI
import XCTest

final class PlaylistTests: XCTestCase {
    func testTrackRoundTripsWithSavedPlaylistFieldNames() throws {
        let snapshot = Data("""
            {"track_id":"first","friend_id":7,"release_id":"42","title":"Warmup",
             "local_audio_url":"audio/first.m4a","duration_seconds":125,"bpm":123.5}
            """.utf8)
        let track = try JSONDecoder().decode(Track.self, from: snapshot)
        let encoded = try JSONEncoder().encode(track)
        XCTAssertEqual(
            try JSONSerialization.jsonObject(with: encoded) as? NSDictionary,
            try JSONSerialization.jsonObject(with: snapshot) as? NSDictionary
        )
        XCTAssertEqual(try JSONDecoder().decode(Track.self, from: encoded), track)
    }

    func testAlbumArtResolvesAgainstTheServer() throws {
        let server = try XCTUnwrap(URL(string: "https://groovenet.example.test"))
        func art(_ raw: String) throws -> URL? {
            let json = Data(#"{"track_id":"t","audio_file_album_art_url":"\#(raw)"}"#.utf8)
            return try JSONDecoder().decode(Track.self, from: json).albumArtURL(relativeTo: server)
        }
        XCTAssertEqual(try art("/uploads/album-covers/apple_1.jpg")?.absoluteString, "https://groovenet.example.test/uploads/album-covers/apple_1.jpg")
        XCTAssertEqual(try art("https://i.discogs.com/x.jpg")?.absoluteString, "https://i.discogs.com/x.jpg")
        XCTAssertEqual(try art("https://groovenet.home.arpa/uploads/c.jpg")?.absoluteString, "https://groovenet.example.test/uploads/c.jpg")
    }

    func testPlaylistListDecodesArrayAndWrappedResponses() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.httpMethod, "GET")
            switch request.url?.path {
            case "/api/playlists":
                return (200, #"[{"id":12,"name":"Warmup","created_at":"2026-12-07"}]"#)
            case "/api/tracks/first/playlists":
                XCTAssertEqual(request.url?.query, "friend_id=7")
                return (200, #"{"playlists":[{"id":12,"name":"Warmup","tracks":[{"track_id":"first","friend_id":7}]}]}"#)
            default:
                throw URLError(.unsupportedURL)
            }
        }

        let playlists = try await client.fetchPlaylists()
        XCTAssertEqual(playlists.map(\.id), [12])
        XCTAssertEqual(playlists.first?.createdAt, "2026-12-07")
        XCTAssertNil(playlists.first?.tracks)

        let related = try await client.fetchPlaylists(forTrackID: "first", friendID: 7)
        XCTAssertEqual(related.first?.tracks?.map(\.trackID), ["first"])
    }

    func testPlaylistTrackEnrichmentPreservesOrderAndFallsBackToReferences() async throws {
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/tracks/batch":
                // Refuse the batch so the single-track fallback is exercised.
                XCTAssertEqual(request.httpMethod, "POST")
                return (403, #"{"error":"Token scope does not allow this request"}"#)
            case "/api/playlists/12/tracks":
                return (200, """
                    {"playlist_id":12,"playlist_name":"Warmup",
                     "tracks":[{"track_id":"first","friend_id":7,"release_id":42},
                               {"track_id":"second","friend_id":8,"title":"Still visible"},
                               {"track_id":"third"}]}
                    """)
            case "/api/tracks/first":
                XCTAssertEqual(request.url?.query, "friend_id=7")
                return (200, """
                    {"track_id":"first","release_id":"99","artists":["Ada","Grace"],
                     "album":"Sleeve","local_audio_url":"audio/first.m4a","bpm":"123.5",
                     "duration_seconds":"125","audio_file_album_art_url":"http://localhost:3000/covers/first.jpg"}
                    """)
            case "/api/tracks/second":
                XCTAssertEqual(request.url?.query, "friend_id=8")
                return (404, "Track not found")
            default:
                XCTFail("Unexpected request: \(request)")
                throw URLError(.unsupportedURL)
            }
        }

        let tracks = try await client.fetchTracks(for: 12)
        XCTAssertEqual(tracks.map(\.trackID), ["first", "second", "third"])
        let first = try XCTUnwrap(tracks.first)
        XCTAssertEqual(first.releaseID, "42")
        XCTAssertEqual(first.friendID, 7)
        XCTAssertEqual(first.artist, "Ada, Grace")
        XCTAssertEqual(first.albumName, "Sleeve")
        XCTAssertEqual(first.bpm, 123.5)
        XCTAssertEqual(first.displayDuration, "2:05")
        XCTAssertTrue(first.isPlayable)
        XCTAssertEqual(first.albumArtURL(relativeTo: client.baseURL)?.absoluteString, "https://groovenet.test/covers/first.jpg")
        XCTAssertEqual(tracks.dropFirst().first?.title, "Still visible")
        XCTAssertNil(tracks.last?.friendID)
    }

    func testPlaylistMutationsSendExistingContract() async throws {
        let client = makeClient { request in
            switch (request.httpMethod, request.url?.path) {
            case ("POST", "/api/playlists"):
                XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
                let body = try Self.jsonBody(of: request)
                XCTAssertEqual(body["name"] as? String, "Warmup")
                XCTAssertEqual(body["tracks"] as? [[String: String]], [])
                return (201, #"{"id":12,"name":"Warmup"}"#)
            case ("GET", "/api/playlists/12/tracks"):
                return (200, #"[{"track_id":"first","friend_id":7},{"track_id":"unowned"}]"#)
            case ("PATCH", "/api/playlists"):
                let body = try Self.jsonBody(of: request)
                XCTAssertEqual(body["id"] as? Int, 12)
                let tracks = try XCTUnwrap(body["tracks"] as? [[String: Any]])
                XCTAssertEqual(tracks.compactMap { $0["track_id"] as? String }, ["first", "second"])
                XCTAssertEqual(tracks.compactMap { $0["friend_id"] as? Int }, [7, 8])
                return (204, "")
            case ("DELETE", "/api/playlists"):
                XCTAssertEqual(request.url?.query, "id=12")
                return (204, "")
            default:
                throw URLError(.unsupportedURL)
            }
        }

        let created = try await client.createPlaylist(name: "Warmup")
        XCTAssertEqual(created.id, 12)
        try await client.addTrackToPlaylist(playlistID: created.id, trackID: "second", friendID: 8)
        let reordered = try JSONDecoder().decode(
            [Track].self,
            from: Data(#"[{"track_id":"first","friend_id":7},{"track_id":"second","friend_id":8}]"#.utf8)
        )
        try await client.updatePlaylistTracks(playlistID: created.id, tracks: reordered)
        try await client.deletePlaylist(id: created.id)
    }

    func testGeneticPlaylistKeepsExistingRequestAndResponseFields() async throws {
        let track = try JSONDecoder().decode(
            Track.self,
            from: Data(#"{"track_id":"first","bpm":126,"embedding":[0.5,0.25]}"#.utf8)
        )
        let client = makeClient { request in
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.url?.path, "/api/playlists/genetic")
            let body = try Self.jsonBody(of: request)
            let tracks = try XCTUnwrap(body["playlist"] as? [[String: Any]])
            XCTAssertEqual(tracks.first?["track_id"] as? String, "first")
            XCTAssertEqual(tracks.first?["bpm"] as? Double, 126)
            XCTAssertEqual(tracks.first?["embedding"] as? String, "0.5,0.25")
            return (200, #"{"optimized_playlist":[{"track_id":"first","bpm":126}]}"#)
        }

        let optimized = try await client.generateGeneticPlaylist(from: [track])
        XCTAssertEqual(optimized.map(\.trackID), ["first"])
    }

    func testMalformedWrappedTrackResponseReportsDecodingError() async throws {
        let client = makeClient { _ in (200, #"{"tracks":[{"friend_id":7}]}"#) }

        do {
            _ = try await client.fetchTracks(for: 12)
            XCTFail("Expected the missing track ID to cause a decoding error.")
        } catch APIError.decodingError(let message) {
            XCTAssertTrue(message.contains("track_id"))
        }
    }

    private static func jsonBody(of request: URLRequest) throws -> [String: Any] {
        let data: Data
        if let body = request.httpBody {
            data = body
        } else {
            let stream = try XCTUnwrap(request.httpBodyStream)
            stream.open()
            defer { stream.close() }
            data = try Data(reading: stream)
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }
}

extension XCTestCase {
    func makeClient(
        serverURL: URL = URL(string: "https://groovenet.test")!,
        handler: @escaping (URLRequest) throws -> (Int, String)
    ) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubURLProtocol.self]
        StubURLProtocol.handler = handler
        addTeardownBlock { StubURLProtocol.handler = nil }

        return APIClient(
            serverURL: serverURL,
            session: URLSession(configuration: configuration)
        )
    }
}

private final class StubURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (Int, String))?

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        do {
            let handler = try XCTUnwrap(Self.handler)
            let (status, body) = try handler(request)
            let response = try XCTUnwrap(HTTPURLResponse(
                url: try XCTUnwrap(request.url),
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

private extension Data {
    init(reading stream: InputStream) throws {
        self.init()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count < 0 { throw stream.streamError ?? URLError(.cannotDecodeRawData) }
            if count == 0 { break }
            append(contentsOf: buffer.prefix(count))
        }
    }
}
