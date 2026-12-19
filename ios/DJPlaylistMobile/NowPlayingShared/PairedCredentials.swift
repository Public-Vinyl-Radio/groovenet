import Foundation

/// What the extension needs to command a player (#1542): the server this iPhone was paired
/// with (App Group defaults) and the household token (shared Keychain group). The token goes
/// only to that server, as `APICredentials` does in the app.
nonisolated struct PairedCredentials: @unchecked Sendable {
    /// Same suite as `SharedSettings.appGroupID`, which the extension doesn't compile.
    static let appGroupID = "group.groovenet.DJPlaylist-Mobile"
    static let pairedServerURLKey = "mobile.pairedServerURL"

    let defaults: UserDefaults
    let store: TokenStore

    init(
        defaults: UserDefaults = UserDefaults(suiteName: PairedCredentials.appGroupID) ?? .standard,
        store: TokenStore = KeychainTokenStore()
    ) {
        self.defaults = defaults
        self.store = store
    }

    /// The server this iPhone was paired with, if any.
    var pairedServer: URL? {
        defaults.string(forKey: Self.pairedServerURLKey).flatMap(URL.init(string:))
    }

    func token(for server: URL) -> String? {
        guard let raw = defaults.string(forKey: Self.pairedServerURLKey),
              let paired = URL(string: raw), ServerOrigin.matches(server, paired) else { return nil }
        return store.read()
    }
}
