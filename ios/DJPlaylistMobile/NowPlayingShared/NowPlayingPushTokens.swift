import Foundation

/// Where the lock-screen push tokens go (#1542). The app reports its push-to-start token;
/// the extension reports each session's update token. `ServerPushTokenSink` registers them
/// with the server, which pushes the card's updates (#1550). Never log a token.
nonisolated protocol NowPlayingPushTokenSink: Sendable {
    func pushToStartTokenChanged(_ token: Data) async
    func sessionTokenChanged(_ token: Data, sessionID: String, playerID: String) async
    /// This iPhone no longer follows a house player (Play here): no more pushes.
    func unregisterAll() async
}

/// Tokens go nowhere: tests and previews.
nonisolated struct NoopPushTokenSink: NowPlayingPushTokenSink {
    func pushToStartTokenChanged(_: Data) async {}
    func sessionTokenChanged(_: Data, sessionID _: String, playerID _: String) async {}
    func unregisterAll() async {}
}

nonisolated extension Data {
    /// The hex form APNs and the server use.
    var pushTokenHex: String { map { String(format: "%02x", $0) }.joined() }
}
