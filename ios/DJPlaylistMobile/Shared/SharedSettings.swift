import Foundation

/// The settings the app and its widgets both read (#1507).
///
/// They live in an App Group suite rather than `UserDefaults.standard`, which a
/// widget extension cannot see. The household token (#1538) is not here: it is in
/// the app's own Keychain item, which the widgets can't read. If a widget ever
/// needs one, it belongs in a shared keychain access group, never in this suite.
enum SharedSettings {
    static let appGroupID = "group.groovenet.DJPlaylist-Mobile"

    static let serverURLKey = "mobile.serverURL"
    static let defaultFriendIDKey = "mobile.defaultFriendID"
    static let defaultFriendNameKey = "mobile.defaultFriendName"
    static let autoplayEnabledKey = "mobile.autoplayEnabled"
    static let fontChoiceKey = "gnFontChoice"
    static let migratedKey = "mobile.sharedSettingsMigrated"

    /// The keys that used to be in `UserDefaults.standard`.
    static let legacyKeys = [serverURLKey, defaultFriendIDKey, defaultFriendNameKey, autoplayEnabledKey, fontChoiceKey]

    /// The App Group suite; plain defaults when the group is unavailable (an unsigned build).
    static let defaults: UserDefaults = UserDefaults(suiteName: appGroupID) ?? .standard

    /// Copies the old keys into the shared suite once, then removes them. A value
    /// already in the suite wins, so a second device state never overwrites it.
    static func migrateLegacyDefaults(from legacy: UserDefaults = .standard, to shared: UserDefaults = defaults) {
        guard legacy !== shared, !shared.bool(forKey: migratedKey) else { return }
        for key in legacyKeys {
            guard let value = legacy.object(forKey: key) else { continue }
            if shared.object(forKey: key) == nil { shared.set(value, forKey: key) }
            legacy.removeObject(forKey: key)
        }
        shared.set(true, forKey: migratedKey)
    }

    /// An `http(s)` server address, with `http://` assumed when no scheme is typed.
    static func normalizeServerURL(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let candidate = trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") ? trimmed : "http://\(trimmed)"
        guard let url = URL(string: candidate) else { return nil }
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
        guard url.host != nil else { return nil }
        return url
    }

    static func serverURL(in defaults: UserDefaults = defaults) -> URL? {
        normalizeServerURL(defaults.string(forKey: serverURLKey) ?? "")
    }

    static func defaultFriendID(in defaults: UserDefaults = defaults) -> Int? {
        let stored = defaults.integer(forKey: defaultFriendIDKey)
        return stored != 0 ? stored : nil
    }
}
