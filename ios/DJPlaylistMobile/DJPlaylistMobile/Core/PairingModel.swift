import Combine
import Foundation
import GroovenetAPI

/// A pairing waiting for the user's yes. Holds the token, so it is never printed.
struct PairingRequest: Identifiable, Equatable, CustomStringConvertible {
    let id = UUID()
    let link: PairingLink
    /// Fetched with the token before saving; nil when the server is too old to say.
    let profileName: String?

    var host: String {
        let host = link.server.host ?? link.server.absoluteString
        return link.server.port.map { "\(host):\($0)" } ?? host
    }

    var title: String { "Pair with \(host)?" }

    var message: String {
        if let profileName { return "This app will act as \(profileName) on \(host)." }
        return "This app will use the token for \(host). The server can't say which profile it belongs to."
    }

    var description: String { "PairingRequest(\(host))" }
}

/// Checks a token against its server, then waits for confirmation (#1538).
@MainActor
final class PairingModel: ObservableObject {
    typealias IdentityFetcher = @Sendable (URL, String) async throws -> TokenIdentity

    @Published var request: PairingRequest?
    @Published var errorMessage: String?
    @Published private(set) var isChecking = false

    private let fetchIdentity: IdentityFetcher

    init(fetchIdentity: @escaping IdentityFetcher = PairingModel.liveFetch) {
        self.fetchIdentity = fetchIdentity
    }

    nonisolated static let liveFetch: IdentityFetcher = { server, token in
        try await APIClient(serverURL: server, tokenProvider: { _ in token }).fetchTokenIdentity()
    }

    /// Verifies the token and, if the server accepts it, asks the user to confirm.
    func begin(_ link: PairingLink) async {
        errorMessage = nil
        isChecking = true
        defer { isChecking = false }
        do {
            let identity = try await fetchIdentity(link.server, link.token)
            request = PairingRequest(link: link, profileName: identity.user.name)
        } catch APIError.unauthorized {
            errorMessage = "That token was rejected. Create a new one under Settings → API tokens on the web."
        } catch APIError.serverError(let status, _) where status == 404 {
            // A server from before /api/profiles/me: it can't verify the token or name the profile.
            request = PairingRequest(link: link, profileName: nil)
        } catch let error as APIError {
            errorMessage = error.localizedDescription
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func confirm(into appState: AppState) {
        guard let request else { return }
        self.request = nil
        do {
            try appState.pair(server: request.link.server, token: request.link.token, profileName: request.profileName)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func cancel() { request = nil }
}
