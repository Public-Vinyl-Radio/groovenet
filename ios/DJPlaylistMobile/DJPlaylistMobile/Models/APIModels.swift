import GroovenetAPI
import Foundation

struct Album: Decodable, Identifiable, Hashable {
    let rawID: String?
    let releaseID: String?
    let friendID: Int?
    let artist: String?
    let name: String?
    let physicalIdentifier: String?
    let coverURLString: String?
    let year: String?
    let label: String?
    let format: String?
    let genres: [String]?
    let styles: [String]?
    let trackCount: Int?
    let albumRating: Double?
    let albumNotes: String?
    let purchasePrice: Double?
    let condition: String?
    /// Whether the record is in the library, on the wantlist or passed on. Absent means owned.
    let ownership: Ownership
    let country: String?
    let catalogNumber: String?
    /// The year the music first came out, when known; `year` is the pressing's.
    let originalYear: Int?
    /// Discogs marketplace numbers; only wanted albums in libraries that track prices carry one.
    let market: AlbumMarket?
    let onBandcamp: Bool

    var id: String {
        if let releaseID = releaseID?.nonEmpty, let friendID {
            return "\(releaseID):\(friendID)"
        }
        return physicalIdentifier?.nonEmpty
            ?? rawID?.nonEmpty
            ?? "\(displayArtist)-\(displayName)"
    }

    var displayArtist: String {
        artist?.nonEmpty ?? "Unknown artist"
    }

    var displayName: String {
        name?.nonEmpty ?? "Unknown album"
    }

    var displayPhysicalIdentifier: String {
        physicalIdentifier?.nonEmpty ?? "No physical identifier"
    }

    var coverArtURL: URL? {
        coverArtURL(relativeTo: nil)
    }

    func coverArtURL(relativeTo serverURL: URL?) -> URL? {
        guard let coverURLString = coverURLString?.nonEmpty else { return nil }
        return ArtworkURL.normalized(from: coverURLString, relativeTo: serverURL)
    }

    enum CodingKeys: String, CodingKey {
        case rawID = "id"
        case releaseID = "release_id"
        case friendID = "friend_id"
        case artist
        case artistName = "artist_name"
        case artists
        case creator
        case author
        case name
        case title
        case album
        case albumName = "album_name"
        case physicalIdentifier = "physical_identifier"
        case physicalIdentifierAlt = "physicalIdentifier"
        case libraryIdentifier = "library_identifier"
        case coverURLString = "cover"
        case coverURL = "cover_url"
        case image
        case imageURL = "image_url"
        case albumThumbnail = "album_thumbnail"
        case audioFileAlbumArtUrl = "audio_file_album_art_url"
        case year
        case label
        case format
        case genres
        case styles
        case trackCount = "track_count"
        case albumRating = "album_rating"
        case albumNotes = "album_notes"
        case purchasePrice = "purchase_price"
        case condition
        case ownership
        case country
        case catalogNumber = "catalog_number"
        case originalYear = "original_year"
        case market
        case onBandcamp = "on_bandcamp"
    }

    init(
        rawID: String?,
        releaseID: String?,
        friendID: Int?,
        artist: String?,
        name: String?,
        physicalIdentifier: String?,
        coverURLString: String?,
        year: String?,
        label: String?,
        format: String?,
        genres: [String]?,
        styles: [String]?,
        trackCount: Int?,
        albumRating: Double? = nil,
        albumNotes: String? = nil,
        purchasePrice: Double? = nil,
        condition: String? = nil,
        ownership: Ownership = .owned,
        country: String? = nil,
        catalogNumber: String? = nil,
        originalYear: Int? = nil,
        market: AlbumMarket? = nil,
        onBandcamp: Bool = false
    ) {
        self.rawID = rawID
        self.releaseID = releaseID
        self.friendID = friendID
        self.artist = artist
        self.name = name
        self.physicalIdentifier = physicalIdentifier
        self.coverURLString = coverURLString
        self.year = year
        self.label = label
        self.format = format
        self.genres = genres
        self.styles = styles
        self.trackCount = trackCount
        self.albumRating = albumRating
        self.albumNotes = albumNotes
        self.purchasePrice = purchasePrice
        self.condition = condition
        self.ownership = ownership
        self.country = country
        self.catalogNumber = catalogNumber
        self.originalYear = originalYear
        self.market = market
        self.onBandcamp = onBandcamp
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)

