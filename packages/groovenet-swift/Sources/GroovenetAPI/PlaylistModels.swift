import Foundation

public struct Playlist: Decodable, Identifiable, Hashable, Sendable {
    public let id: Int
    public let name: String
    public let createdAt: String?
    public let tracks: [Track]?

    public init(id: Int, name: String, createdAt: String? = nil, tracks: [Track]? = nil) {
        self.id = id
        self.name = name
        self.createdAt = createdAt
        self.tracks = tracks
    }

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case createdAt = "created_at"
        case tracks
    }
}

public struct Track: Codable, Identifiable, Hashable, Sendable {
    public let trackID: String
    public let friendID: Int?
    public let releaseID: String?
    public let position: String?
    public let title: String?
    public let artist: String?
    public let albumName: String?
    public let physicalIdentifier: String?
    public let duration: String?
    public let albumThumbnailURL: String?
    public let audioFileAlbumArtURL: String?
    public let localAudioURL: String?
    public let bpm: Double?
    public let embedding: String?
    public let durationSeconds: Double?
    public let appleMusicURL: String?
    public let discogsURL: String?
    public let youtubeURL: String?
    /// Musical key as stored, e.g. "A minor" or "8A".
    public let key: String?
    /// The track's genre tags: its DJ genres, else the raw `local_tags` words.
    public let genreTags: [String]
    /// The album's ownership as the server sends it (`album_ownership`): "owned", "wanted" or "passed".
    public let albumOwnership: String?
    /// The pressing year as stored (`year`, a four-digit string).
    public let year: String?
    /// The year the music first came out (`original_year`), when known.
    public let originalYear: Int?
    /// Essentia's confidence in `bpm`, 0 to 1 (`bpm_confidence`).
    public let bpmConfidence: Double?
    /// Essentia's confidence in `key`, 0 to 1 (`key_confidence`).
    public let keyConfidence: Double?

    public var id: String { trackID }
    public var displayTitle: String { title?.nonEmpty ?? trackID }
    public var displayArtist: String { artist?.nonEmpty ?? "Unknown artist" }
    /// A playlist entry whose details could not be loaded: nothing to show or play, only its ids (#1618).
    public var isUnavailable: Bool {
        title?.nonEmpty == nil && artist?.nonEmpty == nil && albumName?.nonEmpty == nil
            && localAudioURL?.nonEmpty == nil
    }
    public var displayPosition: String? { position?.nonEmpty }
    public var displayAlbumName: String { albumName?.nonEmpty ?? "Unknown album" }
    public var displayPhysicalIdentifier: String? { physicalIdentifier?.nonEmpty }
    public var displayDuration: String? {
        if let duration = duration?.nonEmpty {
            return duration
        }
        if let seconds = durationSeconds, seconds > 0 {
            let mins = Int(seconds) / 60
            let secs = Int(seconds) % 60
            return String(format: "%d:%02d", mins, secs)
        }
        return nil
    }
    public var albumArtURL: URL? {
        albumArtURL(relativeTo: nil)
    }

    public func albumArtURL(relativeTo serverURL: URL?) -> URL? {
        let artworkURLString = audioFileAlbumArtURL?.nonEmpty ?? albumThumbnailURL?.nonEmpty
        guard let artworkURLString else { return nil }
        return Self.normalizedArtworkURL(from: artworkURLString, relativeTo: serverURL)
    }

    /// The record side from the position: "A2" is "A", "AA1" is "AA". Numbered
    /// positions ("3", "1-2") carry no side.
    public var side: String? {
        guard let position = position?.nonEmpty else { return nil }
        let letters = position.prefix { $0.isLetter }
        guard !letters.isEmpty, position.dropFirst(letters.count).allSatisfy(\.isNumber) else { return nil }
        return letters.uppercased()
    }

    public var displayKey: String? { key?.nonEmpty }

    public var isPlayable: Bool {
        localAudioURL?.nonEmpty != nil
    }

