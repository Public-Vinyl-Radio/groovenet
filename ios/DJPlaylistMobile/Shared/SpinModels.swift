import Foundation

/// One item of `GET /api/spins`: a spin session with what was played (#1505).
/// Mirrors `spinSessionDetailSchema` in `@groovenet/contracts`.
struct SpinEntry: Decodable, Hashable {
    struct Session: Decodable, Hashable {
        let id: Int
        let friendID: Int
        let releaseID: String
        let medium: String
        let outputName: String?
        let selectionMode: String
        let playedAt: String
        let note: String?
        let contextType: String?
        let provenance: String?
        let confidence: Double?
        let correctedAt: String?

        enum CodingKeys: String, CodingKey {
            case id, medium, note, provenance, confidence
            case friendID = "friend_id"
            case releaseID = "release_id"
            case outputName = "output_name"
            case selectionMode = "selection_mode"
            case playedAt = "played_at"
            case contextType = "context_type"
            case correctedAt = "corrected_at"
        }
    }

    struct Selection: Decodable, Hashable {
        let ordinal: Int
        let selectionType: String
        let sideKey: String?

        enum CodingKeys: String, CodingKey {
            case ordinal
            case selectionType = "selection_type"
            case sideKey = "side_key"
        }
    }

    struct TrackEvent: Decodable, Hashable {
        let trackID: String
        let friendID: Int
        let playedAt: String
        let ordinal: Int
        let sideKey: String?
        let positionSnapshot: String?
        let titleSnapshot: String?
        let artistSnapshot: String?
        let albumSnapshot: String?

        enum CodingKeys: String, CodingKey {
            case ordinal
            case trackID = "track_id"
            case friendID = "friend_id"
            case playedAt = "played_at"
            case sideKey = "side_key"
            case positionSnapshot = "position_snapshot"
            case titleSnapshot = "title_snapshot"
            case artistSnapshot = "artist_snapshot"
            case albumSnapshot = "album_snapshot"
        }
    }

    struct Derived: Decodable, Hashable {
        let isFullAlbumSpin: Bool

        enum CodingKeys: String, CodingKey { case isFullAlbumSpin = "is_full_album_spin" }
    }

    struct AlbumSummary: Decodable, Hashable {
        let title: String?
        let artist: String?
        let thumbnail: String?
    }

    let session: Session
    let selections: [Selection]
    let trackEvents: [TrackEvent]
    let derived: Derived
    let album: AlbumSummary?

    enum CodingKeys: String, CodingKey {
        case session, selections, derived, album
        case trackEvents = "track_events"
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        session = try container.decode(Session.self, forKey: .session)
        selections = try container.decodeIfPresent([Selection].self, forKey: .selections) ?? []
        trackEvents = try container.decodeIfPresent([TrackEvent].self, forKey: .trackEvents) ?? []
        derived = try container.decodeIfPresent(Derived.self, forKey: .derived) ?? Derived(isFullAlbumSpin: false)
        album = try container.decodeIfPresent(AlbumSummary.self, forKey: .album)
    }
}

/// `GET /api/spins`: a page and the cursor for the next one.
struct SpinPage: Decodable {
    let items: [SpinEntry]
    let nextCursor: String?

    enum CodingKeys: String, CodingKey {
        case items
        case nextCursor = "next_cursor"
    }
}

/// `GET /api/spins/track-stats`.
struct SpinTrackStats: Decodable, Equatable {
    let playCount: Int
    let lastPlayedAt: String?

    enum CodingKeys: String, CodingKey {
        case playCount = "play_count"
        case lastPlayedAt = "last_played_at"
    }
}
