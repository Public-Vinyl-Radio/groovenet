import GroovenetAPI
import Foundation

// What the album and track rows say, as pure functions of the models so the rules are tested
// without a view. The web cards are the reference (`AlbumResult`, `TrackResult`).

// MARK: Ownership

/// Whether a record is in the library, on the wantlist or passed on (#1383).
enum Ownership: String, Hashable, Sendable {
    case owned, wanted, passed

    /// An absent or unknown value reads as owned, as the web does.
    init(serverValue: String?) {
        self = Ownership(rawValue: serverValue?.lowercased() ?? "") ?? .owned
    }

    /// The tag text; owned records carry no tag.
    var tagLabel: String? {
        switch self {
        case .owned: nil
        case .wanted: "Wanted"
        case .passed: "Passed"
        }
    }

    var tagSymbol: String? {
        switch self {
        case .owned: nil
        case .wanted: "heart"
        case .passed: "xmark"
        }
    }
}

// MARK: Market

/// The Discogs marketplace summary a wanted album carries in a list (`AlbumMarketSummary`).
struct AlbumMarket: Decodable, Hashable, Sendable {
    let numForSale: Int
    let lowestPrice: Double?
    let currency: String?
    let repressAvailable: Bool
    let deal: Bool

    enum CodingKeys: String, CodingKey {
        case numForSale = "num_for_sale"
        case lowestPrice = "lowest_price"
        case currency
        case repressAvailable = "repress_available"
        case deal
    }

    init(numForSale: Int, lowestPrice: Double?, currency: String?, repressAvailable: Bool = false, deal: Bool = false) {
        self.numForSale = numForSale
        self.lowestPrice = lowestPrice
        self.currency = currency
        self.repressAvailable = repressAvailable
        self.deal = deal
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        numForSale = try container.decode(Int.self, forKey: .numForSale)
        lowestPrice = try container.decodeIfPresent(Double.self, forKey: .lowestPrice)
        currency = try container.decodeIfPresent(String.self, forKey: .currency)
        repressAvailable = try container.decodeIfPresent(Bool.self, forKey: .repressAvailable) ?? false
        deal = try container.decodeIfPresent(Bool.self, forKey: .deal) ?? false
    }

    /// "21 for sale from $43.01", or "None for sale" (the web's `marketPriceLabel`).
    var priceLabel: String {
        guard numForSale > 0, let lowestPrice else { return "None for sale" }
        return "\(numForSale) for sale from \(Self.formatPrice(lowestPrice, currency: currency))"
    }

    static func formatPrice(_ value: Double, currency: String?) -> String {
        guard let currency, !currency.isEmpty else { return String(format: "%.2f", value) }
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.locale = Locale(identifier: "en_US")
        formatter.currencyCode = currency
        return formatter.string(from: NSNumber(value: value)) ?? "\(String(format: "%.2f", value)) \(currency)"
    }
}

// MARK: Years

enum RowYear {
    /// A stored year as a number: four digits and above zero, else nil ("0" means unknown).
    static func parse(_ value: String?) -> Int? {
        guard let text = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              text.count == 4, let year = Int(text), year > 0 else { return nil }
        return year
    }

    /// The year to show: the original year, else the pressing year (the web's `displayYear`).
    static func display(year: String?, originalYear: Int?) -> Int? {
        if let originalYear, originalYear > 0 { return originalYear }
        return parse(year)
    }

    /// The pressing year when it is known and differs from the original (`differingPressingYear`).
    static func differingPressing(year: String?, originalYear: Int?) -> Int? {
        guard let originalYear, originalYear > 0, let pressing = parse(year), pressing != originalYear else { return nil }
        return pressing
    }
}

// MARK: Album row

/// One tag on the album row's tag line.
struct RowTag: Hashable, Sendable {
    enum Kind: Hashable, Sendable { case ownership(Ownership), market }
    let kind: Kind
    let text: String
}

extension Album {
    var displayYear: Int? { RowYear.display(year: year, originalYear: originalYear) }

    /// "Label · Country (Year)", each part only when known.
    var metaLine: String? {
        var text = [label?.trimmedNonEmpty, country?.trimmedNonEmpty].compactMap { $0 }.joined(separator: " · ")
        if let displayYear { text += text.isEmpty ? "\(displayYear)" : " (\(displayYear))" }
        return text.isEmpty ? nil : text
    }

    /// "11 tracks"; nil when the count is unknown or zero.
    var trackCountText: String? {
        guard let trackCount, trackCount > 0 else { return nil }
        return trackCount == 1 ? "1 track" : "\(trackCount) tracks"
    }

    /// The format when it says more than "Vinyl" (an LP is vinyl; "CD" or "Cassette" is worth a word).
    var usefulFormat: String? {
        guard let format = format?.trimmedNonEmpty, format.caseInsensitiveCompare("Vinyl") != .orderedSame else { return nil }
        return format
    }

    /// The mono line's items after the library ID: tracks, then the format when useful.
    var countItems: [String] { [trackCountText, usefulFormat].compactMap { $0 } }

    /// The tag line: the ownership tag first, then one market tag. Owned albums have none.
    var rowTags: [RowTag] {
        guard let label = ownership.tagLabel else { return [] }
        var tags = [RowTag(kind: .ownership(ownership), text: label)]
        if ownership == .wanted, let market {
            tags.append(RowTag(kind: .market, text: market.priceLabel))
        }
        return tags
    }

    /// Title, artist, then "Wanted" first among the tags, then the rest.
    var rowAccessibilityLabel: String {
        var parts = [displayName, displayArtist]
        parts.append(contentsOf: rowTags.map(\.text))
        if let metaLine { parts.append(metaLine) }
        if let trackCountText { parts.append(trackCountText) }
        if let id = physicalIdentifier?.trimmedNonEmpty { parts.append("Library ID \(id)") }
        return parts.joined(separator: ", ")
    }
}

