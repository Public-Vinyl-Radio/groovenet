import Combine
import Foundation
import GroovenetAPI

@MainActor
final class AppState: ObservableObject {
    @Published var serverURLString: String {
        didSet {
            defaults.set(serverURLString, forKey: Self.serverURLKey)
            WidgetReload.spins()
        }
    }

    @Published var defaultFriendID: Int? {
        didSet {
            if let defaultFriendID {
                defaults.set(defaultFriendID, forKey: Self.defaultFriendIDKey)
            } else {
                defaults.removeObject(forKey: Self.defaultFriendIDKey)
            }
            WidgetReload.spins()
        }
    }

    /// The default library's username, kept so the avatar can show an initial.
    @Published var defaultFriendName: String? {
        didSet { defaults.set(defaultFriendName, forKey: Self.defaultFriendNameKey) }
    }

    @Published var autoplayEnabled: Bool {
        didSet {
            defaults.set(autoplayEnabled, forKey: Self.autoplayEnabledKey)
        }
    }

    /// Paired as this profile name (not a secret) and for this server origin. The token itself is in `tokenStore`.
    @Published private(set) var pairedProfileName: String?
    @Published private(set) var pairedServerURLString: String?
    @Published private(set) var isPaired: Bool
    /// The server answered 401 to the token: it was revoked or replaced.
    @Published var needsRepair = false

    static let pairedProfileNameKey = "mobile.pairedProfileName"
    static let pairedServerURLKey = PairedCredentials.pairedServerURLKey
    static let serverURLKey = SharedSettings.serverURLKey
    static let defaultFriendIDKey = SharedSettings.defaultFriendIDKey
    static let defaultFriendNameKey = SharedSettings.defaultFriendNameKey
    static let autoplayEnabledKey = SharedSettings.autoplayEnabledKey

    /// The App Group suite, so the widgets read the same server and library (#1507).
    private let defaults: UserDefaults

    private let tokenStore: TokenStore
    /// Deletes this iPhone's lock-screen (#1550) and banner (#1577) push tokens on the server,
    /// given the server and token that unpairing is about to forget.
    private let unregisterPushTokens: @Sendable (URL, String) async -> Void
    private var rejectionObserver: NSObjectProtocol?

    /// `installCredentials` makes every `APIClient` in the process send the token; tests that
    /// build several states pass false.
    init(
        defaults: UserDefaults? = nil,
        tokenStore: TokenStore = KeychainTokenStore(),
        installCredentials: Bool = true,
        unregisterPushTokens: @escaping @Sendable (URL, String) async -> Void = { server, token in
            await ServerPushTokenSink().unregister(pairing: (server, token))
            await ServerAlertTokenSink().unregister(pairing: (server, token))
        }
    ) {
        let defaults = defaults ?? SharedSettings.defaults
        self.defaults = defaults
        self.tokenStore = tokenStore
        self.unregisterPushTokens = unregisterPushTokens
        isPaired = tokenStore.read() != nil
        pairedProfileName = defaults.string(forKey: Self.pairedProfileNameKey)
        pairedServerURLString = defaults.string(forKey: Self.pairedServerURLKey)
        serverURLString = defaults.string(forKey: Self.serverURLKey) ?? ""
        defaultFriendID = SharedSettings.defaultFriendID(in: defaults)
        defaultFriendName = defaults.string(forKey: Self.defaultFriendNameKey)
        autoplayEnabled = defaults.bool(forKey: Self.autoplayEnabledKey)
        if installCredentials { installCredentialProvider() }
        rejectionObserver = NotificationCenter.default.addObserver(
            forName: .apiTokenRejected, object: nil, queue: .main
        ) { [weak self] note in
            let server = note.object as? URL
            MainActor.assumeIsolated { self?.tokenWasRejected(by: server) }
        }
    }

    deinit {
        if let rejectionObserver { NotificationCenter.default.removeObserver(rejectionObserver) }
    }

    /// The token goes only to the server it was paired with, never to another address the user types.
    func installCredentialProvider() {
        let store = tokenStore
        // UserDefaults is thread-safe; the provider runs off the main actor.
        nonisolated(unsafe) let defaults = defaults
        let pairedServerURLKey = Self.pairedServerURLKey
        APICredentials.provider = { url in
            guard let raw = defaults.string(forKey: pairedServerURLKey),
                  let paired = URL(string: raw), ServerOrigin.matches(url, paired) else { return nil }
            return store.read()
        }
    }

    /// Saves the token to the Keychain and points the app at `server`.
    func pair(server: URL, token: String, profileName: String?) throws {
        try tokenStore.save(token)
        defaults.set(server.absoluteString, forKey: Self.pairedServerURLKey)
        if let profileName {
            defaults.set(profileName, forKey: Self.pairedProfileNameKey)
        } else {
            defaults.removeObject(forKey: Self.pairedProfileNameKey)
        }
        pairedServerURLString = server.absoluteString
        pairedProfileName = profileName
        isPaired = true
        needsRepair = false
        if serverURLString != server.absoluteString { serverURLString = server.absoluteString }
    }

    /// Forgets the pairing. The server first hears to stop pushing to this iPhone, with the
    /// token being forgotten; the request runs on after this returns.
    @discardableResult
    func unpair() -> Task<Void, Never>? {
        var cleanup: Task<Void, Never>?
        if let raw = pairedServerURLString, let server = URL(string: raw), let token = tokenStore.read() {
            let unregister = unregisterPushTokens
            cleanup = Task { await unregister(server, token) }
        }
        tokenStore.delete()
        defaults.removeObject(forKey: Self.pairedServerURLKey)
        defaults.removeObject(forKey: Self.pairedProfileNameKey)
        pairedServerURLString = nil
        pairedProfileName = nil
        isPaired = false
        needsRepair = false
        return cleanup
    }

    private func tokenWasRejected(by server: URL?) {
        guard isPaired, let server, let raw = pairedServerURLString, let paired = URL(string: raw),
              ServerOrigin.matches(server, paired) else { return }
        needsRepair = true
    }

    /// True when the token would be sent to the configured server.
    var tokenAppliesToCurrentServer: Bool {
        guard isPaired, let raw = pairedServerURLString, let paired = URL(string: raw),
              let current = normalizedServerURL else { return false }
        return ServerOrigin.matches(current, paired)
    }

    var hasValidServerURL: Bool {
        normalizedServerURL != nil
    }

    var normalizedServerURL: URL? {
        Self.normalizeServerURL(serverURLString)
    }

    func updateServerURL(_ newValue: String) {
        serverURLString = newValue
    }

    static func normalizeServerURL(_ raw: String) -> URL? {
        SharedSettings.normalizeServerURL(raw)
    }
}
