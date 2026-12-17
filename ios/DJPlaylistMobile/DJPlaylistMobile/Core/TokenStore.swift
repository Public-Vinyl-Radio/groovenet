import Foundation
import Security

/// Where the household token lives (#1538). A protocol so tests use memory; the app uses the
/// Keychain. The token never goes in `UserDefaults` or the App Group, and is never logged.
protocol TokenStore: AnyObject, Sendable {
    func read() -> String?
    func save(_ token: String) throws
    func delete()
}

struct TokenStoreError: LocalizedError {
    let status: OSStatus
    var errorDescription: String? { "The token could not be saved to the Keychain (\(status))." }
}

/// A generic-password item readable after the first unlock, this device only. No access group,
/// so the widget extension cannot read it.
final class KeychainTokenStore: TokenStore, @unchecked Sendable {
    private let service: String
    private let account = "household-token"

    init(service: String = "com.saeg.djplaylistmobile.pairing") {
        self.service = service
    }

    private var identity: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func read() -> String? {
        var query = identity
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func save(_ token: String) throws {
        delete()
        var item = identity
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw TokenStoreError(status: status) }
    }

    func delete() {
        SecItemDelete(identity as CFDictionary)
    }
}

final class InMemoryTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var token: String?

    init(token: String? = nil) { self.token = token }

    func read() -> String? { lock.lock(); defer { lock.unlock() }; return token }
    func save(_ token: String) throws { lock.lock(); self.token = token; lock.unlock() }
    func delete() { lock.lock(); token = nil; lock.unlock() }
}
