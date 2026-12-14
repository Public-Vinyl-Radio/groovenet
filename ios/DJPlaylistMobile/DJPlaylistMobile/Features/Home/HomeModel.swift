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
