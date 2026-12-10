import Foundation
import GroovenetAPI
import XCTest

final class RecommendationTests: XCTestCase {
    private func candidate(
        _ id: String, friend: Int = 7, artist: String = "A", album: String? = nil,
        score: Double? = nil, passed: Bool = true
    ) -> String {
        let ranking = score.map {
            #","ranking":{"score":\#($0),"passed":\#(passed),"failed":[],"prior":null,"signals":{}}"#
        } ?? ""
        let album = album ?? "Album \(id)"
        return #"{"trackId":"\#(id)","friendId":\#(friend),"simIdentity":0.5,"simAudio":null,"#
            + #""metadata":{"artist":"\#(artist)","album":"\#(album)"}\#(ranking)}"#
    }

    private func candidates(_ items: [String]) -> String {
        "{\"candidates\":[" + items.joined(separator: ",") + "]}"
    }

    private func hydrated(_ ids: [String]) -> String {
        "[" + ids.map {
            #"{"track_id":"\#($0)","friend_id":7,"title":"T \#($0)","library_identifier":"LP-\#($0)","key":"8A"}"#
        }.joined(separator: ",") + "]"
    }

    private func profiles(related: String) -> String {
        #"{"friend_id":7,"profiles":[],"active":{"suggestions":"default","related":""# + related
            + #"","recommendations":"default","playlists":"default"}}"#
    }

    private static func refs(in request: URLRequest) throws -> [String] {
        let stream = try XCTUnwrap(request.httpBodyStream)
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let tracks = try XCTUnwrap(body["tracks"] as? [[String: Any]])
        return tracks.compactMap { $0["track_id"] as? String }
    }

