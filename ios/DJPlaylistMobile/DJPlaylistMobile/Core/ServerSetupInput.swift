import Foundation

/// What the setup screen's two fields mean (#1656): a server address, and an optional
/// household token. Pairing must work from typing alone, since App Review can't scan a QR
/// code. Pure, so the rules are tested without a view.
enum ServerSetupInput: Equatable {
    /// Just the address: check the server answers and use it.
    case connect(URL)
    /// An address and a token: verify the token, confirm, then save both.
    case pair(PairingLink)
    case invalid(String)

    static let invalidURLMessage = "Enter a valid URL with host and optional port."
    static let invalidTokenMessage = "That isn't a valid token. Paste it exactly as the web app shows it."
    static let pathMessage = "To pair with a token, enter the server address without a path."

    /// `token` may also be a whole `groovenet://pair?...` link, which carries its own server.
    static func resolve(url rawURL: String, token rawToken: String) -> ServerSetupInput {
        let token = rawToken.trimmingCharacters(in: .whitespacesAndNewlines)
        if token.isEmpty {
            guard let url = SharedSettings.normalizeServerURL(rawURL) else { return .invalid(invalidURLMessage) }
            return .connect(url)
        }
        if token.lowercased().hasPrefix("\(DeepLink.scheme)://") {
            guard let link = PairingLink.parse(pasted: token, fallbackServer: nil) else { return .invalid(invalidTokenMessage) }
            return .pair(link)
        }
        guard let url = SharedSettings.normalizeServerURL(rawURL) else { return .invalid(invalidURLMessage) }
        guard let server = PairingLink.serverOrigin(url.absoluteString) else { return .invalid(pathMessage) }
        guard let link = PairingLink.parse(pasted: token, fallbackServer: server) else { return .invalid(invalidTokenMessage) }
        return .pair(link)
    }
}
