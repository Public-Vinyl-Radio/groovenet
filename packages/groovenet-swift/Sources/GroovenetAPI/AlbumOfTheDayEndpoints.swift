import Foundation

private struct AlbumOfTheDayOpenBody: Encodable {
    let date: String
    let slot: Int
}

public extension APIClient {
    /// The profile's album-of-the-day days, newest first. `date` is the last local date
    /// (default today) and `days` how many back from it (the server defaults to 7).
    func fetchAlbumOfTheDay(date: String? = nil, days: Int? = nil) async throws -> AlbumOfTheDayResponse {
        var query: [String] = []
        if let date { query.append("date=\(date)") }
        if let days { query.append("days=\(days)") }
        let suffix = query.isEmpty ? "" : "?" + query.joined(separator: "&")
        return try await request(path: "/api/albums/of-the-day\(suffix)")
    }

    /// Records that a pick's card was opened. The first open sticks, so calling again is harmless.
    @discardableResult
    func openAlbumOfTheDayPick(date: String, slot: Int) async throws -> AlbumOfTheDayOpenResponse {
        try await request(
            path: "/api/albums/of-the-day/open",
            method: "POST",
            body: JSONEncoder().encode(AlbumOfTheDayOpenBody(date: date, slot: slot))
        )
    }
}