    enum CodingKeys: String, CodingKey {
        case trackID = "track_id"
        case friendID = "friend_id"
        case releaseID = "release_id"
        case position
        case title
        case artist
        case artistName = "artist_name"
        case artists
        case creator
        case author
        case albumName = "album_name"
        case album
        case physicalIdentifier = "physical_identifier"
        case physicalIdentifierAlt = "physicalIdentifier"
        case libraryIdentifier = "library_identifier"
        case duration
        case albumThumbnailURL = "album_thumbnail"
        case audioFileAlbumArtURL = "audio_file_album_art_url"
        case localAudioURL = "local_audio_url"
        case bpm
        case embedding
        case durationSeconds = "duration_seconds"
        case appleMusicURL = "apple_music_url"
        case discogsURL = "discogs_url"
        case youtubeURL = "youtube_url"
        case key
        case trackGenres = "track_genres"
        case localTags = "local_tags"
        case albumOwnership = "album_ownership"
        case year
        case originalYear = "original_year"
        case bpmConfidence = "bpm_confidence"
        case keyConfidence = "key_confidence"
    }

    private struct GenreName: Decodable {
        let name: String
    }

    public init(
        trackID: String,
        friendID: Int?,
        releaseID: String?,
        position: String?,
        title: String?,
        artist: String?,
        albumName: String?,
        physicalIdentifier: String?,
        duration: String?,
        albumThumbnailURL: String?,
        audioFileAlbumArtURL: String? = nil,
        localAudioURL: String?,
        bpm: Double?,
        embedding: String?,
        durationSeconds: Double? = nil,
        appleMusicURL: String? = nil,
        discogsURL: String? = nil,
        youtubeURL: String? = nil,
        key: String? = nil,
        genreTags: [String] = [],
        albumOwnership: String? = nil,
        year: String? = nil,
        originalYear: Int? = nil,
        bpmConfidence: Double? = nil,
        keyConfidence: Double? = nil
    ) {
        self.trackID = trackID
        self.friendID = friendID
        self.releaseID = releaseID
        self.position = position
        self.title = title
        self.artist = artist
        self.albumName = albumName
        self.physicalIdentifier = physicalIdentifier
        self.duration = duration
        self.albumThumbnailURL = albumThumbnailURL
        self.audioFileAlbumArtURL = audioFileAlbumArtURL
        self.localAudioURL = localAudioURL
        self.bpm = bpm
        self.embedding = embedding
        self.durationSeconds = durationSeconds
        self.appleMusicURL = appleMusicURL
        self.discogsURL = discogsURL
        self.youtubeURL = youtubeURL
        self.key = key
        self.genreTags = genreTags
        self.albumOwnership = albumOwnership
        self.year = year
        self.originalYear = originalYear
        self.bpmConfidence = bpmConfidence
        self.keyConfidence = keyConfidence
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)

        trackID = try container.decode(String.self, forKey: .trackID)
        friendID = try container.decodeIfPresent(Int.self, forKey: .friendID)
        releaseID = Self.decodeOptionalString(forKey: .releaseID, from: container)
        position = Self.decodeOptionalString(forKey: .position, from: container)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        if let albumNameValue = try container.decodeIfPresent(String.self, forKey: .albumName),
           !albumNameValue.isEmpty {
            albumName = albumNameValue
        } else {
            albumName = try container.decodeIfPresent(String.self, forKey: .album)
        }
        physicalIdentifier = Self.decodeOptionalString(forKey: .libraryIdentifier, from: container)
            ?? Self.decodeOptionalString(forKey: .physicalIdentifier, from: container)
            ?? Self.decodeOptionalString(forKey: .physicalIdentifierAlt, from: container)
        duration = try container.decodeIfPresent(String.self, forKey: .duration)
        albumThumbnailURL = Self.decodeOptionalString(forKey: .albumThumbnailURL, from: container)
        audioFileAlbumArtURL = Self.decodeOptionalString(forKey: .audioFileAlbumArtURL, from: container)
        localAudioURL = try container.decodeIfPresent(String.self, forKey: .localAudioURL)
        bpm = Self.decodeOptionalDouble(forKey: .bpm, from: container)
        durationSeconds = Self.decodeOptionalDouble(forKey: .durationSeconds, from: container)
        embedding = Self.decodeOptionalEmbedding(from: container)
        appleMusicURL = Self.decodeOptionalString(forKey: .appleMusicURL, from: container)
        discogsURL = Self.decodeOptionalString(forKey: .discogsURL, from: container)
        youtubeURL = Self.decodeOptionalString(forKey: .youtubeURL, from: container)
        key = Self.decodeOptionalString(forKey: .key, from: container)
        albumOwnership = Self.decodeOptionalString(forKey: .albumOwnership, from: container)
        year = Self.decodeOptionalString(forKey: .year, from: container)
        originalYear = (try? container.decodeIfPresent(Int.self, forKey: .originalYear)) ?? nil
        bpmConfidence = Self.decodeOptionalDouble(forKey: .bpmConfidence, from: container)
        keyConfidence = Self.decodeOptionalDouble(forKey: .keyConfidence, from: container)
        let genres = ((try? container.decodeIfPresent([GenreName].self, forKey: .trackGenres)) ?? nil) ?? []
        let reconciled = genres.compactMap { $0.name.nonEmpty }
        if !reconciled.isEmpty {
            genreTags = reconciled
        } else {
            let raw = ((try? container.decodeIfPresent(String.self, forKey: .localTags)) ?? nil) ?? ""
            genreTags = raw.split(separator: ",").compactMap { String($0).nonEmpty }
        }

