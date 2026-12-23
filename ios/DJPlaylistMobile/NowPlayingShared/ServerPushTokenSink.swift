import Foundation
import os

/// Registers lock-screen push tokens with the paired server (#1550), which pushes the card's
/// updates while the phone is locked. The app reports its push-to-start token; the extension
/// reports each session's update token. Both use the household token, sent only to the
/// server this iPhone was paired with. Never log a token, ours or Apple's.
nonisolated struct ServerPushTokenSink: NowPlayingPushTokenSink {
    typealias Send = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    static let path = "api/push/now-playing-tokens"

    let credentials: PairedCredentials
    let send: Send
    /// The APNs host this build's tokens belong to (#1610); left out of the request when unknown.
    let environment: PushEnvironment?

    init(
        credentials: PairedCredentials = PairedCredentials(),
        environment: PushEnvironment? = PushEnvironment.current,
        send: @escaping Send = { try await URLSession.shared.data(for: $0) }
    ) {
        self.credentials = credentials
        self.environment = environment
        self.send = send
    }

    func pushToStartTokenChanged(_ token: Data) async {
        await register(["kind": "start", "token": token.pushTokenHex])
    }

    func sessionTokenChanged(_ token: Data, sessionID: String, playerID: String) async {
        await register(["kind": "session", "token": token.pushTokenHex, "player_id": playerID, "session_id": sessionID])
    }

    /// Deletes this iPhone's tokens: all of them, or one player's sessions. `pairing` names
    /// the server and household token when they are about to go (unpairing).
    func unregister(playerID: String? = nil, pairing: (server: URL, token: String)? = nil) async {
        guard let (server, token) = pairing ?? current() else { return }
        var body: [String: String] = [:]
        if let playerID {
            body["kind"] = "session"
            body["player_id"] = playerID
        }
        await request("DELETE", body: body, server: server, token: token)
    }

    func unregisterAll() async { await unregister() }

    /// The paired server and its token, when this iPhone is paired.
    private func current() -> (URL, String)? {
        guard let server = credentials.pairedServer, let token = credentials.token(for: server) else { return nil }
        return (server, token)
    }

    private func register(_ body: [String: String]) async {
        guard let (server, token) = current() else { return }
        var body = body
        body["server_url"] = server.absoluteString
        if let environment { body["environment"] = environment.rawValue }
        await request("POST", body: body, server: server, token: token)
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
                lockScreenPushLog.error("push token \(method, privacy: .public) answered HTTP \(status)")
            }
        } catch {
            // The error can quote the URL, never the token: neither is in it.
            lockScreenPushLog.error("push token \(method, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
        }
    }
}

let lockScreenPushLog = Logger(subsystem: "groovenet.DJPlaylist-Mobile", category: "lock-screen-push")
