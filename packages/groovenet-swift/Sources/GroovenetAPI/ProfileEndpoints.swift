import Foundation

/// The household profile a bearer token acts as (`GET /api/profiles/me`, #1538).
public struct TokenIdentity: Decodable, Equatable, Sendable {
    public struct User: Decodable, Equatable, Sendable {
        public let id: String
        public let name: String
    }

    public let user: User
    public let scope: String
}

public extension APIClient {
    /// Asks who the client's token belongs to. A missing or unknown token is `APIError.unauthorized`
    /// (or a 401 `serverError` when the client sent no token at all).
    func fetchTokenIdentity() async throws -> TokenIdentity {
        try await request(path: "/api/profiles/me")
    }
}
