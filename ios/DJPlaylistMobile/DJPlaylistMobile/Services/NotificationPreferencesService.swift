import Foundation
import os

/// One banner category as the server lists it (#1579): the server's registry owns the
/// label, description and default, so a new category appears here with no app change.
nonisolated struct NotificationPreference: Decodable, Equatable, Identifiable, Sendable {
    let category: String
    let label: String
    let description: String
    var enabled: Bool

    var id: String { category }
}

/// The server's answer: the categories, and whether it can send banners at all (#1656).
/// `pushAvailable` is nil from a server that predates the field, which the app treats as
/// "maybe", the same as before; false means the server has no APNs key for this build.
nonisolated struct NotificationPreferencesList: Decodable, Equatable, Sendable {
    let preferences: [NotificationPreference]
    let pushAvailable: Bool?

    private enum CodingKeys: String, CodingKey { case preferences, push }
    private struct Push: Decodable { let available: Bool }

    init(preferences: [NotificationPreference], pushAvailable: Bool?) {
        self.preferences = preferences
        self.pushAvailable = pushAvailable
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        preferences = try container.decode([NotificationPreference].self, forKey: .preferences)
        pushAvailable = try container.decodeIfPresent(Push.self, forKey: .push)?.available
    }
}

/// Reads and writes the paired profile's banner categories (#1579), with the household token,
/// at the server this iPhone was paired with. The server holds the state, so the web Settings
/// and this screen always agree.
nonisolated struct NotificationPreferencesService: Sendable {
    typealias Send = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    static let path = "api/notifications/preferences"

    enum Failure: Error, Equatable { case notPaired, http(Int) }

    let credentials: PairedCredentials
    let send: Send

    init(credentials: PairedCredentials = PairedCredentials(), send: @escaping Send = { try await URLSession.shared.data(for: $0) }) {
        self.credentials = credentials
        self.send = send
    }

    func fetch() async throws -> NotificationPreferencesList {
        try await request("GET", body: nil)
    }

    /// Changes one category; returns the full list as the server now has it.
    func update(category: String, enabled: Bool) async throws -> NotificationPreferencesList {
        let body = ["preferences": [["category": category, "enabled": enabled] as [String: Any]]]
        return try await request("PUT", body: body)
    }

    private func request(_ method: String, body: [String: Any]?) async throws -> NotificationPreferencesList {
        guard let server = credentials.pairedServer, let token = credentials.token(for: server) else {
            throw Failure.notPaired
        }
        var request = URLRequest(url: server.appending(path: Self.path))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 15
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
        }
        let (data, response) = try await send(request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? -1
        guard (200 ..< 300).contains(status) else { throw Failure.http(status) }
        return try JSONDecoder().decode(NotificationPreferencesList.self, from: data)
    }
}
