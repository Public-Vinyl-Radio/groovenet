import Foundation

/// `groovenet://pair?server=<origin>&token=<secret>`, the link the web's token screen
/// encodes in its QR (#1538). Pure parsing; bad or missing parameters return nil.
struct PairingLink: Equatable {
    let server: URL
    let token: String

    static let maxTokenLength = 512

    static func parse(_ url: URL) -> PairingLink? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == DeepLink.scheme,
              components.host?.lowercased() == "pair",
              components.path.isEmpty || components.path == "/" else { return nil }
        let items = components.queryItems ?? []
        guard let rawServer = items.first(where: { $0.name == "server" })?.value,
              let server = serverOrigin(rawServer),
              let rawToken = items.first(where: { $0.name == "token" })?.value,
              let token = cleanToken(rawToken) else { return nil }
        return PairingLink(server: server, token: token)
    }

    /// A pasted token, or a whole pairing link. Nil when it is neither.
    static func parse(pasted text: String, fallbackServer: URL?) -> PairingLink? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let url = URL(string: trimmed), url.scheme?.lowercased() == DeepLink.scheme {
            return parse(url)
        }
        guard let fallbackServer, let token = cleanToken(trimmed) else { return nil }
        return PairingLink(server: fallbackServer, token: token)
    }

    /// A token is one opaque run of printable ASCII, no spaces.
    static func cleanToken(_ raw: String) -> String? {
        let token = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !token.isEmpty, token.count <= maxTokenLength,
              token.unicodeScalars.allSatisfy({ $0.value > 0x20 && $0.value < 0x7F }) else { return nil }
        return token
    }

    /// An http(s) origin: scheme, host and optional port. A path, query or login is not one.
    static func serverOrigin(_ raw: String) -> URL? {
        guard let url = SharedSettings.normalizeServerURL(raw),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil,
              components.path.isEmpty || components.path == "/" else { return nil }
        return url
    }
}

extension PairingLink: CustomStringConvertible, CustomDebugStringConvertible {
    /// Never prints the token.
    var description: String { "PairingLink(server: \(server.absoluteString), token: <redacted>)" }
    var debugDescription: String { description }
}

/// Origin comparison for deciding where a token may be sent.
enum ServerOrigin {
    static func matches(_ a: URL, _ b: URL) -> Bool {
        guard let schemeA = a.scheme?.lowercased(), let schemeB = b.scheme?.lowercased(),
              let hostA = a.host?.lowercased(), let hostB = b.host?.lowercased() else { return false }
        func port(_ url: URL, _ scheme: String) -> Int { url.port ?? (scheme == "https" ? 443 : 80) }
        return schemeA == schemeB && hostA == hostB && port(a, schemeA) == port(b, schemeB)
    }
}
