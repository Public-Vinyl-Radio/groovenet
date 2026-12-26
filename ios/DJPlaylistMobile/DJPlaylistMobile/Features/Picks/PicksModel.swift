import Combine
import Foundation
import GroovenetAPI

/// One of the day's three cards (#1644): everything the screen says about a pick, as plain
/// values so the rules are tested without a view.
struct PickCard: Equatable, Identifiable {
    let slot: Int
    let title: String
    let artist: String
    let releaseID: String
    let friendID: Int
    /// The physical identifier, nil when the album has none.
    let identifier: String?
    /// "Sides C–D", "Side B" or "Whole record".
    let sideChip: String
    let reason: String
    /// Only when the install shows engines (`ALBUM_OF_THE_DAY_SHOW_ENGINE`).
    let engineLabel: String?
    /// A fingerprinted spin reached the turntable; set by play tracking, never by a button.
    let isPlayed: Bool
    let coverURLString: String?

    var id: Int { slot }

    /// The ID to find the record on the shelf, or the quiet "No ID".
    var identifierText: String { identifier ?? "No ID" }

    init(_ pick: AlbumOfTheDayPick, showEngine: Bool) {
        slot = pick.slot
        title = pick.title
        artist = pick.artist
        releaseID = pick.releaseID
        friendID = pick.friendID
        identifier = pick.displayIdentifier
        sideChip = pick.sideChip
        reason = pick.reason
        engineLabel = showEngine ? pick.engineLabel : nil
        isPlayed = pick.isPlayed
        coverURLString = pick.coverURL
    }
}

/// One day's picks in slot order, headline first.
struct PicksDay: Equatable, Identifiable {
    let date: String
    let cards: [PickCard]

    var id: String { date }
    var playedCount: Int { cards.filter(\.isPlayed).count }

    /// "None played", or "1 of 3 played".
    var playedSummary: String {
        playedCount == 0 ? "None played" : "\(playedCount) of \(cards.count) played"
    }
}

/// Why the screen has no cards for the day asked about.
enum PicksNotice: Equatable {
    /// The profile's `album_of_the_day` category is off, so no picks are made.
    case categoryOff
    /// The profile has no library of its own and the owner has none either (#1695).
    case noLibrary
    /// Before the push time; the cards shown are the latest earlier day's.
    case arrives(pushTime: String)
    /// The day was picked but nothing was left to pick.
    case noCandidates
    /// An old link for a day that has no picks.
    case nothingForDate(String)

    var text: String {
        switch self {
        case .categoryOff: "Album of the day is off for this profile."
        case .noLibrary:
            "Album of the day needs a library: connect Discogs for this profile, or ask the owner to connect theirs."
        case let .arrives(time): "Today’s picks arrive at \(PicksScreen.clock(time))."
        case .noCandidates: "No records to pick from today. Everything is resting or has no tracks."
        case let .nothingForDate(date): "No picks for \(date)."
        }
    }
}

/// What the screen shows, decided from the API response alone.
struct PicksScreen: Equatable {
    /// The day shown as cards: the date asked about, or yesterday before the push time.
    let focus: PicksDay?
    let notice: PicksNotice?
    /// The last 7 days with picks, newest first, the shown day left out.
    let history: [PicksDay]
    let showsToday: Bool

    static let historyDays = 7

    /// "07:00" → "7:00".
    static func clock(_ time: String) -> String {
        time.hasPrefix("0") ? String(time.dropFirst()) : time
    }

    static func make(from response: AlbumOfTheDayResponse, requestedDate: String?) -> PicksScreen {
        let date = requestedDate ?? response.today
        let cards = { (day: AlbumOfTheDayDay) in
            PicksDay(date: day.date, cards: day.picks.map { PickCard($0, showEngine: response.showEngine) })
        }
        let withPicks = response.days.filter { !$0.picks.isEmpty }
        var focus: PicksDay?
        var notice: PicksNotice?
        if let exact = response.days.first(where: { $0.date == date }) {
            if exact.picks.isEmpty { notice = .noCandidates } else { focus = cards(exact) }
        } else if !response.enabled {
            notice = .categoryOff
        } else if !response.hasLibrary {
            notice = .noLibrary
        } else if date == response.today {
            notice = .arrives(pushTime: response.pushTime)
            focus = withPicks.first { $0.date < date }.map(cards)
        } else {
            notice = .nothingForDate(date)
        }
        let history = withPicks
            .filter { $0.date != focus?.date }
            .prefix(historyDays)
            .map(cards)
        return PicksScreen(focus: focus, notice: notice, history: Array(history), showsToday: focus?.date == response.today)
    }
}

/// Loads the picks and records which cards were opened.
@MainActor
final class PicksModel: ObservableObject {
    typealias Fetch = (_ date: String?, _ days: Int) async throws -> AlbumOfTheDayResponse
    typealias Open = (_ date: String, _ slot: Int) async throws -> Void

    @Published private(set) var state: HomeSection<PicksScreen> = .loading

    private let date: String?
    private let fetch: Fetch
    private let open: Open
    private var reported: Set<String> = []

    /// `date` nil is today. The week is the date asked about and the 7 days before it.
    init(date: String?, fetch: @escaping Fetch, open: @escaping Open) {
        self.date = date
        self.fetch = fetch
        self.open = open
    }

    convenience init(client: APIClient, date: String?) {
        self.init(
            date: date,
            fetch: { date, days in try await client.fetchAlbumOfTheDay(date: date, days: days) },
            open: { date, slot in try await client.openAlbumOfTheDayPick(date: date, slot: slot) }
        )
    }

    func load() async {
        do {
            let response = try await fetch(date, PicksScreen.historyDays + 1)
            state = .loaded(PicksScreen.make(from: response, requestedDate: date))
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    /// A card was opened: tell the server once per pick. A failure is dropped, since the
    /// open is only a signal and must never get in the way of the album page.
    func opened(date: String, slot: Int) async {
        guard reported.insert("\(date)#\(slot)").inserted else { return }
        do {
            try await open(date, slot)
        } catch {
            reported.remove("\(date)#\(slot)")
        }
    }
}
