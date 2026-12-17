import ExtensionFoundation
import Foundation
import GroovenetAPI
import NowPlaying

/// The lock-screen and Control Center extension for house players (#1542). The system
/// launches it when the app starts a session, a control is used or (from #1550) a push
/// arrives; it keeps no connection of its own, since the system suspends it between calls.
@main
struct PlayerSessionExtension: RemoteMediaSessionExtension {
    private static let build = ExtensionBuildCheck()

    var configuration: RemoteMediaSessionExtensionConfiguration<Self> {
        RemoteMediaSessionExtensionConfiguration(extension: self)
    }

    init() {
        // The household token goes only to the server it was paired with.
        let credentials = PairedCredentials()
        APICredentials.provider = { url in credentials.token(for: url) }
    }

    func session(_ attributes: PlayerSessionAttributes) async throws -> PlayerRemoteSession {
        // After an Xcode reinstall the old process would keep answering; quit so the system
        // starts the new build.
        if Self.build.isReplaced { exit(0) }
        let session = PlayerRemoteSession(
            attributes: attributes,
            commander: .live(),
            artwork: .live(),
            tokens: NoopPushTokenSink()
        )
        session.observePushTokens()
        return session
    }
}
