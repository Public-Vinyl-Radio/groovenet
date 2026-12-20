import GroovenetAPI
import Foundation

// Search's start screen and result order. Pure, so the rules are tested without a view.
// History is device-local (UserDefaults): it is never sent to the server or to analytics.

enum SearchSectionKind: Hashable, Sendable { case albums, tracks }

enum SearchRanking {
    /// Rows each section shows before "See All".
    static let albumPreview = 4
    static let trackPreview = 5

    /// Tracks first unless an album's title or artist matches the query closely: exactly, or by
    /// prefix ("marcos" matches "Marcos Valle"). Fuzzy album hits then no longer bury track matches.
    static func sectionOrder(query: String, albums: [Album]) -> [SearchSectionKind] {
        let needle = fold(query)
        guard !needle.isEmpty else { return [.albums, .tracks] }
        let closeMatch = albums.contains { album in
            [album.name, album.artist].contains { field in
                guard let field else { return false }
                return fold(field).hasPrefix(needle)
            }
        }
        return closeMatch ? [.albums, .tracks] : [.tracks, .albums]
    }

    /// Case and diacritic-insensitive, trimmed.
    static func fold(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
    }
}

/// An album or track opened from search, kept so the start screen can reopen it.
struct RecentlyOpened: Codable, Identifiable, Hashable {
    enum Kind: String, Codable { case album, track }

    let kind: Kind
    let id: String
    let title: String
    let subtitle: String
    let coverURLString: String?
    let releaseID: String?
    let friendID: Int?
    let track: Track?

    init(album: Album) {
        kind = .album
        id = "album:\(album.id)"
        title = album.displayName
        subtitle = album.displayArtist
        coverURLString = album.coverURLString
        releaseID = album.releaseID
        friendID = album.friendID
        track = nil
    }

    init(track: Track) {
        kind = .track
        id = "track:\(track.id)"
        title = track.displayTitle
        subtitle = track.displayArtist
        coverURLString = track.audioFileAlbumArtURL ?? track.albumThumbnailURL
        releaseID = track.releaseID
        friendID = track.friendID
        self.track = track
    }

    /// A light album built from what was kept; the detail view loads the rest by release ID.
    var asAlbum: Album {
        Album(
            rawID: nil, releaseID: releaseID, friendID: friendID, artist: subtitle, name: title,
            physicalIdentifier: nil, coverURLString: coverURLString, year: nil, label: nil, format: nil,
            genres: nil, styles: nil, trackCount: nil
        )
    }
}

/// The last searches and the last things opened from search.
struct SearchHistory: Codable, Equatable {
    static let maxRecents = 8
    static let maxOpened = 8

    private(set) var recents: [String] = []
    private(set) var opened: [RecentlyOpened] = []

    var isEmpty: Bool { recents.isEmpty && opened.isEmpty }

    /// Newest first, one entry per query (ignoring case), at most `maxRecents`.
    mutating func record(query: String) {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        recents.removeAll { $0.caseInsensitiveCompare(text) == .orderedSame }
        recents.insert(text, at: 0)
        recents = Array(recents.prefix(Self.maxRecents))
    }

    mutating func removeRecent(_ query: String) {
        recents.removeAll { $0 == query }
    }

    mutating func clearRecents() { recents = [] }

    mutating func recordOpened(_ item: RecentlyOpened) {
        opened.removeAll { $0.id == item.id }
        opened.insert(item, at: 0)
        opened = Array(opened.prefix(Self.maxOpened))
    }

    mutating func clearOpened() { opened = [] }
}

/// Keeps `SearchHistory` in UserDefaults.
struct SearchHistoryStore {
    static let key = "SearchView.history.v1"
    var defaults: UserDefaults = .standard

    func load() -> SearchHistory {
        guard let data = defaults.data(forKey: Self.key),
              let history = try? JSONDecoder().decode(SearchHistory.self, from: data) else { return SearchHistory() }
        return history
    }

    func save(_ history: SearchHistory) {
        if let data = try? JSONEncoder().encode(history) { defaults.set(data, forKey: Self.key) }
    }
}
