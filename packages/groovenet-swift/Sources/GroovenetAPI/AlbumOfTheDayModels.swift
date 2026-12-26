import Foundation

/// `GET /api/albums/of-the-day`: the daily vinyl picks (epic #1630). Mirrors
/// `albumOfTheDayResponseSchema` in @groovenet/contracts.
public struct AlbumOfTheDayPick: Decodable, Equatable, Identifiable, Sendable {
    /// 1 is the headline; the headline engine rotates.
    public let slot: Int
    public let engine: String
    public let engineLabel: String
    public let albumID: Int
    public let releaseID: String
    public let friendID: Int
    public let title: String
    public let artist: String
    /// The free sides on offer (C, D). Empty: the whole record.
    public let sides: [String]
    public let reason: String
    /// The first fingerprinted vinyl spin of the album since the push; set by play tracking.
    public let hitAt: String?
    /// The album's physical identifier, nil when none is set.
    public let libraryIdentifier: String?
    public let coverURL: String?
    public let openedAt: String?

    public var id: Int { slot }

    /// Played, from play tracking alone: no button sets it.
    public var isPlayed: Bool { hitAt != nil }

    /// "Sides C–D", "Side B", or "Whole record".
    public var sideChip: String {
        guard !sides.isEmpty else { return "Whole record" }
        return "\(sides.count == 1 ? "Side" : "Sides") \(Self.formatSides(sides))"
    }

    /// The identifier to show, or nil for blank text.
    public var displayIdentifier: String? {
        let trimmed = libraryIdentifier?.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed?.isEmpty == false ? trimmed : nil
    }

    /// "C–D", "A, C", "A–B, D": a run of consecutive single letters joins with an en dash.
    /// The same grouping as the server's banner.
    public static func formatSides(_ sides: [String]) -> String {
        var runs: [[String]] = []
        for side in sides {
            if let prev = runs.last?.last,
               side.unicodeScalars.count == 1, prev.unicodeScalars.count == 1,
               let a = side.unicodeScalars.first?.value, let b = prev.unicodeScalars.first?.value,
               a == b + 1 {
                runs[runs.count - 1].append(side)
            } else {
                runs.append([side])
            }
        }
        return runs
            .map { $0.count > 1 ? "\($0[0])–\($0[$0.count - 1])" : $0[0] }
            .joined(separator: ", ")
    }

    enum CodingKeys: String, CodingKey {
        case slot, engine, title, artist, sides, reason
        case engineLabel = "engine_label"
        case albumID = "album_id"
        case releaseID = "release_id"
        case friendID = "friend_id"
        case hitAt = "hit_at"
        case libraryIdentifier = "library_identifier"
        case coverURL = "cover_url"
        case openedAt = "opened_at"
    }

    public init(
        slot: Int, engine: String = "random", engineLabel: String = "Random", albumID: Int = 1,
        releaseID: String = "1", friendID: Int = 1, title: String, artist: String,
        sides: [String] = [], reason: String = "", hitAt: String? = nil,
        libraryIdentifier: String? = nil, coverURL: String? = nil, openedAt: String? = nil
    ) {
        self.slot = slot
        self.engine = engine
        self.engineLabel = engineLabel
        self.albumID = albumID
        self.releaseID = releaseID
        self.friendID = friendID
        self.title = title
        self.artist = artist
        self.sides = sides
        self.reason = reason
        self.hitAt = hitAt
        self.libraryIdentifier = libraryIdentifier
        self.coverURL = coverURL
        self.openedAt = openedAt
    }
}

public struct AlbumOfTheDayDay: Decodable, Equatable, Identifiable, Sendable {
    /// Local date, YYYY-MM-DD.
    public let date: String
    public let notifiedAt: String?
    public let hits: Int
    /// In slot order, headline first.
    public let picks: [AlbumOfTheDayPick]

    public var id: String { date }

    /// Whether any pick of the day reached the turntable.
    public var anyPlayed: Bool { picks.contains(where: \.isPlayed) }

    enum CodingKeys: String, CodingKey {
        case date, hits, picks
        case notifiedAt = "notified_at"
    }

    public init(date: String, notifiedAt: String? = nil, hits: Int = 0, picks: [AlbumOfTheDayPick]) {
        self.date = date
        self.notifiedAt = notifiedAt
        self.hits = hits
        self.picks = picks.sorted { $0.slot < $1.slot }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            date: try c.decode(String.self, forKey: .date),
            notifiedAt: try c.decodeIfPresent(String.self, forKey: .notifiedAt),
            hits: try c.decode(Int.self, forKey: .hits),
            picks: try c.decode([AlbumOfTheDayPick].self, forKey: .picks)
        )
    }
}

public struct AlbumOfTheDayResponse: Decodable, Equatable, Sendable {
    public let timeZone: String
    /// When today's picks arrive, "HH:MM" in `timeZone`.
    public let pushTime: String
    /// The current local date, YYYY-MM-DD.
    public let today: String
    /// Whether the profile has the `album_of_the_day` banner category on. Off: no picks are made.
    public let enabled: Bool
    public let showEngine: Bool
    /// Whether the profile resolves to a library: its own, else the owner's. Older servers omit it (true).
    public let hasLibrary: Bool
    /// Newest first.
    public let days: [AlbumOfTheDayDay]

    enum CodingKeys: String, CodingKey {
        case enabled, today, days
        case timeZone = "time_zone"
        case pushTime = "push_time"
        case showEngine = "show_engine"
        case hasLibrary = "has_library"
    }

    public init(
        timeZone: String = "UTC", pushTime: String = "07:00", today: String, enabled: Bool = true,
        showEngine: Bool = false, hasLibrary: Bool = true, days: [AlbumOfTheDayDay]
    ) {
        self.timeZone = timeZone
        self.pushTime = pushTime
        self.today = today
        self.enabled = enabled
        self.showEngine = showEngine
        self.hasLibrary = hasLibrary
        self.days = days
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            timeZone: try c.decode(String.self, forKey: .timeZone),
            pushTime: try c.decode(String.self, forKey: .pushTime),
            today: try c.decode(String.self, forKey: .today),
            enabled: try c.decode(Bool.self, forKey: .enabled),
            showEngine: try c.decode(Bool.self, forKey: .showEngine),
            hasLibrary: try c.decodeIfPresent(Bool.self, forKey: .hasLibrary) ?? true,
            days: try c.decode([AlbumOfTheDayDay].self, forKey: .days)
        )
    }
}

/// `POST /api/albums/of-the-day/open`: when the card was first opened.
public struct AlbumOfTheDayOpenResponse: Decodable, Equatable, Sendable {
    public let openedAt: String

    enum CodingKeys: String, CodingKey { case openedAt = "opened_at" }
}
