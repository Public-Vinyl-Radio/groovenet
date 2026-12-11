import Combine
import Foundation
import GroovenetAPI

/// One Home section: loading, loaded or failed on its own, so a failure never blanks the others.
enum HomeSection<Value> {
    case loading
    case loaded(Value)
    case failed(String)

    var value: Value? {
        if case let .loaded(value) = self { return value }
        return nil
    }
}

/// Wording for Home, kept pure so it can be tested on its own.
enum HomeFormat {
    /// "4,044 tracks · 312 albums · 18 playlists".
    static func counts(_ counts: HomeResponse.Counts) -> String {
        [
            plural(counts.tracks, "track"),
            plural(counts.albums, "album"),
            plural(counts.playlists, "playlist"),
        ].joined(separator: " · ")
    }

    private static func plural(_ count: Int, _ word: String) -> String {
        "\(count.formatted(.number.grouping(.automatic))) \(word)\(count == 1 ? "" : "s")"
    }

    /// "NOT PLAYED" / "1 PLAY" / "N PLAYS".
    static func plays(_ count: Int) -> String {
        if count <= 0 { return "Not played" }
        return count == 1 ? "1 play" : "\(count.formatted(.number.grouping(.automatic))) plays"
    }

    /// "1 track" / "N tracks".
    static func tracks(_ count: Int) -> String {
        count == 1 ? "1 track" : "\(count.formatted(.number.grouping(.automatic))) tracks"
    }

    /// "H:MM:SS", with "≈" when some tracks have no known duration, as the web does.
    static func duration(seconds: Double, knownShare: Double) -> String {
        let total = Int(seconds.rounded())
        let text = String(format: "%d:%02d:%02d", total / 3600, (total % 3600) / 60, total % 60)
        return knownShare < 1 ? "≈" + text : text
    }

    /// The recap's hours: one decimal, "≈" when some spins have no known duration.
    static func hours(_ hours: Double, knownShare: Double) -> String {
        let text = hours.formatted(.number.precision(.fractionLength(0 ... 1)))
        // An empty month has nothing to approximate: "≈0" reads as a bug.
        return knownShare < 1 && hours > 0 ? "≈" + text : text
    }

    /// "YYYY-MM" for `date` in `calendar`'s time zone.
    static func month(of date: Date, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", parts.year ?? 0, parts.month ?? 0)
    }

    /// "DECEMBER SO FAR".
    static func monthTitle(of date: Date, calendar: Calendar = .current) -> String {
        var style = Date.FormatStyle(timeZone: calendar.timeZone).month(.wide)
        style.locale = Locale(identifier: "en_US")
        return date.formatted(style).uppercased() + " SO FAR"
    }
}

@MainActor
final class HomeModel: ObservableObject {
    @Published private(set) var summary: HomeSection<HomeResponse> = .loading
    @Published private(set) var month: HomeSection<SpinRecapStats> = .loading

    private let client: APIClient
    private let friendID: Int
    private let now: () -> Date

    init(client: APIClient, friendID: Int, now: @escaping () -> Date = Date.init) {
        self.client = client
        self.friendID = friendID
        self.now = now
    }

    var monthTitle: String { HomeFormat.monthTitle(of: now()) }

    /// Reloads both sections at once; each settles on its own.
    func load() async {
        let client = client
        let friendID = friendID
        let month = HomeFormat.month(of: now())
        async let summary: Void = loadSummary(client: client, friendID: friendID)
        async let recap: Void = loadMonth(client: client, friendID: friendID, month: month)
        _ = await (summary, recap)
    }

    private func loadSummary(client: APIClient, friendID: Int) async {
        do {
            summary = .loaded(try await client.fetchHome(friendID: friendID))
        } catch is CancellationError {
            return
        } catch {
            summary = .failed(error.localizedDescription)
        }
    }

    private func loadMonth(client: APIClient, friendID: Int, month: String) async {
        do {
            self.month = .loaded(try await client.fetchSpinRecapStats(friendID: friendID, month: month))
        } catch is CancellationError {
            return
        } catch {
            self.month = .failed(error.localizedDescription)
        }
    }
}
