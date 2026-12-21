import GroovenetAPI
import Foundation

struct PlaylistService {
    let client: APIClient

    func fetchAlbums(query: String = "", friendID: Int? = nil, limit: Int = 50, offset: Int = 0) async throws -> [Album] {
        let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let encodedQuery = trimmedQuery.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        var path = "/api/albums?limit=\(limit)&offset=\(offset)"
        if !encodedQuery.isEmpty {
            path += "&q=\(encodedQuery)"
        }
        if let friendID {
            path += "&friend_id=\(friendID)"
        }
        let data = try await client.rawRequest(path: path)
        let response = try JSONDecoder().decode(AlbumSearchResponse.self, from: data)
        return response.hits
    }

    func searchTracks(query: String = "", friendID: Int? = nil) async throws -> [Track] {
        let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let encodedQuery = trimmedQuery.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        var path = "/api/tracks/search?limit=100"
        if !encodedQuery.isEmpty {
            path += "&q=\(encodedQuery)"
        }
        if let friendID {
            path += "&filter=friend_id%20%3D%20\(friendID)"
        }
        let data = try await client.rawRequest(path: path)
        let response = try JSONDecoder().decode(TrackSearchResponse.self, from: data)
        return response.hits
    }

    func fetchFriends() async throws -> [Friend] {
        let response: FriendsResponse = try await fetch(path: "/api/friends")
        return response.results
    }

    func fetchAlbumDetail(releaseID: String, friendID: Int) async throws -> AlbumDetailResponse {
        let encodedReleaseID = releaseID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? releaseID
        let path = "/api/albums/\(encodedReleaseID)?friend_id=\(friendID)"
        return try await fetch(path: path)
    }

