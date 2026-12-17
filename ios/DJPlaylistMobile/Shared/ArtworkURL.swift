import Foundation

/// Resolves a cover path from the API against the configured server.
enum ArtworkURL {
    static func normalized(from raw: String, relativeTo serverURL: URL?) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        if let serverURL, var components = URLComponents(string: trimmed) {
            if components.scheme == nil, components.host == nil {
                return URL(string: trimmed, relativeTo: serverURL)?.absoluteURL
            }

            if let host = components.host?.lowercased(), isLocalHost(host) {
                components.scheme = serverURL.scheme
                components.host = serverURL.host
                components.port = serverURL.port
                return components.url
            }
        }

        return URL(string: trimmed)
    }

    private static func isLocalHost(_ host: String) -> Bool {
        host == "localhost" || host == "127.0.0.1" || host.hasSuffix(".local") || host.hasSuffix(".home.arpa")
    }
}
