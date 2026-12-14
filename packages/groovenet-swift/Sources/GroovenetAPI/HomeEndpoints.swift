import Foundation

public extension APIClient {
    /// The Home summary: counts, new arrivals and recent playlists.
    func fetchHome(friendID: Int) async throws -> HomeResponse {
        try await request(path: "/api/home?friend_id=\(friendID)")
    }

    /// This month's listening stats; `month` is "YYYY-MM".
    func fetchSpinRecapStats(friendID: Int, month: String) async throws -> SpinRecapStats {
        let response: SpinRecapResponse = try await request(
            path: "/api/spins/recap?friend_id=\(friendID)&month=\(month)"
        )
        return response.stats
    }

    /// A month's full recap for the Spins screen: stats, vinyl/digital split and genre mix.
    func fetchSpinRecap(friendID: Int, month: String) async throws -> SpinRecap {
        try await request(path: "/api/spins/recap?friend_id=\(friendID)&month=\(month)")
    }
}
