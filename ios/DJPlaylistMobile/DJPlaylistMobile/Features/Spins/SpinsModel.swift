import Combine
import Foundation
import GroovenetAPI

enum SpinSourceFilter: String, CaseIterable, Identifiable {
    case all, vinyl, digital

    var id: String { rawValue }
    var title: String { rawValue.capitalized }
    /// The `medium` query value; nil for All.
    var medium: String? { self == .all ? nil : rawValue }
}

/// The Spins screen's state: the month's recap and its listening log (#1505).
@MainActor
final class SpinsModel: ObservableObject {
    enum LogState: Equatable {
        case loading, loaded
        case failed(String)
    }

    private static let pageSize = 50

    @Published private(set) var month: String
    @Published var source: SpinSourceFilter = .all
    @Published private(set) var recap: HomeSection<SpinRecap> = .loading
    @Published private(set) var entries: [SpinEntry] = []
    @Published private(set) var logState: LogState = .loading
    @Published private(set) var isLoadingMore = false
    @Published private(set) var moreError: String?
    @Published private(set) var deleteError: String?
    private var nextCursor: String?

    let timeZone: TimeZone
    private let service: PlaylistService
    private let friendID: Int
    private let now: () -> Date
    private var loadGeneration = 0

    init(
        service: PlaylistService, friendID: Int, month: String? = nil,
        timeZone: TimeZone = .current, now: @escaping () -> Date = Date.init
    ) {
        self.service = service
        self.friendID = friendID
        self.timeZone = timeZone
        self.now = now
        self.month = SpinLog.resolveMonth(month, latest: SpinLog.currentMonth(timeZone: timeZone, now: now()))
    }

    var latestMonth: String { SpinLog.currentMonth(timeZone: timeZone, now: now()) }
    var isCurrentMonth: Bool { month == latestMonth }
    var canGoForward: Bool { month < latestMonth }
    var hasMore: Bool { nextCursor != nil }
    var days: [ListeningLogDay] { SpinLog.groupListeningLog(entries, timeZone: timeZone, now: now()) }
    var isEmpty: Bool { logState == .loaded && entries.isEmpty }

    /// "October so far" for the current month, else "October recap".
    var recapTitle: String { "\(SpinLog.monthName(month)) \(isCurrentMonth ? "so far" : "recap")" }

    func shift(by delta: Int) async {
        guard let next = SpinLog.shiftMonth(month, by: delta), next <= latestMonth else { return }
        await select(month: next)
    }

    func select(month next: String) async {
        let resolved = SpinLog.resolveMonth(next, latest: latestMonth)
        guard resolved != month else { return }
        month = resolved
        await load()
    }

    func select(source next: SpinSourceFilter) async {
        guard next != source else { return }
        source = next
        await loadLog()
    }

    /// Reloads the recap and the log together; each settles on its own.
    func load() async {
        async let recap: Void = loadRecap()
        async let log: Void = loadLog()
        _ = await (recap, log)
    }

    func loadRecap() async {
        let month = month
        do {
            let value = try await service.fetchSpinRecap(friendID: friendID, month: month)
            guard month == self.month else { return }
            recap = .loaded(value)
        } catch is CancellationError {
            return
        } catch {
            guard month == self.month else { return }
            recap = .failed(error.localizedDescription)
        }
    }

    func loadLog() async {
        loadGeneration += 1
        let generation = loadGeneration
        logState = .loading
        moreError = nil
        isLoadingMore = false
        guard let bounds = SpinLog.monthBounds(month, timeZone: timeZone) else {
            logState = .failed("Invalid month")
            return
        }
        do {
            let page = try await service.fetchSpinPage(
                friendID: friendID, from: bounds.from, to: bounds.to,
                medium: source.medium, limit: Self.pageSize
            )
            guard generation == loadGeneration else { return }
            entries = page.items
            nextCursor = page.nextCursor
            logState = .loaded
        } catch is CancellationError {
            return
        } catch {
            guard generation == loadGeneration else { return }
            entries = []
            nextCursor = nil
            logState = .failed(error.localizedDescription)
        }
    }

    /// The next page, when the log's footer scrolls into view.
    func loadMore() async {
        guard let cursor = nextCursor, !isLoadingMore, logState == .loaded,
              let bounds = SpinLog.monthBounds(month, timeZone: timeZone) else { return }
        let generation = loadGeneration
        isLoadingMore = true
        moreError = nil
        defer { if generation == loadGeneration { isLoadingMore = false } }
        do {
            let page = try await service.fetchSpinPage(
                friendID: friendID, from: bounds.from, to: bounds.to,
                medium: source.medium, cursor: cursor, limit: Self.pageSize
            )
            guard generation == loadGeneration else { return }
            let known = Set(entries.map(\.session.id))
            entries += page.items.filter { !known.contains($0.session.id) }
            nextCursor = page.nextCursor
        } catch is CancellationError {
            return
        } catch {
            guard generation == loadGeneration else { return }
            moreError = error.localizedDescription
        }
    }

    /// Deletes a spin session, then refreshes the recap and the log.
    func delete(_ entry: SpinEntry) async -> Bool {
        deleteError = nil
        do {
            try await service.deleteSpin(id: entry.session.id, friendID: friendID)
        } catch {
            deleteError = error.localizedDescription
            return false
        }
        WidgetReload.spins()
        await load()
        return true
    }

    func clearDeleteError() { deleteError = nil }
}
