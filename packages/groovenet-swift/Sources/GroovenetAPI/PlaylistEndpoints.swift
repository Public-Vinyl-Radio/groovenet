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
        let references = try await fetchPlaylistReferences(for: playlistID)
        let tracks = try await hydrate(
            references.tracks, requireTrackDetails: requireTrackDetails, positionsAreSlots: references.positionsAreSlots
        )
        return TracksResponse(playlistName: references.playlistName, tracks: tracks)
    }

    /// The playlist's entries as stored, in playlist order, without fetching any track details.
    internal func fetchPlaylistReferences(
        for playlistID: Int
    ) async throws -> (playlistName: String?, tracks: [Track], positionsAreSlots: Bool) {
        let data = try await rawRequest(path: "/api/playlists/\(playlistID)/tracks")

        // An older server answered with full tracks, whose `position` is the record side.
        if let tracks = try? JSONDecoder().decode([Track].self, from: data) {
            return (nil, tracks, false)
        }
        // The current shape: references whose `position` is the playlist slot (0, 1, …).
        let detail = try Self.decode(TracksResponse.self, from: data)
        return (detail.playlistName, Self.playlistOrdered(detail.tracks), true)
    }

    /// References sorted by their playlist slot, when every one carries a numeric slot; else as sent.
    internal static func playlistOrdered(_ references: [Track]) -> [Track] {
        let slots = references.map { $0.position.flatMap { Int($0) } }
        guard !references.isEmpty, slots.allSatisfy({ $0 != nil }) else { return references }
        return references.indices
            .sorted { (slots[$0]!, $0) < (slots[$1]!, $1) }
            .map { references[$0] }
    }

    /// The most references one `POST /api/tracks/batch` carries.
    internal static var trackBatchSize: Int { 100 }
    /// The most single-track GETs in flight at once, for entries the batch did not return.
    internal static var singleTrackConcurrency: Int { 4 }

    /// Details for every reference, in the references' order. One batch request per
    /// `trackBatchSize` entries; a single GET only for entries the batch did not return.
    /// Cancellation always throws: a cancelled load never comes back as references.
    private func hydrate(_ references: [Track], requireTrackDetails: Bool, positionsAreSlots: Bool) async throws -> [Track] {
        var keys: [String] = []
        var refsByKey: [String: (trackID: String, friendID: Int)] = [:]
        for reference in references {
            guard let friendID = reference.friendID else { continue }
            let key = Self.entryKey(trackID: reference.trackID, friendID: friendID)
            if refsByKey[key] == nil {
                refsByKey[key] = (reference.trackID, friendID)
                keys.append(key)
            }
        }

        var found: [String: Track] = [:]
        var failures: [String: Error] = [:]
        for start in stride(from: 0, to: keys.count, by: Self.trackBatchSize) {
            try Task.checkCancellation()
            let chunk = keys[start ..< min(start + Self.trackBatchSize, keys.count)].compactMap { refsByKey[$0] }
            do {
                for track in try await fetchTrackBatch(chunk) {
                    guard let friendID = track.friendID else { continue }
                    let key = Self.entryKey(trackID: track.trackID, friendID: friendID)
                    if refsByKey[key] != nil { found[key] = track }
                }
            } catch {
                if Self.isCancellation(error) { throw CancellationError() }
                Self.debugLogHydration("batch of \(chunk.count) failed, fetching one by one: \(error)")
            }
        }

        let missing = keys.filter { found[$0] == nil }
        if !missing.isEmpty {
            try await withThrowingTaskGroup(of: (String, Result<Track, Error>).self) { group in
                var next = missing.makeIterator()
                func addNext() {
                    guard let key = next.next(), let ref = refsByKey[key] else { return }
                    group.addTask {
                        do {
                            return (key, .success(try await fetchTrackDetail(trackID: ref.trackID, friendID: ref.friendID)))
                        } catch {
                            if Self.isCancellation(error) { throw CancellationError() }
                            return (key, .failure(error))
                        }
                    }
                }
                for _ in 0 ..< Self.singleTrackConcurrency { addNext() }
                while let (key, result) = try await group.next() {
                    switch result {
                    case let .success(track): found[key] = track
                    case let .failure(error):
                        failures[key] = error
                        Self.debugLogHydration("\(key) unavailable: \(error)")
                    }
                    addNext()
                }
            }
        }
        try Task.checkCancellation()

        return try references.map { reference in
            guard let friendID = reference.friendID else { return reference }
            let key = Self.entryKey(trackID: reference.trackID, friendID: friendID)
            if let match = found[key] { return Self.merge(reference, with: match, positionIsSlot: positionsAreSlots) }
            if requireTrackDetails {
                throw failures[key] ?? APIError.serverError(statusCode: 404, message: "Track not found")
            }
            return positionsAreSlots ? Self.unavailable(reference) : reference
        }
    }

    private func fetchTrackBatch(_ refs: [(trackID: String, friendID: Int)]) async throws -> [Track] {
        let body = try JSONEncoder().encode(TrackBatchRequest(tracks: refs.map {
            PlaylistTrackRef(trackID: $0.trackID, friendID: $0.friendID)
        }))
        let data = try await rawRequest(path: "/api/tracks/batch", method: "POST", body: body)
        // One row the decoder can't read must not cost the others their details.
        return try Self.decode([LossyTrack].self, from: data).compactMap(\.track)
    }

    private static func entryKey(trackID: String, friendID: Int) -> String { "\(friendID):\(trackID)" }

    private static func isCancellation(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        if let urlError = error as? URLError, urlError.code == .cancelled { return true }
        return false
    }

    /// An entry that could not be loaded: its playlist slot is not a record side, so it is dropped.
    private static func unavailable(_ reference: Track) -> Track {
        Track(
            trackID: reference.trackID, friendID: reference.friendID, releaseID: reference.releaseID,
            position: nil, title: reference.title, artist: reference.artist, albumName: reference.albumName,
            physicalIdentifier: reference.physicalIdentifier, duration: reference.duration,
            albumThumbnailURL: reference.albumThumbnailURL, audioFileAlbumArtURL: reference.audioFileAlbumArtURL,
            localAudioURL: reference.localAudioURL, bpm: reference.bpm, embedding: reference.embedding,
            durationSeconds: reference.durationSeconds
        )
    }

    private static func debugLogHydration(_ message: String) {
#if DEBUG
        print("[API] Playlist hydration: \(message)")
#endif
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
        // References only: the PATCH needs ids and order, never details that might fail to load.
        var refs = playlistTrackRefs(from: try await fetchPlaylistReferences(for: playlistID).tracks)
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

    /// The reference's playlist facts over the fetched track's details. A playlist slot never
    /// stands in for a record side the track lacks.
    private static func merge(_ reference: Track, with match: Track, positionIsSlot: Bool) -> Track {
        return Track(
            trackID: reference.trackID,
            friendID: reference.friendID ?? match.friendID,
            releaseID: reference.releaseID ?? match.releaseID,
            position: match.position ?? (positionIsSlot ? nil : reference.position),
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
            youtubeURL: match.youtubeURL ?? reference.youtubeURL,
            key: match.key ?? reference.key,
            genreTags: match.genreTags.isEmpty ? reference.genreTags : match.genreTags,
            albumOwnership: match.albumOwnership ?? reference.albumOwnership,
            year: match.year ?? reference.year,
            originalYear: match.originalYear ?? reference.originalYear,
            bpmConfidence: match.bpmConfidence ?? reference.bpmConfidence,
            keyConfidence: match.keyConfidence ?? reference.keyConfidence
        )
    }
}
