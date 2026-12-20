import Combine
import Foundation
import GroovenetAPI

/// The blocks of the track page, top to bottom (#1444).
enum TrackPageSection: Equatable, CaseIterable {
    case cover
    case titleBlock
    case strip
    case actions
    case genres
    case playsWellWith
    case playlistsAndLinks
    case technical
}

/// One cell of the five-cell strip. A missing value keeps its cell and shows a dash,
/// so the strip never reflows.
struct TrackStripCell: Equatable {
    enum Kind: Equatable { case libraryID, side, length, bpm, key }

    let kind: Kind
    let label: String
    let value: String?

    var text: String { value ?? "—" }
}

/// One line of the Technical disclosure.
struct TrackTechnicalRow: Equatable {
    let label: String
    let value: String
}

/// What the track page shows, kept pure so it can be tested on its own.
enum TrackPage {
    /// The sections in page order. Genres drop out when the track has none; the rest
    /// always show, each with its own empty state.
    static func sections(for track: Track) -> [TrackPageSection] {
        TrackPageSection.allCases.filter { $0 != .genres || !track.genreTags.isEmpty }
    }

    /// Library ID · side · length · BPM · key.
    static func strip(for track: Track) -> [TrackStripCell] {
        [
            TrackStripCell(kind: .libraryID, label: "ID", value: track.displayPhysicalIdentifier),
            TrackStripCell(kind: .side, label: "Side", value: track.side),
            TrackStripCell(kind: .length, label: "Length", value: track.displayDuration),
            TrackStripCell(kind: .bpm, label: "BPM", value: track.bpm.map(bpm)),
            TrackStripCell(kind: .key, label: "Key", value: track.displayKey),
        ]
    }

    /// "123" for a whole tempo, "123.5" otherwise.
    nonisolated static func bpm(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0 ... 1)).grouping(.never))
    }

    /// The IDs and the audio file that used to fill the page; empty ones are left out.
    static func technicalRows(for track: Track) -> [TrackTechnicalRow] {
        let rows: [(String, String?)] = [
            ("Track ID", track.trackID),
            ("Release ID", track.releaseID),
            ("Friend ID", track.friendID.map(String.init)),
            ("Audio file", track.localAudioURL),
        ]
        return rows.compactMap { label, value in
            guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
            return TrackTechnicalRow(label: label, value: value)
        }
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
