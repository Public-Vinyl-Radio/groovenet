import Foundation

/// Where the lock-screen push tokens go (#1542). The app reports its push-to-start token;
/// the extension reports each session's update token. Nothing sends pushes yet: #1550 adds
/// the server side and a sink that registers these with it. Never log a token.
nonisolated protocol NowPlayingPushTokenSink: Sendable {
    func pushToStartTokenChanged(_ token: Data) async
    func sessionTokenChanged(_ token: Data, sessionID: String, playerID: String) async
}

/// Until #1550: tokens go nowhere.
nonisolated struct NoopPushTokenSink: NowPlayingPushTokenSink {
    func pushToStartTokenChanged(_: Data) async {}
    func sessionTokenChanged(_: Data, sessionID _: String, playerID _: String) async {}
}

nonisolated extension Data {
    /// The hex form APNs and the server use.
    var pushTokenHex: String { map { String(format: "%02x", $0) }.joined() }
}
