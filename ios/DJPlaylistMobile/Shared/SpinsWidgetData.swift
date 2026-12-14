import Foundation
import GroovenetAPI
import WidgetKit

/// The Spins widget's identity and tap target (#1507).
enum SpinsWidgetKind {
    static let id = "SpinsWidget"
    static let url = URL(string: "groovenet://spins")!
    /// How often the timeline asks for new data.
    static let refreshInterval: TimeInterval = 30 * 60
}

/// Asks WidgetKit to refresh. The app calls it after a spin is logged or deleted,
/// when the server or library changes, and when it comes to the foreground.
enum WidgetReload {
    nonisolated(unsafe) static var handler: (String) -> Void = { WidgetCenter.shared.reloadTimelines(ofKind: $0) }

    static func spins() { handler(SpinsWidgetKind.id) }
}

/// What the widget last read successfully; also what it shows when the next read fails.
struct SpinsWidgetSnapshot: Codable, Equatable {
    struct Spin: Codable, Equatable, Identifiable {
        let id: Int
        let title: String
        let artist: String?
        let playedAt: Date
        /// A small JPEG; a widget cannot load images itself.
        var cover: Data?
    }

    let friendID: Int
    /// "YYYY-MM" the counts belong to.
    let month: String
    let spins: Int
    /// As the Spins screen words it, "≈" included.
    let hours: String
    let latest: [Spin]
    let fetchedAt: Date

    static let sample = SpinsWidgetSnapshot(
        friendID: 1, month: "2026-12", spins: 24, hours: "≈18.5",
        latest: [
            .init(id: 3, title: "Voyage", artist: "Cerrone", playedAt: Date(timeIntervalSince1970: 1_797_000_000), cover: nil),
            .init(id: 2, title: "Hounds of Love", artist: "Kate Bush", playedAt: Date(timeIntervalSince1970: 1_796_990_000), cover: nil),
            .init(id: 1, title: "Mama's Gun", artist: "Erykah Badu", playedAt: Date(timeIntervalSince1970: 1_796_900_000), cover: nil),
        ],
        fetchedAt: Date(timeIntervalSince1970: 1_797_000_100)
    )
}

/// What the widget shows. Every case has something to draw, so it is never blank.
enum SpinsWidgetState: Equatable {
    /// No server or library chosen in the app yet.
    case notConfigured
    /// This month has spins.
    case data(SpinsWidgetSnapshot)
    /// Fresh data, no spins this month yet.
    case empty(month: String)
    /// The read failed, but this month's last good data is kept, with its time.
    case stale(SpinsWidgetSnapshot)
    /// The read failed and nothing from this month is cached.
    case offline(lastGood: Date?)
}

struct SpinsWidgetEntry {
    let date: Date
    let state: SpinsWidgetState
}

/// Reads the widget's data and keeps the last good result.
struct SpinsWidgetLoader {
    static let cacheKey = "widget.spins.snapshot"
    static let latestLimit = 3

    var defaults: UserDefaults = SharedSettings.defaults
    var session: URLSession = .shared
    var timeZone: TimeZone = .current
    var now: () -> Date = Date.init
    /// Downloads one cover; nil when it is unavailable.
    var fetchCover: (URL) async -> Data? = { _ in nil }

    func load() async -> SpinsWidgetState {
        guard let serverURL = SharedSettings.serverURL(in: defaults),
              let friendID = SharedSettings.defaultFriendID(in: defaults) else { return .notConfigured }
        let month = SpinLog.currentMonth(timeZone: timeZone, now: now())
        let client = APIClient(serverURL: serverURL, session: session)
        do {
            async let recap = client.fetchSpinRecap(friendID: friendID, month: month)
            async let page = Self.fetchLatest(client: client, friendID: friendID)
            let (stats, entries) = try await (recap.stats, page)
            let snapshot = SpinsWidgetSnapshot(
                friendID: friendID, month: month,
                spins: Int(stats.spins.value),
                hours: HomeFormat.hours(stats.hours.value, knownShare: stats.hoursKnownShare),
                latest: await spins(from: entries, serverURL: serverURL),
                fetchedAt: now()
            )
            store(snapshot)
            return snapshot.spins > 0 ? .data(snapshot) : .empty(month: month)
        } catch {
            let cached = cachedSnapshot()
            guard let cached else { return .offline(lastGood: nil) }
            // Last month's numbers under this month's name would mislead.
            let current = cached.friendID == friendID && cached.month == month
            return current ? .stale(cached) : .offline(lastGood: cached.fetchedAt)
        }
    }

    /// When the timeline asks for new data.
    func timelineDate() -> Date { now().addingTimeInterval(SpinsWidgetKind.refreshInterval) }

    private static func fetchLatest(client: APIClient, friendID: Int) async throws -> [SpinEntry] {
        let data = try await client.rawRequest(path: "/api/spins?friend_id=\(friendID)&limit=\(latestLimit)")
        return try JSONDecoder().decode(SpinPage.self, from: data).items
    }

    private func spins(from entries: [SpinEntry], serverURL: URL) async -> [SpinsWidgetSnapshot.Spin] {
        var result: [SpinsWidgetSnapshot.Spin] = []
        for entry in entries.prefix(Self.latestLimit) {
            let play = SpinLog.plays(of: entry).first
            let cover: Data?
            if let url = play?.thumbnail.flatMap({ ArtworkURL.normalized(from: $0, relativeTo: serverURL) }) {
                cover = await fetchCover(url)
            } else {
                cover = nil
            }
            result.append(.init(
                id: entry.session.id,
                title: play?.record ?? play?.title ?? "Unknown record",
                artist: play?.artist,
                playedAt: SpinLog.parse(entry.session.playedAt) ?? now(),
                cover: cover
            ))
        }
        return result
    }

    private func store(_ snapshot: SpinsWidgetSnapshot) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        defaults.set(data, forKey: Self.cacheKey)
    }

    func cachedSnapshot() -> SpinsWidgetSnapshot? {
        guard let data = defaults.data(forKey: Self.cacheKey) else { return nil }
        return try? JSONDecoder().decode(SpinsWidgetSnapshot.self, from: data)
    }
}
