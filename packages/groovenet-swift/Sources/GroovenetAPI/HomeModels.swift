import Foundation

/// `GET /api/home`: what the web Home page shows. Only the sections the app uses are decoded;
/// `attention` is left out on purpose (decided in epic #1441).
public struct HomeResponse: Decodable, Equatable, Sendable {
    public struct Counts: Decodable, Equatable, Sendable {
        public let tracks: Int
        public let albums: Int
        public let playlists: Int

        public init(tracks: Int, albums: Int, playlists: Int) {
            self.tracks = tracks
            self.albums = albums
            self.playlists = playlists
        }
    }

    public struct Arrival: Decodable, Equatable, Identifiable, Sendable {
        public let releaseID: String
        public let title: String
        public let artist: String
        public let thumbnail: String?
        public let dateAdded: String
        public let playCount: Int
        public let albumRating: Int?

        public var id: String { releaseID }

        /// Null and the column's default 0 both mean unrated, as on the web.
        public var isUnrated: Bool { (albumRating ?? 0) < 1 }

        enum CodingKeys: String, CodingKey {
            case releaseID = "release_id"
            case title, artist, thumbnail
            case dateAdded = "date_added"
            case playCount = "play_count"
            case albumRating = "album_rating"
        }
    }

    public struct NewArrivals: Decodable, Equatable, Sendable {
        public let windowDays: Int
        public let unratedCount: Int
        public let items: [Arrival]

        enum CodingKeys: String, CodingKey {
            case windowDays = "window_days"
            case unratedCount = "unrated_count"
            case items
        }
    }

    public struct RecentPlaylist: Decodable, Equatable, Identifiable, Sendable {
        public let id: Int
        public let name: String
        public let createdAt: String
        public let trackCount: Int
        public let durationSeconds: Double
        public let durationKnownShare: Double

        enum CodingKeys: String, CodingKey {
            case id, name
            case createdAt = "created_at"
            case trackCount = "track_count"
            case durationSeconds = "duration_seconds"
            case durationKnownShare = "duration_known_share"
        }
    }

    public struct Playlists: Decodable, Equatable, Sendable {
        public let recent: [RecentPlaylist]
    }

    public let counts: Counts
    public let newArrivals: NewArrivals
    public let playlists: Playlists

    enum CodingKeys: String, CodingKey {
        case counts
        case newArrivals = "new_arrivals"
        case playlists
    }
}

/// `GET /api/spins/recap`, reduced to the four stats Home's month card shows.
public struct SpinRecapStats: Decodable, Equatable, Sendable {
    public struct Comparison: Decodable, Equatable, Sendable {
        public let value: Double
        public let previous: Double
    }

    public let spins: Comparison
    public let hours: Comparison
    public let recordsPulled: Comparison
    public let newToRotation: Comparison
    public let hoursKnownShare: Double

    enum CodingKeys: String, CodingKey {
        case spins, hours
        case recordsPulled = "records_pulled"
        case newToRotation = "new_to_rotation"
        case hoursKnownShare = "hours_known_share"
    }
}

/// `GET /api/spins/recap` as the Spins screen's recap card reads it: the four stats,
/// the vinyl/digital split and the month's genre mix.
public struct SpinRecap: Decodable, Equatable, Sendable {
    public struct Split: Decodable, Equatable, Sendable {
        public let vinyl: Int
        public let digital: Int

        public init(vinyl: Int, digital: Int) {
            self.vinyl = vinyl
            self.digital = digital
        }
    }

    public struct Genre: Decodable, Equatable, Sendable {
        public let genreID: String?
        public let name: String
        public let spins: Double
        public let share: Double

        enum CodingKeys: String, CodingKey {
            case genreID = "genre_id"
            case name, spins, share
        }
    }

    public let stats: SpinRecapStats
    public let split: Split
    public let genres: [Genre]

    enum CodingKeys: String, CodingKey {
        case stats, split
        case genreMix = "genre_mix"
    }

    private struct GenreMix: Decodable {
        let current: [Genre]
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        stats = try container.decode(SpinRecapStats.self, forKey: .stats)
        split = try container.decode(Split.self, forKey: .split)
        genres = try container.decode(GenreMix.self, forKey: .genreMix).current
    }
}

struct SpinRecapResponse: Decodable {
    let stats: SpinRecapStats
}
