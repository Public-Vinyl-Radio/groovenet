import Foundation

public extension APIClient {
    func fetchPlaylists() async throws -> [Playlist] {
        let data = try await rawRequest(path: "/api/playlists")

        do {
            return try JSONDecoder().decode([Playlist].self, from: data)
        } catch {
            let response = try Self.decode(PlaylistsResponse.self, from: data)
            return response.playlists
        }
    }

    func fetchTrackDetail(trackID: String, friendID: Int) async throws -> Track {
        let encodedTrackID = trackID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? trackID
        let path = "/api/tracks/\(encodedTrackID)?friend_id=\(friendID)"
        return try await request(path: path, method: "GET")
    }

    func fetchPlaylists(forTrackID trackID: String, friendID: Int) async throws -> [Playlist] {
        let encodedTrackID = trackID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? trackID
        let data = try await rawRequest(path: "/api/tracks/\(encodedTrackID)/playlists?friend_id=\(friendID)")

        do {
            return try JSONDecoder().decode([Playlist].self, from: data)
        } catch {
            let response = try Self.decode(PlaylistsResponse.self, from: data)
            return response.playlists
        }
    }

    func fetchTracks(for playlistID: Int) async throws -> [Track] {
        try await fetchPlaylistDetails(for: playlistID, requireTrackDetails: false).tracks
    }

    internal func fetchPlaylistDetails(for playlistID: Int, requireTrackDetails: Bool) async throws -> TracksResponse {
        let data = try await rawRequest(path: "/api/playlists/\(playlistID)/tracks")
        let detail: TracksResponse

        if let tracks = try? JSONDecoder().decode([Track].self, from: data) {
            detail = TracksResponse(playlistName: nil, tracks: tracks)
        } else {
            detail = try Self.decode(TracksResponse.self, from: data)
        }

        let tracks = try await enrichTrackReferences(detail.tracks, requireTrackDetails: requireTrackDetails)
        return TracksResponse(playlistName: detail.playlistName, tracks: tracks)
    }

    func generateGeneticPlaylist(from tracks: [Track]) async throws -> [Track] {
        let payload = GeneticRequest(playlist: tracks.map(TrackPayload.init(track:)))
        let body = try JSONEncoder().encode(payload)
        let response: GeneticResponse = try await request(
            path: "/api/playlists/genetic",
            method: "POST",
            body: body
        )

        return response.optimizedPlaylist ?? response.playlist ?? []
    }

    func addTrackToPlaylist(playlistID: Int, trackID: String, friendID: Int) async throws {
        let existingTracks = try await fetchTracks(for: playlistID)
        var refs = playlistTrackRefs(from: existingTracks)
        refs.append(PlaylistTrackRef(trackID: trackID, friendID: friendID))
        try await patchPlaylist(playlistID: playlistID, tracks: refs)
    }

    func updatePlaylistTracks(playlistID: Int, tracks: [Track]) async throws {
        try await patchPlaylist(playlistID: playlistID, tracks: playlistTrackRefs(from: tracks))
    }

    func createPlaylist(name: String) async throws -> Playlist {
        let payload = CreatePlaylistRequest(name: name, tracks: [])
        let body = try JSONEncoder().encode(payload)
        return try await request(path: "/api/playlists", method: "POST", body: body)
    }

    func deletePlaylist(id: Int) async throws {
        _ = try await rawRequest(path: "/api/playlists?id=\(id)", method: "DELETE")
    }

    private func patchPlaylist(playlistID: Int, tracks: [PlaylistTrackRef]) async throws {
        let payload = PatchPlaylistRequest(id: playlistID, tracks: tracks)
        let body = try JSONEncoder().encode(payload)
        _ = try await rawRequest(path: "/api/playlists", method: "PATCH", body: body)
    }

    private func playlistTrackRefs(from tracks: [Track]) -> [PlaylistTrackRef] {
        tracks.compactMap { track in
            guard let friendID = track.friendID else { return nil }
            return PlaylistTrackRef(trackID: track.trackID, friendID: friendID)
        }
    }

    private func enrichTrackReferences(_ references: [Track], requireTrackDetails: Bool) async throws -> [Track] {
        try await withThrowingTaskGroup(of: (Int, Track).self) { group in
            for (index, reference) in references.enumerated() {
                group.addTask {
                    do {
                        return (index, try await enrichTrackReference(reference))
                    } catch {
                        if requireTrackDetails { throw error }
                        return (index, reference)
                    }
                }
            }

            var tracks = references
            for try await (index, track) in group {
                tracks[index] = track
            }
            return tracks
        }
    }

    private func enrichTrackReference(_ reference: Track) async throws -> Track {
        guard let friendID = reference.friendID else {
            return reference
        }

        let match = try await fetchTrackDetail(trackID: reference.trackID, friendID: friendID)

        return Track(
            trackID: match.trackID,
            friendID: reference.friendID ?? match.friendID,
            releaseID: reference.releaseID ?? match.releaseID,
            position: match.position ?? reference.position,
            title: match.title ?? reference.title,
            artist: match.artist ?? reference.artist,
            albumName: match.albumName ?? reference.albumName,
            physicalIdentifier: match.physicalIdentifier ?? reference.physicalIdentifier,
            duration: match.duration ?? reference.duration,
            albumThumbnailURL: match.albumThumbnailURL ?? reference.albumThumbnailURL,
            audioFileAlbumArtURL: match.audioFileAlbumArtURL ?? reference.audioFileAlbumArtURL,
            localAudioURL: match.localAudioURL ?? reference.localAudioURL,
            bpm: match.bpm ?? reference.bpm,
            embedding: match.embedding ?? reference.embedding,
            durationSeconds: match.durationSeconds ?? reference.durationSeconds,
            appleMusicURL: match.appleMusicURL ?? reference.appleMusicURL,
            discogsURL: match.discogsURL ?? reference.discogsURL,
            youtubeURL: match.youtubeURL ?? reference.youtubeURL
        )
    }
}