    func testFetchRelatedRankingProfileIDReadsTheActiveRelatedProfile() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.path, "/api/ranking/profiles")
            XCTAssertEqual(request.url?.query, "friend_id=7")
            return (200, self.profiles(related: "selector"))
        }
        let id = try await client.fetchRelatedRankingProfileID(friendID: 7)
        XCTAssertEqual(id, "selector")
    }

    func testFetchRelatedRankingProfileIDReportsMalformedBodyAsDecodingError() async {
        let client = makeClient { _ in (200, #"{"active":{}}"#) }
        do {
            _ = try await client.fetchRelatedRankingProfileID(friendID: 7)
            XCTFail("expected a decoding error")
        } catch APIError.decodingError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testPlaysWellWithRanksByTheActiveProfileAndHydratesInOrder() async throws {
        var paths: [String] = []
        var batchRefs: [String] = []
        let client = makeClient { request in
            paths.append(request.url?.path ?? "")
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (200, self.profiles(related: "17"))
            case "/api/recommendations/candidates":
                XCTAssertEqual(request.httpMethod, "GET")
                XCTAssertEqual(
                    request.url?.query,
                    "track_id=seed%2F1%26x%2B%C3%A9&friend_id=7&limit_identity=100&limit_audio=100&breakdown=1&ranker=17"
                )
                return (200, self.candidates([
                    self.candidate("low", score: 0.2),
                    self.candidate("seed/1&x+é", score: 9),
                    self.candidate("failed", score: 5, passed: false),
                    self.candidate("high", score: 0.9),
                    self.candidate("sameAlbum", album: "Album high", score: 0.5),
                    self.candidate("high2", album: "Album high", score: 0.8),
                    self.candidate("tieA", score: 0.4),
                    self.candidate("tieB", score: 0.4),
                ]))
            case "/api/tracks/batch":
                XCTAssertEqual(request.httpMethod, "POST")
                batchRefs = try Self.refs(in: request)
                // The server answers in its own order; the result must follow the ranking.
                // A duplicated row in the batch answer is harmless.
                return (200, self.hydrated(["tieB", "low", "high", "high", "tieA"]))
            default:
                throw URLError(.unsupportedURL)
            }
        }

        let tracks = try await client.fetchPlaysWellWith(trackID: "seed/1&x+é", friendID: 7, limit: 4)

        // "high" outranks the rest; "failed" and the seed are dropped; "high2" and
        // "sameAlbum" share a release with the better "high", so they fold away;
        // ties keep retrieval order.
        XCTAssertEqual(batchRefs, ["high", "tieA", "tieB", "low"])
        XCTAssertEqual(tracks.map(\.trackID), ["high", "tieA", "tieB", "low"])
        XCTAssertEqual(tracks.first?.physicalIdentifier, "LP-high")
        XCTAssertEqual(tracks.first?.key, "8A")
        XCTAssertEqual(paths, ["/api/ranking/profiles", "/api/recommendations/candidates", "/api/tracks/batch"])
    }

    func testPlaysWellWithFallsBackToDefaultWhenProfilesCannotBeRead() async throws {
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (500, "boom")
            case "/api/recommendations/candidates":
                XCTAssertTrue(request.url?.query?.hasSuffix("&ranker=default") == true)
                return (200, self.candidates([self.candidate("a", score: 1)]))
            default:
                return (200, self.hydrated(["a"]))
            }
        }
        let tracks = try await client.fetchPlaysWellWith(trackID: "seed", friendID: 7)
        XCTAssertEqual(tracks.map(\.trackID), ["a"])
    }

    func testPlaysWellWithKeepsRetrievalOrderWhenCandidatesAreUnscored() async throws {
        var batchRefs: [String] = []
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (200, self.profiles(related: "default"))
            case "/api/recommendations/candidates":
                return (200, self.candidates([self.candidate("b"), self.candidate("a"), self.candidate("c")]))
            default:
                batchRefs = try Self.refs(in: request)
                return (200, self.hydrated(["c", "a", "b"]))
            }
        }
        let tracks = try await client.fetchPlaysWellWith(trackID: "seed", friendID: 7, limit: 2)
        XCTAssertEqual(batchRefs, ["b", "a"])
        XCTAssertEqual(tracks.map(\.trackID), ["b", "a"])
    }

    func testPlaysWellWithTreatsCandidatesWithoutAReleaseAsDistinct() async throws {
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (200, self.profiles(related: "default"))
            case "/api/recommendations/candidates":
                return (200, #"""
                    {"candidates":[
                     {"trackId":"x","friendId":7,"metadata":{"artist":null,"album":null}},
                     {"trackId":"y","friendId":7,"metadata":{}},
                     {"trackId":"y","friendId":8,"metadata":{"artist":"","album":"  "}}]}
                    """#)
            default:
                return (200, self.hydrated(["x", "y"]))
            }
        }
        let tracks = try await client.fetchPlaysWellWith(trackID: "seed", friendID: 7)
        XCTAssertEqual(tracks.map(\.trackID), ["x", "y"])
    }

    func testPlaysWellWithIsEmptyWhenTheSeedHasNoEmbeddings() async throws {
        var calledBatch = false
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (200, self.profiles(related: "default"))
            case "/api/recommendations/candidates":
                return (404, #"{"error":"Seed track has no embeddings"}"#)
            default:
                calledBatch = true
                return (200, "[]")
            }
        }
        let tracks = try await client.fetchPlaysWellWith(trackID: "seed", friendID: 7)
        XCTAssertEqual(tracks, [])
        XCTAssertFalse(calledBatch)
    }

    func testPlaysWellWithIsEmptyWhenNothingPassesOrLimitIsZero() async throws {
        var calledBatch = false
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (200, self.profiles(related: "default"))
            case "/api/recommendations/candidates":
                return (200, self.candidates([self.candidate("a", score: 1, passed: false), self.candidate("b", score: 2)]))
            default:
                calledBatch = true
                return (200, "[]")
            }
        }
        let none = try await client.fetchPlaysWellWith(trackID: "seed", friendID: 7, limit: 0)
        XCTAssertEqual(none, [])
        XCTAssertFalse(calledBatch)
    }

    func testPlaysWellWithDropsSuggestionsTheBatchCouldNotHydrate() async throws {
        let client = makeClient { request in
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (200, self.profiles(related: "default"))
            case "/api/recommendations/candidates":
                return (200, self.candidates([self.candidate("a", score: 2), self.candidate("b", score: 1)]))
            default:
                // "a" is gone; a track without a library is not matched.
                return (200, #"[{"track_id":"b","friend_id":7},{"track_id":"a"}]"#)
            }
        }
        let tracks = try await client.fetchPlaysWellWith(trackID: "seed", friendID: 7)
        XCTAssertEqual(tracks.map(\.trackID), ["b"])
    }

    func testPlaysWellWithSurfacesCandidateAndBatchFailures() async {
        let failing = makeClient { request in
            request.url?.path == "/api/recommendations/candidates"
                ? (500, "boom") : (200, self.profiles(related: "default"))
        }
        do {
            _ = try await failing.fetchPlaysWellWith(trackID: "seed", friendID: 7)
            XCTFail("expected a server error")
        } catch let APIError.serverError(status, message) {
            XCTAssertEqual(status, 500)
            XCTAssertEqual(message, "boom")
        } catch {
            XCTFail("unexpected \(error)")
        }

        let malformed = makeClient { request in
            switch request.url?.path {
            case "/api/ranking/profiles":
                return (200, self.profiles(related: "default"))
            case "/api/recommendations/candidates":
                return (200, self.candidates([self.candidate("a", score: 1)]))
            default:
                return (200, #"{"not":"tracks"}"#)
            }
        }
        do {
            _ = try await malformed.fetchPlaysWellWith(trackID: "seed", friendID: 7)
            XCTFail("expected a decoding error")
        } catch APIError.decodingError {
        } catch {
            XCTFail("unexpected \(error)")
        }

        let garbled = makeClient { request in
            request.url?.path == "/api/recommendations/candidates"
                ? (200, #"{"candidates":[{"friendId":1}]}"#) : (200, self.profiles(related: "default"))
        }
        do {
            _ = try await garbled.fetchPlaysWellWith(trackID: "seed", friendID: 7)
            XCTFail("expected a decoding error")
        } catch APIError.decodingError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testPlaysWellWithPropagatesCancellation() async {
        let client = makeClient { _ in throw URLError(.cancelled) }
        do {
            _ = try await client.fetchPlaysWellWith(trackID: "seed", friendID: 7)
            XCTFail("expected cancellation")
        } catch is CancellationError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class TrackFieldsTests: XCTestCase {
    private func track(_ json: String) throws -> Track {
        try JSONDecoder().decode(Track.self, from: Data(json.utf8))
    }

    func testSideComesFromLetterPositions() throws {
        XCTAssertEqual(try track(#"{"track_id":"t","position":"A2"}"#).side, "A")
        XCTAssertEqual(try track(#"{"track_id":"t","position":"bb10"}"#).side, "BB")
        XCTAssertEqual(try track(#"{"track_id":"t","position":"C"}"#).side, "C")
        XCTAssertNil(try track(#"{"track_id":"t","position":"3"}"#).side)
        XCTAssertNil(try track(#"{"track_id":"t","position":"1-2"}"#).side)
        XCTAssertNil(try track(#"{"track_id":"t","position":"A1-2"}"#).side)
        XCTAssertNil(try track(#"{"track_id":"t","position":" "}"#).side)
        XCTAssertNil(try track(#"{"track_id":"t"}"#).side)
    }

    func testKeyIsTrimmedAndOptional() throws {
        XCTAssertEqual(try track(#"{"track_id":"t","key":" 8A "}"#).displayKey, "8A")
        XCTAssertNil(try track(#"{"track_id":"t","key":""}"#).displayKey)
        XCTAssertNil(try track(#"{"track_id":"t"}"#).displayKey)
    }

    func testGenreTagsPreferReconciledGenresThenFallBackToLocalTags() throws {
        let reconciled = try track(#"""
            {"track_id":"t","track_genres":[{"name":"Dub Techno"},{"name":" "},{"name":"Ambient"}],
             "local_tags":"ignored"}
            """#)
        XCTAssertEqual(reconciled.genreTags, ["Dub Techno", "Ambient"])

        let raw = try track(#"{"track_id":"t","track_genres":[],"local_tags":"House, , Deep House ,"}"#)
        XCTAssertEqual(raw.genreTags, ["House", "Deep House"])

        XCTAssertEqual(try track(#"{"track_id":"t","track_genres":"nope"}"#).genreTags, [])
        XCTAssertEqual(try track(#"{"track_id":"t"}"#).genreTags, [])
    }

    func testKeyAndGenreTagsRoundTrip() throws {
        let original = try track(#"{"track_id":"t","key":"8A","local_tags":"House, Deep House"}"#)
        let copy = try JSONDecoder().decode(Track.self, from: JSONEncoder().encode(original))
        XCTAssertEqual(copy, original)
        XCTAssertEqual(copy.genreTags, ["House", "Deep House"])
    }
}
