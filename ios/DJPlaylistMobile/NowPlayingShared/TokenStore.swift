import Foundation
import Security

/// Where the household token lives (#1538). A protocol so tests use memory; the app uses the
/// Keychain. The token never goes in `UserDefaults` or the App Group, and is never logged.
nonisolated protocol TokenStore: AnyObject, Sendable {
    func read() -> String?
    func save(_ token: String) throws
    func delete()
}

nonisolated struct TokenStoreError: LocalizedError {
    let status: OSStatus
    var errorDescription: String? { "The token could not be saved to the Keychain (\(status))." }
}

/// A generic-password item readable after the first unlock, this device only. It lives in a
/// Keychain access group the app shares with its lock-screen extension (#1542), which sends
/// the player commands itself. The widgets have no access to it.
nonisolated final class KeychainTokenStore: TokenStore, @unchecked Sendable {
    /// The group's name after the team prefix, as in both targets' `keychain-access-groups`.
    static let sharedGroupSuffix = "groovenet.DJPlaylist-Mobile.shared"
    static let defaultService = "com.saeg.djplaylistmobile.pairing"

    /// `$(AppIdentifierPrefix)`, which each target's Info.plist carries; nil in a build without a team.
    static func appIdentifierPrefix(_ bundle: Bundle = .main) -> String? {
        guard let prefix = bundle.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String,
              !prefix.isEmpty, !prefix.hasPrefix("$(") else { return nil }
        return prefix
    }

    static var sharedAccessGroup: String? { appIdentifierPrefix().map { $0 + sharedGroupSuffix } }

    let service: String
    private let account = "household-token"
    let accessGroup: String?

    init(service: String = KeychainTokenStore.defaultService, accessGroup: String? = KeychainTokenStore.sharedAccessGroup) {
        self.service = service
        self.accessGroup = accessGroup
    }

    private func identity(group: String?) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group { query[kSecAttrAccessGroup as String] = group }
        return query
    }

    func read() -> String? {
        if let token = Self.read(identity(group: accessGroup)) { return token }
        // A build signed without the shared group (no team) saved the item in its default group.
        return accessGroup == nil ? nil : Self.read(identity(group: nil))
    }

    func save(_ token: String) throws {
        delete()
        var item = identity(group: accessGroup)
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        var status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecMissingEntitlement, accessGroup != nil {
            // Not entitled to the group: keep pairing working for the app alone.
            item.removeValue(forKey: kSecAttrAccessGroup as String)
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw TokenStoreError(status: status) }
    }

    func delete() {
        SecItemDelete(identity(group: accessGroup) as CFDictionary)
        // The item an older build saved in the app's own group, or one saved without the group.
        SecItemDelete(identity(group: nil) as CFDictionary)
    }

    /// Moves an item an older build saved in another group (the app's own, before #1542) into
    /// the shared group, once. Returns whether it moved one.
    @discardableResult
    func migrateIntoSharedGroup() -> Bool {
        guard let accessGroup, Self.read(identity(group: accessGroup)) == nil else { return false }
        var query = identity(group: nil)
        query[kSecReturnAttributes as String] = true
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let found = result as? [String: Any],
              let data = found[kSecValueData as String] as? Data,
              let token = String(data: data, encoding: .utf8),
              let oldGroup = found[kSecAttrAccessGroup as String] as? String,
              oldGroup != accessGroup else { return false }
        var item = identity(group: accessGroup)
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { return false }
        SecItemDelete(identity(group: oldGroup) as CFDictionary)
        return true
    }

    private static func read(_ identity: [String: Any]) -> String? {
        var query = identity
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}

nonisolated final class InMemoryTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var token: String?

    init(token: String? = nil) { self.token = token }

    func read() -> String? { lock.lock(); defer { lock.unlock() }; return token }
    func save(_ token: String) throws { lock.lock(); self.token = token; lock.unlock() }
    func delete() { lock.lock(); token = nil; lock.unlock() }
}
