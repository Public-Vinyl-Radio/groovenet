import Foundation

/// What "Plays well with" reads: the candidates for one seed track, scored by
/// the library's active ranking profile. The web track page ranks the same
/// candidates in the browser with the profile active for its `related`
/// surface; the server scores them with that profile too (`breakdown`), so
/// both put the same tracks first.
private struct RankedCandidates: Decodable {
    struct Candidate: Decodable {
        struct Metadata: Decodable {
            let artist: String?
            let album: String?
        }

        struct Ranking: Decodable {
            let score: Double
            let passed: Bool
        }

        let trackId: String
        let friendId: Int
        let metadata: Metadata
        let ranking: Ranking?
    }

    let candidates: [Candidate]
}

private struct ActiveRankingProfiles: Decodable {
    struct Active: Decodable {
        let related: String
    }

    let active: Active
}

private struct TrackBatch: Encodable {
    let tracks: [PlaylistTrackRef]
}

public extension APIClient {
    /// How many suggestions each side asks the retriever for, as the web does.
    static let suggestionPoolSize = 100

    /// The ranking profile a library uses for the track page's suggestions
    /// (`active.related` of `/api/ranking/profiles`).
    func fetchRelatedRankingProfileID(friendID: Int) async throws -> String {
        let response: ActiveRankingProfiles = try await request(
            path: "/api/ranking/profiles?friend_id=\(friendID)"
        )
        return response.active.related
    }

    /// Tracks that play well with `trackID`, best first: the candidates the
    /// server retrieves, ordered by the library's active ranking profile.
    ///
    /// - Drops candidates that fail the profile's hard constraints, the seed
    ///   itself, and all but the best track from each release (the web does the
    ///   same with its default variety cap).
    /// - Falls back to the `default` profile when the library's profiles can't be
    ///   read, as the web does, rather than hiding the suggestions.
    /// - A seed without embeddings (the server answers 404) has no suggestions.
    /// - Each suggestion is a full `Track`, so it can be played or queued.
    func fetchPlaysWellWith(trackID: String, friendID: Int, limit: Int = 5) async throws -> [Track] {
        let ranker: String
        do {
            ranker = try await fetchRelatedRankingProfileID(friendID: friendID)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            ranker = "default"
        }

        let pool = Self.suggestionPoolSize
        let path = "/api/recommendations/candidates?track_id=\(Self.queryValue(trackID))"
            + "&friend_id=\(friendID)&limit_identity=\(pool)&limit_audio=\(pool)"
            + "&breakdown=1&ranker=\(Self.queryValue(ranker))"
        let response: RankedCandidates
        do {
            response = try await request(path: path)
        } catch APIError.serverError(statusCode: 404, message: _) {
            return []
        }

        let picked = Array(
            Self.bestPerRelease(Self.ranked(response.candidates, excluding: (trackID, friendID)))
                .prefix(max(limit, 0))
        )
        guard !picked.isEmpty else { return [] }

        let refs = picked.map { PlaylistTrackRef(trackID: $0.trackId, friendID: $0.friendId) }
        let body = try JSONEncoder().encode(TrackBatch(tracks: refs))
        let tracks: [Track] = try await request(path: "/api/tracks/batch", method: "POST", body: body)
        let byKey = Dictionary(
            tracks.compactMap { track in track.friendID.map { ("\(track.trackID):\($0)", track) } },
            uniquingKeysWith: { first, _ in first }
        )
        return picked.compactMap { byKey["\($0.trackId):\($0.friendId)"] }
    }

    /// Percent-encodes everything but the unreserved characters, so an id holding
    /// "/", "&" or "+" stays one value.
    private static func queryValue(_ value: String) -> String {
        value.utf8.map { byte in
            let isUnreserved = (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5A)
                || (byte >= 0x61 && byte <= 0x7A) || byte == 0x2D || byte == 0x2E || byte == 0x5F || byte == 0x7E
            return isUnreserved ? String(UnicodeScalar(byte)) : String(format: "%%%02X", byte)
        }.joined()
    }

    /// Passed candidates, best score first; ties and unscored candidates keep the retrieval order.
    fileprivate static func ranked(
        _ candidates: [RankedCandidates.Candidate],
        excluding seed: (trackID: String, friendID: Int)
    ) -> [RankedCandidates.Candidate] {
        candidates.enumerated()
            .filter { _, candidate in
                !(candidate.trackId == seed.trackID && candidate.friendId == seed.friendID)
                    && candidate.ranking?.passed != false
            }
            .sorted { lhs, rhs in
                let left = lhs.element.ranking?.score ?? 0
                let right = rhs.element.ranking?.score ?? 0
                return left != right ? left > right : lhs.offset < rhs.offset
            }
            .map(\.element)
    }

    /// One track per release: the first, so the best, of each artist and album.
    fileprivate static func bestPerRelease(_ candidates: [RankedCandidates.Candidate]) -> [RankedCandidates.Candidate] {
        var seen = Set<String>()
        return candidates.filter { candidate in
            let artist = candidate.metadata.artist?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
            let album = candidate.metadata.album?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
            let release = artist.isEmpty || album.isEmpty
                ? "\(candidate.trackId):\(candidate.friendId)"
                : "\(candidate.friendId):\(artist):\(album)"
            return seen.insert(release).inserted
        }
    }
}