// MARK: Track row

/// One item of the track row's meta line.
enum TrackMetaItem: Hashable, Sendable {
    case libraryID(String)
    case position(String)
    case duration(String)
    case bpm(text: String, lowConfidence: Bool)
    case key(camelot: String, name: String?, lowConfidence: Bool)
    /// The existing "Offline" indicator, always last.
    case offline

    /// The key without its name.
    var withoutKeyName: TrackMetaItem {
        if case .key(let camelot, _, let low) = self { return .key(camelot: camelot, name: nil, lowConfidence: low) }
        return self
    }

    /// The meta line's fallbacks, widest first: everything, the key without its name, then items
    /// dropped from the end one at a time (never the first). The view shows the first that fits.
    static func variants(of items: [TrackMetaItem]) -> [[TrackMetaItem]] {
        guard !items.isEmpty else { return [] }
        var result = [items]
        let nameless = items.map(\.withoutKeyName)
        if nameless != items { result.append(nameless) }
        var shorter = nameless
        while shorter.count > 1 {
            shorter.removeLast()
            result.append(shorter)
        }
        return result
    }
}

enum Camelot {
    private static let byKey: [String: String] = [
        "c major": "8B", "g major": "9B", "d major": "10B", "a major": "11B", "e major": "12B",
        "b major": "1B", "f# major": "2B", "c# major": "3B", "f major": "7B", "bb major": "6B",
        "eb major": "5B", "ab major": "4B", "db major": "3B", "gb major": "2B", "cb major": "1B",
        "a minor": "8A", "e minor": "9A", "b minor": "10A", "f# minor": "11A", "c# minor": "12A",
        "g# minor": "1A", "d# minor": "2A", "a# minor": "3A", "d minor": "7A", "g minor": "6A",
        "c minor": "5A", "f minor": "4A", "bb minor": "3A", "eb minor": "2A", "ab minor": "1A",
    ]

    /// The Camelot code for a spelled key ("A minor" is "8A"); a key already in Camelot reads as itself.
    /// Nil when the key is missing or not recognised (the web's `camelotOf`).
    static func code(for key: String?) -> String? {
        guard let key = key?.split(whereSeparator: \.isWhitespace).joined(separator: " "), !key.isEmpty else { return nil }
        if let code = byKey[key.lowercased()] { return code }
        let upper = key.uppercased()
        if upper.range(of: #"^\d{1,2}[AB]$"#, options: .regularExpression) != nil { return upper }
        return nil
    }

    /// The key name when the stored key is spelled out ("A minor"), nil when it already is a code.
    static func name(for key: String?) -> String? {
        guard let key = key?.trimmedNonEmpty, byKey[key.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")] != nil else { return nil }
        return key
    }
}

/// The web's low-confidence lines (`essentiaBpm`, `essentiaKey`).
enum TrackConfidence {
    static let bpmLow = 0.1
    static let keyLow = 0.6
}

extension Track {
    var rowOwnership: Ownership { Ownership(serverValue: albumOwnership) }

    /// The row's title: an entry whose details never loaded says so instead of showing its raw id (#1618).
    var rowTitle: String { isUnavailable ? "Track unavailable" : displayTitle }

    /// The row's artist line; an unavailable entry has none.
    var rowArtist: String? { isUnavailable ? nil : displayArtist }

    var displayYear: Int? { RowYear.display(year: year, originalYear: originalYear) }

    /// "Album (Year)"; nil when the album is unnamed.
    var albumLine: String? {
        guard let name = albumName?.trimmedNonEmpty else { return nil }
        guard let displayYear else { return name }
        return "\(name) (\(displayYear))"
    }

    /// The mono meta line in the web card's order: library ID, position, duration, BPM, key.
    /// The view drops items from the end when the line is full.
    var metaItems: [TrackMetaItem] {
        var items: [TrackMetaItem] = []
        if let id = displayPhysicalIdentifier { items.append(.libraryID(id)) }
        // An unavailable entry shows only what identifies the record: its library ID, when known.
        if isUnavailable { return items }
        if let position = displayPosition { items.append(.position(position)) }
        if let duration = displayDuration { items.append(.duration(duration)) }
        if let bpm, bpm > 0 {
            items.append(.bpm(text: "\(Int(bpm.rounded())) BPM", lowConfidence: (bpmConfidence ?? 1) < TrackConfidence.bpmLow))
        }
        if let camelot = Camelot.code(for: key) {
            items.append(.key(
                camelot: camelot,
                name: Camelot.name(for: key),
                lowConfidence: (keyConfidence ?? 1) < TrackConfidence.keyLow
            ))
        }
        return items
    }

    /// Title, artist, then "Wanted" first, then the album and the meta.
    func rowAccessibilityLabel(offline: Bool) -> String {
        var parts = [rowTitle]
        if let rowArtist { parts.append(rowArtist) }
        if let label = rowOwnership.tagLabel { parts.append(label) }
        if let albumLine { parts.append(albumLine) }
        for item in metaItems {
            switch item {
            case .libraryID(let id): parts.append("Library ID \(id)")
            case .position(let position): parts.append("Position \(position)")
            case .duration(let duration): parts.append(duration)
            case .bpm(let text, let low): parts.append(low ? "\(text), uncertain" : text)
            case .key(let camelot, _, let low): parts.append(low ? "Key \(camelot), uncertain" : "Key \(camelot)")
            case .offline: break
            }
        }
        if offline { parts.append("Available offline") }
        return parts.joined(separator: ", ")
    }
}

extension String {
    var trimmedNonEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
