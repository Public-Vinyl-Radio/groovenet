import Combine
import Foundation
import GroovenetAPI

/// The blocks of the track page, top to bottom (#1444, #1595).
enum TrackPageSection: Equatable, CaseIterable {
    case cover
    case titleBlock
    case actions
    case strip
    case genres
    case playsWellWith
    case playlists
    case links
    case file
}

/// One cell of the five-cell strip. A missing value keeps its cell and shows a dash,
/// so the strip never reflows.
struct TrackStripCell: Equatable {
    enum Kind: Equatable { case libraryID, side, length, bpm, key }

    let kind: Kind
    let label: String
    let value: String?
    /// The ID cell of a track on a wanted or passed album, which has no library ID: it shows the
    /// ownership tag instead of a dash.
    var ownership: Ownership?
    /// The key cell's Camelot code and name ("11B", "A major"), for the dot and the name.
    var camelot: String?
    var keyName: String?

    var text: String { value ?? "—" }

    /// What VoiceOver reads for the cell.
    var accessibilityText: String {
        if let tag = ownership?.tagLabel, value == nil { return "\(label) \(tag)" }
        return "\(label) \(value ?? "unknown")"
    }
}

/// What the track page shows, kept pure so it can be tested on its own.
enum TrackPage {
    /// The sections in page order. Genres drop out when the track has none, In Playlists when it is
    /// in none (once loaded), Links without links, and File without a local audio file. The rest
    /// always show, each with its own empty state.
    static func sections(for track: Track, inPlaylists: Bool = true) -> [TrackPageSection] {
        TrackPageSection.allCases.filter { section in
            switch section {
            case .genres: !track.genreTags.isEmpty
            case .playlists: inPlaylists
            case .links: hasLinks(track)
            case .file: hasLocalFile(track)
            default: true
            }
        }
    }

    static func hasLocalFile(_ track: Track) -> Bool {
        track.localAudioURL?.trimmedNonEmpty != nil
    }

    static func hasLinks(_ track: Track) -> Bool {
        [track.appleMusicURL, track.discogsURL, track.youtubeURL].contains { link in
            link?.trimmedNonEmpty.flatMap(URL.init(string:))?.scheme != nil
        }
    }

    /// "Album · Year" under the artist; the year is the web's rule (original, else pressing).
    static func albumYearLine(for track: Track) -> String? {
        guard let name = track.albumName?.trimmedNonEmpty else { return nil }
        guard let year = track.displayYear else { return name }
        return "\(name) · \(year)"
    }

    /// Library ID · side · length · BPM · key.
    static func strip(for track: Track) -> [TrackStripCell] {
        let ownership = track.rowOwnership
        return [
            TrackStripCell(
                kind: .libraryID, label: "ID", value: track.displayPhysicalIdentifier,
                ownership: ownership == .owned ? nil : ownership
            ),
            TrackStripCell(kind: .side, label: "Side", value: track.side),
            TrackStripCell(kind: .length, label: "Length", value: track.displayDuration),
            TrackStripCell(kind: .bpm, label: "BPM", value: track.bpm.map(bpm)),
            TrackStripCell(
                kind: .key, label: "Key", value: track.displayKey,
                camelot: Camelot.code(for: track.key), keyName: Camelot.name(for: track.key)
            ),
        ]
    }

    /// "123" for a whole tempo, "123.5" otherwise.
    nonisolated static func bpm(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0 ... 1)).grouping(.never))
    }
}

/// Loads "Plays well with" on its own, so a failure here never blanks the rest of the page.
@MainActor
final class PlaysWellWithModel: ObservableObject {
    @Published private(set) var state: HomeSection<[Track]> = .loading

    private let fetch: () async throws -> [Track]

    init(fetch: @escaping () async throws -> [Track]) {
        self.fetch = fetch
    }

    convenience init(client: APIClient, trackID: String, friendID: Int, limit: Int = 5) {
        self.init {
            try await client.fetchPlaysWellWith(trackID: trackID, friendID: friendID, limit: limit)
        }
    }

    func load() async {
        do {
            state = .loaded(try await fetch())
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }
}
