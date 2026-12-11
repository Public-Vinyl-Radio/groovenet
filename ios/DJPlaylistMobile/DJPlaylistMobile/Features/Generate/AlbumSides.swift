import Foundation

/// One side (or disc) of an album's tracklist.
struct AlbumSide<Item> {
    /// "A", "DISC-1", or "TRACKLIST" for tracks with no side.
    let key: String
    /// "Side A", "Disc 1", "Tracklist".
    let label: String
    let items: [Item]

    /// Real sides and discs get a header; the undivided "Tracklist" does not.
    var isTracklist: Bool { key == AlbumSides.tracklistKey }
}

/// Groups an album's tracks by side the way the web does
/// (`my-collection-search/src/lib/albumTrackPosition.ts`): A1/B2 sides,
/// multi-letter sides (AA1), discs (1-3), and one plain "Tracklist" for the
/// rest (CD and digital numbering, or no position at all).
enum AlbumSides {
    static let tracklistKey = "TRACKLIST"

    private struct Parsed {
        var normalized: String
        var side: String
        var sideLabel: String?
        var number: Int
        var rest: String
        var group: String
        var major: Int
        var isNumeric: Bool
        var isEmpty: Bool
    }

    private static func match(_ pattern: String, in text: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let result = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
        else { return nil }
        return (1..<result.numberOfRanges).map { index in
            Range(result.range(at: index), in: text).map { String(text[$0]) } ?? ""
        }
    }

    private static func parse(_ position: String?) -> Parsed {
        let normalized = (position ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        func parsed(
            side: String = "", label: String? = nil, number: Int = 0, rest: String = "",
            group: String, major: Int, numeric: Bool = false, empty: Bool = false
        ) -> Parsed {
            Parsed(
                normalized: normalized, side: side, sideLabel: label, number: number, rest: rest,
                group: group, major: major, isNumeric: numeric, isEmpty: empty
            )
        }

        if normalized.isEmpty { return parsed(group: "ZZZ", major: .max, empty: true) }
        if let m = match(#"^([A-Z])\s*(\d+)([A-Z]*)$"#, in: normalized) {
            return parsed(side: m[0], label: "Side \(m[0])", number: Int(m[1]) ?? 0, rest: m[2], group: "SIDE:\(m[0])", major: 0)
        }
        if let m = match(#"^([A-Z]{2,})\s*(\d+)([A-Z]*)$"#, in: normalized) {
            return parsed(side: m[0], label: "Side \(m[0])", number: Int(m[1]) ?? 0, rest: m[2], group: "SIDE:\(m[0])", major: 1)
        }
        if let m = match(#"^(\d+)\s*[-.]\s*(\d+)([A-Z]*)$"#, in: normalized) {
            let disc = "DISC-\(Int(m[0]) ?? 0)"
            return parsed(side: disc, label: "Disc \(Int(m[0]) ?? 0)", number: Int(m[1]) ?? 0, rest: m[2], group: disc, major: 2)
        }
        if let m = match(#"^(\d+)$"#, in: normalized) {
            return parsed(number: Int(m[0]) ?? 0, group: "NUMERIC", major: 3, numeric: true)
        }
        let m = match(#"^([A-Z]+)?\s*(\d+)?(.*)$"#, in: normalized) ?? ["", "", ""]
        let side = m[0]
        return parsed(
            side: side, label: side.isEmpty ? nil : "Side \(side)", number: Int(m[1]) ?? 0,
            rest: m[2].trimmingCharacters(in: .whitespaces),
            group: side.isEmpty ? "FREEFORM:\(normalized)" : "FALLBACK:\(side)", major: side.isEmpty ? 5 : 4
        )
    }

    /// Whether any group is a real side or disc rather than one undivided list.
    static func hasSides<Item>(_ sides: [AlbumSide<Item>]) -> Bool {
        sides.contains { !$0.isTracklist }
    }

    /// Groups `items` by side, ordered by position. Items without a position
    /// keep their order, after the positioned ones.
    static func group<Item>(_ items: [Item], position: (Item) -> String?) -> [AlbumSide<Item>] {
        let ordered = items.enumerated()
            .map { (offset: $0.offset, item: $0.element, parsed: parse(position($0.element))) }
            .sorted { a, b in
                if a.parsed.major != b.parsed.major { return a.parsed.major < b.parsed.major }
                if a.parsed.group != b.parsed.group { return a.parsed.group < b.parsed.group }
                if a.parsed.number != b.parsed.number { return a.parsed.number < b.parsed.number }
                if a.parsed.rest != b.parsed.rest { return a.parsed.rest < b.parsed.rest }
                if a.parsed.normalized != b.parsed.normalized { return a.parsed.normalized < b.parsed.normalized }
                return a.offset < b.offset
            }

        var order: [String] = []
        var labels: [String: String] = [:]
        var grouped: [String: [Item]] = [:]
        for entry in ordered {
            let parsed = entry.parsed
            let key: String
            if !parsed.side.isEmpty {
                key = parsed.side
            } else {
                key = parsed.isNumeric || parsed.isEmpty ? tracklistKey : (parsed.normalized.isEmpty ? tracklistKey : parsed.normalized)
            }
            if grouped[key] == nil {
                order.append(key)
                labels[key] = key == tracklistKey ? "Tracklist" : (parsed.sideLabel ?? key)
            }
            grouped[key, default: []].append(entry.item)
        }
        return order.map { AlbumSide(key: $0, label: labels[$0] ?? $0, items: grouped[$0] ?? []) }
    }
}

extension AlbumSides {
    /// "39:30", or "1:05:10" past an hour; nil when no track has a length.
    static func runtime(seconds: Double) -> String? {
        let total = Int(seconds.rounded())
        guard total > 0 else { return nil }
        let (hours, minutes, secs) = (total / 3600, total / 60 % 60, total % 60)
        return hours > 0
            ? String(format: "%d:%02d:%02d", hours, minutes, secs)
            : String(format: "%d:%02d", minutes, secs)
    }
}