        if let value = try container.decodeIfPresent(String.self, forKey: .artist), !value.isEmpty {
            artist = value
        } else if let value = try container.decodeIfPresent(String.self, forKey: .artistName), !value.isEmpty {
            artist = value
        } else if let values = try container.decodeIfPresent([String].self, forKey: .artists), !values.isEmpty {
            artist = values.joined(separator: ", ")
        } else if let value = try container.decodeIfPresent(String.self, forKey: .artists), !value.isEmpty {
            artist = value
        } else if let value = try container.decodeIfPresent(String.self, forKey: .creator), !value.isEmpty {
            artist = value
        } else if let value = try container.decodeIfPresent(String.self, forKey: .author), !value.isEmpty {
            artist = value
        } else {
            artist = nil
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(trackID, forKey: .trackID)
        try container.encodeIfPresent(friendID, forKey: .friendID)
        try container.encodeIfPresent(releaseID, forKey: .releaseID)
        try container.encodeIfPresent(position, forKey: .position)
        try container.encodeIfPresent(title, forKey: .title)
        try container.encodeIfPresent(artist, forKey: .artist)
        try container.encodeIfPresent(albumName, forKey: .albumName)
        try container.encodeIfPresent(physicalIdentifier, forKey: .physicalIdentifier)
        try container.encodeIfPresent(duration, forKey: .duration)
        try container.encodeIfPresent(albumThumbnailURL, forKey: .albumThumbnailURL)
        try container.encodeIfPresent(audioFileAlbumArtURL, forKey: .audioFileAlbumArtURL)
        try container.encodeIfPresent(localAudioURL, forKey: .localAudioURL)
        try container.encodeIfPresent(bpm, forKey: .bpm)
        try container.encodeIfPresent(embedding, forKey: .embedding)
        try container.encodeIfPresent(durationSeconds, forKey: .durationSeconds)
        try container.encodeIfPresent(appleMusicURL, forKey: .appleMusicURL)
        try container.encodeIfPresent(discogsURL, forKey: .discogsURL)
        try container.encodeIfPresent(youtubeURL, forKey: .youtubeURL)
        try container.encodeIfPresent(key, forKey: .key)
        try container.encodeIfPresent(albumOwnership, forKey: .albumOwnership)
        try container.encodeIfPresent(year, forKey: .year)
        try container.encodeIfPresent(originalYear, forKey: .originalYear)
        try container.encodeIfPresent(bpmConfidence, forKey: .bpmConfidence)
        try container.encodeIfPresent(keyConfidence, forKey: .keyConfidence)
        if !genreTags.isEmpty {
            try container.encode(genreTags.joined(separator: ", "), forKey: .localTags)
        }
    }

