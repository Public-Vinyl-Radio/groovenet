import Foundation
import os

/// Registers this iPhone's banner notification token with the paired server (#1577), which
/// keeps it for the household token's profile. Sent only to the server this iPhone was paired
/// with, using the household token. Separate from the lock-screen tokens (#1550). Never log a
/// token, ours or Apple's.
nonisolated struct ServerAlertTokenSink: Sendable {
    typealias Send = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    static let path = "api/push/alert-tokens"

    let credentials: PairedCredentials
    let send: Send

    init(credentials: PairedCredentials = PairedCredentials(), send: @escaping Send = { try await URLSession.shared.data(for: $0) }) {
        self.credentials = credentials
        self.send = send
    }

    /// Reports the device token. The server's upsert is idempotent, so this runs on every
    /// registration, which also covers a token that changed.
    func register(_ deviceToken: Data) async {
        guard let server = credentials.pairedServer, let token = credentials.token(for: server) else { return }
        await request("POST", body: ["token": deviceToken.pushTokenHex], server: server, token: token)
    }

    /// Deletes this iPhone's banner tokens. `pairing` names the server and household token when
    /// they are about to go (unpairing).
    func unregister(pairing: (server: URL, token: String)? = nil) async {
        let current = credentials.pairedServer.flatMap { server in credentials.token(for: server).map { (server, $0) } }
        guard let (server, token) = pairing ?? current else { return }
        await request("DELETE", body: [:], server: server, token: token)
    }

    private func request(_ method: String, body: [String: String], server: URL, token: String) async {
        var request = URLRequest(url: server.appending(path: Self.path))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
        request.timeoutInterval = 15
        do {
            let (_, response) = try await send(request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? -1
            if !(200 ..< 300).contains(status) {
                bannerLog.error("alert token \(method, privacy: .public) answered HTTP \(status)")
            }
        } catch {
            bannerLog.error("alert token \(method, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
        }
    }
}

let bannerLog = Logger(subsystem: "groovenet.DJPlaylist-Mobile", category: "banner-notifications")