        rawID = Self.decodeLossyString(forKey: .rawID, from: container)
        releaseID = Self.decodeLossyString(forKey: .releaseID, from: container)
        friendID = try container.decodeIfPresent(Int.self, forKey: .friendID)
        year = Self.decodeLossyString(forKey: .year, from: container)
        label = Self.decodeLossyString(forKey: .label, from: container)
        format = Self.decodeLossyString(forKey: .format, from: container)
        genres = try container.decodeIfPresent([String].self, forKey: .genres)
        styles = try container.decodeIfPresent([String].self, forKey: .styles)
        trackCount = try container.decodeIfPresent(Int.self, forKey: .trackCount)
        albumRating = Self.decodeLossyDouble(forKey: .albumRating, from: container)
        albumNotes = Self.decodeLossyString(forKey: .albumNotes, from: container)
        purchasePrice = Self.decodeLossyDouble(forKey: .purchasePrice, from: container)
        condition = Self.decodeLossyString(forKey: .condition, from: container)
        ownership = Ownership(serverValue: Self.decodeLossyString(forKey: .ownership, from: container))
        country = Self.decodeLossyString(forKey: .country, from: container)
        catalogNumber = Self.decodeLossyString(forKey: .catalogNumber, from: container)
        originalYear = (try? container.decodeIfPresent(Int.self, forKey: .originalYear)) ?? nil
        market = (try? container.decodeIfPresent(AlbumMarket.self, forKey: .market)) ?? nil
        onBandcamp = ((try? container.decodeIfPresent(Bool.self, forKey: .onBandcamp)) ?? nil) ?? false
        physicalIdentifier = Self.decodeLossyString(forKey: .libraryIdentifier, from: container)
            ?? Self.decodeLossyString(forKey: .physicalIdentifier, from: container)
            ?? Self.decodeLossyString(forKey: .physicalIdentifierAlt, from: container)
        coverURLString = Self.decodeLossyString(forKey: .audioFileAlbumArtUrl, from: container)
            ?? Self.decodeLossyString(forKey: .albumThumbnail, from: container)
            ?? Self.decodeLossyString(forKey: .coverURLString, from: container)
            ?? Self.decodeLossyString(forKey: .coverURL, from: container)
            ?? Self.decodeLossyString(forKey: .image, from: container)
            ?? Self.decodeLossyString(forKey: .imageURL, from: container)
        name = Self.decodeLossyString(forKey: .name, from: container)
            ?? Self.decodeLossyString(forKey: .title, from: container)
            ?? Self.decodeLossyString(forKey: .album, from: container)
            ?? Self.decodeLossyString(forKey: .albumName, from: container)

        if let value = Self.decodeLossyString(forKey: .artist, from: container), !value.isEmpty {
            artist = value
        } else if let value = Self.decodeLossyString(forKey: .artistName, from: container), !value.isEmpty {
            artist = value
        } else if let values = try container.decodeIfPresent([String].self, forKey: .artists), !values.isEmpty {
            artist = values.joined(separator: ", ")
        } else if let value = Self.decodeLossyString(forKey: .artists, from: container), !value.isEmpty {
            artist = value
        } else if let value = Self.decodeLossyString(forKey: .creator, from: container), !value.isEmpty {
            artist = value
        } else if let value = Self.decodeLossyString(forKey: .author, from: container), !value.isEmpty {
            artist = value
        } else {
            artist = nil
        }
    }

    private static func decodeLossyString(
        forKey key: CodingKeys,
        from container: KeyedDecodingContainer<CodingKeys>
    ) -> String? {
        if let stringValue = try? container.decodeIfPresent(String.self, forKey: key),
           !stringValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return stringValue
        }
        if let intValue = try? container.decodeIfPresent(Int.self, forKey: key) {
            return String(intValue)
        }
        return nil
    }

    private static func decodeLossyDouble(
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
}

private extension String {
    var nonEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

struct UpdateAlbumRequest: Encodable {
    let release_id: String
    let friend_id: Int
    let album_rating: Double
    let album_notes: String
    let purchase_price: Double
    let condition: String
    let library_identifier: String
}

struct TrackSearchResponse: Decodable {
    let hits: [Track]
}

struct AlbumSearchResponse: Decodable {
    let hits: [Album]
}

struct AlbumDetailResponse: Decodable {
    let album: Album
    let tracks: [Track]
}

struct RecommendationsBatchRequest: Encodable {
    let tracks: [PlaylistTrackRef]
    let limit_identity: Int
    let limit_audio: Int
}

struct TrackBatchRequest: Encodable {
    let tracks: [PlaylistTrackRef]
}

struct RecommendationCandidateMetadata: Decodable {
    let title: String
    let artist: String
    let album: String
    let bpm: Double?
    let albumThumbnail: String?
}

struct RecommendationCandidate: Decodable {
    let trackId: String
    let friendId: Int
    let simIdentity: Double?
    let simAudio: Double?
    let metadata: RecommendationCandidateMetadata
}

struct RecommendationsResponse: Decodable {
    let candidates: [RecommendationCandidate]
}

struct Friend: Decodable, Identifiable, Hashable {
    let id: Int
    let username: String
}

struct FriendsResponse: Decodable {
    let results: [Friend]
}

struct APIErrorResponse: Decodable {
    let error: String
    let message: String?
}