    private static func decodeOptionalString(
        forKey key: CodingKeys,
        from container: KeyedDecodingContainer<CodingKeys>
    ) -> String? {
        if let stringValue = try? container.decodeIfPresent(String.self, forKey: key),
           !stringValue.isEmpty {
            return stringValue
        }
        if let intValue = try? container.decodeIfPresent(Int.self, forKey: key) {
            return String(intValue)
        }
        return nil
    }

    private static func normalizedArtworkURL(from rawURLString: String, relativeTo serverURL: URL?) -> URL? {
        let trimmed = rawURLString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        if let serverURL,
           var components = URLComponents(string: trimmed) {
            if components.scheme == nil, components.host == nil {
                return URL(string: trimmed, relativeTo: serverURL)?.absoluteURL
            }

            if let host = components.host?.lowercased(), Self.isLocalArtworkHost(host) {
                components.scheme = serverURL.scheme
                components.host = serverURL.host
                components.port = serverURL.port
                return components.url
            }
        }

        return URL(string: trimmed)
    }

    private static func isLocalArtworkHost(_ host: String) -> Bool {
        host == "localhost" || host == "127.0.0.1" || host.hasSuffix(".local") || host.hasSuffix(".home.arpa")
    }

    private static func decodeOptionalDouble(
        forKey key: CodingKeys,
        from container: KeyedDecodingContainer<CodingKeys>
    ) -> Double? {
        if let doubleValue = try? container.decodeIfPresent(Double.self, forKey: key) {
            return doubleValue
        }
        if let intValue = try? container.decodeIfPresent(Int.self, forKey: key) {
            return Double(intValue)
        }
        if let stringValue = try? container.decodeIfPresent(String.self, forKey: key) {
            return Double(stringValue.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return nil
    }

    private static func decodeOptionalEmbedding(
        from container: KeyedDecodingContainer<CodingKeys>
    ) -> String? {
        if let stringValue = try? container.decodeIfPresent(String.self, forKey: .embedding) {
            return stringValue
        }
        if let values = try? container.decodeIfPresent([Double].self, forKey: .embedding) {
            return values.map { String($0) }.joined(separator: ",")
        }
        if let values = try? container.decodeIfPresent([Int].self, forKey: .embedding) {
            return values.map { String($0) }.joined(separator: ",")
        }
        return nil
    }
}

private extension String {
    var nonEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

struct CreatePlaylistRequest: Encodable {
    let name: String
    let tracks: [PlaylistTrackRef]
}

public struct PlaylistTrackRef: Encodable, Sendable {
    private let track_id: String
    private let friend_id: Int

    public init(trackID: String, friendID: Int) {
        track_id = trackID
        friend_id = friendID
    }
}

struct TrackBatchRequest: Encodable {
    let tracks: [PlaylistTrackRef]
}

/// A batch row that decodes to nil instead of failing the whole array.
struct LossyTrack: Decodable {
    let track: Track?

    init(from decoder: Decoder) throws {
        track = try? Track(from: decoder)
    }
}

struct PatchPlaylistRequest: Encodable {
    let id: Int
    let tracks: [PlaylistTrackRef]
}

struct GeneticRequest: Encodable {
    let playlist: [TrackPayload]
}

struct TrackPayload: Encodable {
    let track_id: String
    let title: String?
    let artist: String?
    let bpm: Double?
    let embedding: String?
    let local_audio_url: String?

    init(track: Track) {
        track_id = track.trackID
        title = track.title
        artist = track.artist
        bpm = track.bpm
        embedding = track.embedding
        local_audio_url = track.localAudioURL
    }
}

struct GeneticResponse: Decodable {
    let optimizedPlaylist: [Track]?
    let playlist: [Track]?

    enum CodingKeys: String, CodingKey {
        case optimizedPlaylist = "optimized_playlist"
        case playlist
    }
}

struct PlaylistsResponse: Decodable {
    let playlists: [Playlist]
}

struct TracksResponse: Decodable {
    let playlistName: String?
    let tracks: [Track]

    enum CodingKeys: String, CodingKey {
        case playlistName = "playlist_name"
        case tracks
    }
}