    /// One page of the listening log, newest first; `cursor` is the previous page's `next_cursor`.
    func fetchSpinPage(
        friendID: Int, from: String, to: String, medium: String? = nil, cursor: String? = nil, limit: Int = 50
    ) async throws -> SpinPage {
        var components = URLComponents()
        var items = [
            URLQueryItem(name: "friend_id", value: String(friendID)),
            URLQueryItem(name: "from", value: from),
            URLQueryItem(name: "to", value: to),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        if let medium { items.append(URLQueryItem(name: "medium", value: medium)) }
        if let cursor { items.append(URLQueryItem(name: "cursor", value: cursor)) }
        components.queryItems = items
        return try await fetch(path: "/api/spins?" + (components.percentEncodedQuery ?? ""))
    }

    func fetchSpinTrackStats(friendID: Int, trackID: String) async throws -> SpinTrackStats {
        var components = URLComponents()
        components.queryItems = [
            URLQueryItem(name: "friend_id", value: String(friendID)),
            URLQueryItem(name: "track_id", value: trackID),
        ]
        return try await fetch(path: "/api/spins/track-stats?" + (components.percentEncodedQuery ?? ""))
    }

    func fetchSpinRecap(friendID: Int, month: String) async throws -> SpinRecap {
        try await client.fetchSpinRecap(friendID: friendID, month: month)
    }

    func deleteSpin(id: Int, friendID: Int) async throws {
        _ = try await client.rawRequest(path: "/api/spins/\(id)?friend_id=\(friendID)", method: "DELETE")
    }

    func updateAlbum(
        releaseID: String,
        friendID: Int,
        albumRating: Double,
        albumNotes: String,
        purchasePrice: Double,
        condition: String,
        libraryIdentifier: String
    ) async throws {
        let payload = UpdateAlbumRequest(
            release_id: releaseID,
            friend_id: friendID,
            album_rating: albumRating,
            album_notes: albumNotes,
            purchase_price: purchasePrice,
            condition: condition,
            library_identifier: libraryIdentifier
        )
        let body = try JSONEncoder().encode(payload)
        _ = try await client.rawRequest(path: "/api/albums/update", method: "PATCH", body: body)
    }

    func fetchPlaylists() async throws -> [Playlist] {
        return try await client.fetchPlaylists()
    }

    func fetchTrackDetail(trackID: String, friendID: Int) async throws -> Track {
        return try await client.fetchTrackDetail(trackID: trackID, friendID: friendID)
    }

    /// The track's local file as ffprobe reads it; 404 when the track has no readable file.
    func fetchAudioMetadata(trackID: String, friendID: Int) async throws -> AudioMetadataResponse {
        let encodedTrackID = trackID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? trackID
        return try await client.request(path: "/api/tracks/\(encodedTrackID)/audio-metadata?friend_id=\(friendID)", method: "GET")
    }

    func fetchPlaylists(forTrackID trackID: String, friendID: Int) async throws -> [Playlist] {
        return try await client.fetchPlaylists(forTrackID: trackID, friendID: friendID)
    }

    func fetchTracks(for playlistID: Int) async throws -> [Track] {
        return try await client.fetchTracks(for: playlistID)
    }

    func generateGeneticPlaylist(from tracks: [Track]) async throws -> [Track] {
        return try await client.generateGeneticPlaylist(from: tracks)
    }

    func fetchPlaylistRecommendations(tracks: [Track], limitIdentity: Int = 50, limitAudio: Int = 50) async throws -> [Track] {
        let refs = tracks.compactMap { track -> PlaylistTrackRef? in
            guard let friendID = track.friendID else { return nil }
            return PlaylistTrackRef(trackID: track.trackID, friendID: friendID)
        }
        guard !refs.isEmpty else { return [] }

        let candidateBody = try JSONEncoder().encode(RecommendationsBatchRequest(tracks: refs, limit_identity: limitIdentity, limit_audio: limitAudio))
        let candidateData = try await client.rawRequest(path: "/api/recommendations/candidates", method: "POST", body: candidateBody)
        let candidatesResponse = try JSONDecoder().decode(RecommendationsResponse.self, from: candidateData)
        guard !candidatesResponse.candidates.isEmpty else { return [] }

        let batchRefs = candidatesResponse.candidates.map { PlaylistTrackRef(trackID: $0.trackId, friendID: $0.friendId) }
        let batchBody = try JSONEncoder().encode(TrackBatchRequest(tracks: batchRefs))
        let tracksData = try await client.rawRequest(path: "/api/tracks/batch", method: "POST", body: batchBody)
        return try JSONDecoder().decode([Track].self, from: tracksData)
    }

    func fetchSimilarTracksEnriched(trackID: String, friendID: Int, limit: Int = 20) async throws -> [Track] {
        let encodedTrackID = trackID.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? trackID
        let path = "/api/recommendations/candidates?track_id=\(encodedTrackID)&friend_id=\(friendID)&limit_identity=\(limit)&limit_audio=\(limit)"
        let data = try await client.rawRequest(path: path)
        let response = try JSONDecoder().decode(RecommendationsResponse.self, from: data)
        guard !response.candidates.isEmpty else { return [] }
        let batchRefs = response.candidates.map { PlaylistTrackRef(trackID: $0.trackId, friendID: $0.friendId) }
        let batchBody = try JSONEncoder().encode(TrackBatchRequest(tracks: batchRefs))
        let tracksData = try await client.rawRequest(path: "/api/tracks/batch", method: "POST", body: batchBody)
        return try JSONDecoder().decode([Track].self, from: tracksData)
    }

    func fetchSimilarTracks(trackID: String, friendID: Int, limit: Int = 50) async throws -> [Track] {
        let encodedTrackID = trackID.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? trackID
        let path = "/api/recommendations/candidates?track_id=\(encodedTrackID)&friend_id=\(friendID)&limit_identity=\(limit)&limit_audio=\(limit)"
        let data = try await client.rawRequest(path: path)
        let response = try JSONDecoder().decode(RecommendationsResponse.self, from: data)
        return response.candidates.map { candidate in
            Track(
                trackID: candidate.trackId,
                friendID: candidate.friendId,
                releaseID: nil,
                position: nil,
                title: candidate.metadata.title,
                artist: candidate.metadata.artist,
                albumName: candidate.metadata.album,
                physicalIdentifier: nil,
                duration: nil,
                albumThumbnailURL: candidate.metadata.albumThumbnail,
                audioFileAlbumArtURL: nil,
                localAudioURL: nil,
                bpm: candidate.metadata.bpm,
                embedding: nil,
                durationSeconds: nil,
                appleMusicURL: nil,
                discogsURL: nil,
                youtubeURL: nil
            )
        }
    }

    func addTrackToPlaylist(playlistID: Int, trackID: String, friendID: Int) async throws {
        try await client.addTrackToPlaylist(playlistID: playlistID, trackID: trackID, friendID: friendID)
    }

    func updatePlaylistTracks(playlistID: Int, tracks: [Track]) async throws {
        try await client.updatePlaylistTracks(playlistID: playlistID, tracks: tracks)
    }

    func createPlaylist(name: String) async throws -> Playlist {
        return try await client.createPlaylist(name: name)
    }

    func deletePlaylist(id: Int) async throws {
        try await client.deletePlaylist(id: id)
    }

    func testConnection() async throws {
        _ = try await client.rawRequest(path: "/api/albums?limit=1")
    }

    private func fetch<T: Decodable>(path: String) async throws -> T {
        let data = try await client.rawRequest(path: path)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch let error as DecodingError {
            throw APIError.decodingError(message(for: error))
        } catch {
            throw APIError.decodingError(error.localizedDescription)
        }
    }

    private func message(for error: DecodingError) -> String {
        switch error {
        case let .keyNotFound(key, context):
            return "Missing field '\(key.stringValue)' in server response at \(codingPathDescription(context.codingPath))."
        case let .typeMismatch(type, context):
            return "Expected \(type) at \(codingPathDescription(context.codingPath)), but the server returned a different shape."
        case let .valueNotFound(type, context):
            return "Missing \(type) value at \(codingPathDescription(context.codingPath))."
        case let .dataCorrupted(context):
            return "Invalid server data at \(codingPathDescription(context.codingPath)): \(context.debugDescription)"
        @unknown default:
            return "Could not decode server response."
        }
    }

    private func codingPathDescription(_ codingPath: [CodingKey]) -> String {
        guard !codingPath.isEmpty else { return "the top level" }
        return codingPath.map(\.stringValue).joined(separator: ".")
    }
}

private extension Data {
    func trimmingCharacters(in characterSet: CharacterSet) -> String {
        String(decoding: self, as: UTF8.self).trimmingCharacters(in: characterSet)
    }
}
