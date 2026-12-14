import Combine
import Foundation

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

    static let serverURLKey = SharedSettings.serverURLKey
    static let defaultFriendIDKey = SharedSettings.defaultFriendIDKey
    static let defaultFriendNameKey = SharedSettings.defaultFriendNameKey
    static let autoplayEnabledKey = SharedSettings.autoplayEnabledKey

    /// The App Group suite, so the widgets read the same server and library (#1507).
    private let defaults: UserDefaults

    init(defaults: UserDefaults? = nil) {
        let defaults = defaults ?? SharedSettings.defaults
        self.defaults = defaults
        serverURLString = defaults.string(forKey: Self.serverURLKey) ?? ""
        defaultFriendID = SharedSettings.defaultFriendID(in: defaults)
        defaultFriendName = defaults.string(forKey: Self.defaultFriendNameKey)
        autoplayEnabled = defaults.bool(forKey: Self.autoplayEnabledKey)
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
