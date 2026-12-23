import Foundation

/// A screen the app can open from a link (#1506). Pure value parsing, no SwiftUI.
///
/// Paths mirror the web app's routes, so `https://<server>/albums/123` and
/// `groovenet://albums/123` mean the same thing. `friendID` is optional and
/// falls back to the app's current library when the link is handled.
enum DeepLink: Equatable {
    case home
    case spins(month: String?, friendID: Int?)
    case albums
    /// Today's picks (#1644): `groovenet://albums/of-the-day?date=YYYY-MM-DD`. No date is today.
    case albumsOfTheDay(date: String?)
    case album(releaseID: String, friendID: Int?)
    case tracks
    case track(trackID: String, friendID: Int?)
    case playlists
    case playlist(id: Int)
    case search(query: String?)
    case nowPlaying
    case settings

    static let scheme = "groovenet"

    /// Parses a `groovenet://` link, or an `http(s)://<serverURL host>/…` web link
    /// when `serverURL` is given. Unknown paths and bad ids return nil.
    static func parse(_ url: URL, serverURL: URL? = nil) -> DeepLink? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let scheme = components.scheme?.lowercased() else { return nil }

        var segments: [String]
        if scheme == Self.scheme {
            // groovenet://albums/123 puts "albums" in the host slot.
            segments = [components.percentEncodedHost].compactMap { $0 }.filter { !$0.isEmpty }
        } else if scheme == "http" || scheme == "https" {
            guard let serverURL, sameServer(components, serverURL) else { return nil }
            segments = []
        } else {
            return nil
        }
        segments += pathSegments(components.percentEncodedPath)

        guard let decoded = decode(segments) else { return nil }
        return route(segments: decoded, query: components.queryItems ?? [])
    }

    /// One leading and one trailing slash are allowed; an empty segment anywhere else is not.
    private static func pathSegments(_ path: String) -> [String] {
        var trimmed = Substring(path)
        if trimmed.hasPrefix("/") { trimmed = trimmed.dropFirst() }
        if trimmed.hasSuffix("/") { trimmed = trimmed.dropLast() }
        guard !trimmed.isEmpty else { return [] }
        return trimmed.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    }

    private static func sameServer(_ components: URLComponents, _ serverURL: URL) -> Bool {
        guard components.scheme?.lowercased() == serverURL.scheme?.lowercased(),
              let host = components.host?.lowercased(),
              let serverHost = serverURL.host?.lowercased(), host == serverHost else { return false }
        func port(_ scheme: String?, _ explicit: Int?) -> Int? {
            explicit ?? (scheme?.lowercased() == "https" ? 443 : 80)
        }
        return port(components.scheme, components.port) == port(serverURL.scheme, serverURL.port)
    }

    /// Percent-decodes every segment; a malformed escape or an empty result invalidates the link.
    private static func decode(_ segments: [String]) -> [String]? {
        var result: [String] = []
        for segment in segments {
            guard let value = segment.removingPercentEncoding, !value.isEmpty else { return nil }
            result.append(value)
        }
        return result
    }

    private static func route(segments: [String], query: [URLQueryItem]) -> DeepLink? {
        func value(_ name: String) -> String? { query.first { $0.name == name }?.value }

        // friend_id is optional, but a present one has to be usable.
        var friendID: Int?
        if let raw = value("friend_id") {
            guard let parsed = positiveInt(raw) else { return nil }
            friendID = parsed
        }

        guard let head = segments.first?.lowercased() else { return .home }
        let rest = segments.dropFirst()
        let id = rest.first
        guard rest.count <= 1 else { return nil }

        switch head {
        case "home":
            return id == nil ? .home : nil
        case "spins":
            guard id == nil else { return nil }
            if let month = value("month") {
                guard isMonth(month) else { return nil }
                return .spins(month: month, friendID: friendID)
            }
            return .spins(month: nil, friendID: friendID)
        case "albums":
            guard let id else { return .albums }
            // Reserved: a release id never reads "of-the-day", and the web path is the same.
            if id.lowercased() == "of-the-day" {
                guard let date = value("date") else { return .albumsOfTheDay(date: nil) }
                return isDate(date) ? .albumsOfTheDay(date: date) : nil
            }
            return .album(releaseID: id, friendID: friendID)
        case "tracks":
            guard let id else { return .tracks }
            return .track(trackID: id, friendID: friendID)
        case "playlists":
            guard let id else { return .playlists }
            guard let playlistID = positiveInt(id) else { return nil }
            return .playlist(id: playlistID)
        case "search":
            guard id == nil else { return nil }
            let text = value("q")?.trimmingCharacters(in: .whitespacesAndNewlines)
            return .search(query: text?.isEmpty == false ? text : nil)
        case "now-playing":
            return id == nil ? .nowPlaying : nil
        case "settings":
            return id == nil ? .settings : nil
        default:
            return nil
        }
    }

    private static func positiveInt(_ raw: String) -> Int? {
        guard raw.allSatisfy(\.isASCII), let value = Int(raw), value > 0 else { return nil }
        return value
    }

    /// `YYYY-MM-DD`, as the picks API takes it: a real month and a day that month can have.
    static func isDate(_ raw: String) -> Bool {
        let parts = raw.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ $0.allSatisfy(\.isASCII) }),
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]),
              (1...12).contains(month), day >= 1 else { return false }
        var components = DateComponents()
        components.year = year
        components.month = month
        components.day = 1
        let calendar = Calendar(identifier: .gregorian)
        guard let first = calendar.date(from: components),
              let days = calendar.range(of: .day, in: .month, for: first)?.count else { return false }
        return day <= days
    }

    /// `YYYY-MM`, as the web's spins page takes it.
    private static func isMonth(_ raw: String) -> Bool {
        let parts = raw.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count == 4, parts[1].count == 2,
              parts[0].allSatisfy(\.isASCII), parts[1].allSatisfy(\.isASCII),
              Int(parts[0]) != nil, let month = Int(parts[1]) else { return false }
        return (1...12).contains(month)
    }
}
