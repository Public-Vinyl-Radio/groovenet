import Foundation

// The listening log's pure logic (#1505): a Swift port of the web's
// `spinSummary.ts`, `spinSelection.ts`, `spinMonth.ts` and `summarizeGenres`.
// No SwiftUI, so XCTest can cover it directly.

enum SpinMedium: String, Hashable {
    case vinyl, digital
}

/// Plays at most this far apart belong to one listening session.
let listeningSessionGap: TimeInterval = 20 * 60

struct SpinPlay: Hashable, Identifiable {
    var id: String { key }
    let key: String
    let item: SpinEntry
    let playedAt: Date
    let medium: SpinMedium
    let releaseID: String
    let friendID: Int
    /// False when the album row is gone (snapshots only): nothing links.
    let inLibrary: Bool
    /// Nil for a session with no track events, which plays as one summary row.
    let trackID: String?
    let position: String?
    let title: String
    let artist: String?
    let record: String?
    let thumbnail: String?
}

struct SpinRecordGroup: Hashable, Identifiable {
    var id: String { key }
    let key: String
    let releaseID: String
    let friendID: Int
    let inLibrary: Bool
    let medium: SpinMedium
    let record: String?
    let artist: String?
    let thumbnail: String?
    /// Newest first.
    var plays: [SpinPlay]
}

enum ListeningSessionMedium: Hashable {
    case vinyl, digital, mixed

    var label: String {
        switch self {
        case .vinyl: "Vinyl"
        case .digital: "Digital"
        case .mixed: "Mixed"
        }
    }
}

struct ListeningSession: Hashable, Identifiable {
    var id: String { key }
    let key: String
    /// The oldest play's time.
    let start: Date
    /// The newest play's time.
    let end: Date
    /// Newest first.
    let plays: [SpinPlay]
    let records: [SpinRecordGroup]
    let recordCount: Int
    let medium: ListeningSessionMedium
}

struct ListeningLogDay: Hashable, Identifiable {
    var id: String { key }
    let key: String
    /// "Today", "Yesterday" or the weekday.
    let label: String
    /// "TUE OCT 27", with the year when it isn't this year's.
    let date: String
    var sessions: [ListeningSession]
    var spinCount: Int
    var recordCount: Int
}

enum SpinLog {
    // MARK: Dates

    nonisolated static func parse(_ string: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: string) { return date }
        return ISO8601DateFormatter().date(from: string)
    }

    static func calendar(_ timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar
    }

    private static func formatter(_ format: String, _ timeZone: TimeZone) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = format
        return formatter
    }

    /// "7:16 PM", in the display zone.
    static func clockTime(_ date: Date, timeZone: TimeZone) -> String {
        formatter("h:mm a", timeZone).string(from: date)
    }

    /// "7:16 PM–7:38 PM", or one time when both ends match.
    static func timeRange(_ start: Date, _ end: Date, timeZone: TimeZone) -> String {
        let from = clockTime(start, timeZone: timeZone)
        let to = clockTime(end, timeZone: timeZone)
        return from == to ? from : "\(from)–\(to)"
    }

    /// "A1–A3", or the one position; nil when no play has one. Plays are newest first.
    static func positionRange(_ plays: [SpinPlay]) -> String? {
        let positions = plays.compactMap { $0.position }.filter { !$0.isEmpty }
        guard let first = positions.last, let last = positions.first else { return nil }
        return first == last ? first : "\(first)–\(last)"
    }

    // MARK: Plays

    /// "Side A" for a position such as "A1"; "Side X" for a bare side key.
    private static func sideLabel(_ sideKey: String, in item: SpinEntry) -> String {
        if sideKey == "TRACKLIST" { return "Tracklist" }
        if let position = item.trackEvents.first(where: { $0.sideKey == sideKey })?.positionSnapshot,
           let letter = position.first, letter.isLetter {
            return "Side \(letter.uppercased())"
        }
        return "Side \(sideKey)"
    }

    static func trackLine(position: String?, title: String) -> String {
        if let position, !position.isEmpty { return "\(position) · \(title)" }
        return title
    }

    /// What a spin played, in one line: "D2 · Tipo Raro", "Side A, Side B", "Full album".
    static func headline(of item: SpinEntry) -> String {
        let tracks = item.trackEvents.sorted { $0.ordinal < $1.ordinal }
            .map { trackLine(position: $0.positionSnapshot, title: nonEmpty($0.titleSnapshot) ?? "Unknown track") }
        if item.derived.isFullAlbumSpin { return "Full album" }
        if item.session.selectionMode == "sides" {
            let keys = item.selections
                .filter { $0.selectionType == "side" && ($0.sideKey?.isEmpty == false) }
                .sorted { $0.ordinal < $1.ordinal }
                .compactMap(\.sideKey)
            if !keys.isEmpty { return keys.map { sideLabel($0, in: item) }.joined(separator: ", ") }
        }
        if tracks.isEmpty { return "No tracks recorded" }
        if tracks.count <= 2 { return tracks.joined(separator: ", ") }
        return "\(tracks[0]) +\(tracks.count - 1) more"
    }

    private static func nonEmpty(_ string: String?) -> String? {
        guard let string, !string.isEmpty else { return nil }
        return string
    }

    /// A session's plays, newest first: one per track event, else the session's own summary.
    static func plays(of item: SpinEntry) -> [SpinPlay] {
        let session = item.session
        let medium = SpinMedium(rawValue: session.medium) ?? .vinyl
        let albumTitle = nonEmpty(item.album?.title)
        let albumArtist = nonEmpty(item.album?.artist)
        let thumbnail = nonEmpty(item.album?.thumbnail)
        let first = item.trackEvents.first
        func make(
            key: String, playedAt: Date, trackID: String?, position: String?,
            title: String, artist: String?, record: String?
        ) -> SpinPlay {
            SpinPlay(
                key: key, item: item, playedAt: playedAt, medium: medium,
                releaseID: session.releaseID, friendID: session.friendID,
                inLibrary: item.album != nil, trackID: trackID, position: position,
                title: title, artist: artist, record: record, thumbnail: thumbnail
            )
        }
        if item.trackEvents.isEmpty {
            return [make(
                key: "\(session.id)", playedAt: parse(session.playedAt) ?? .distantPast,
                trackID: nil, position: nil, title: headline(of: item),
                artist: albumArtist ?? nonEmpty(first?.artistSnapshot),
                record: albumTitle ?? nonEmpty(first?.albumSnapshot)
            )]
        }
        let events = item.trackEvents.map { (event: $0, date: parse($0.playedAt) ?? .distantPast) }
        return events
            .sorted { $0.date != $1.date ? $0.date > $1.date : $0.event.ordinal > $1.event.ordinal }
            .map { pair in
                make(
                    key: "\(session.id):\(pair.event.ordinal)", playedAt: pair.date,
                    trackID: pair.event.trackID, position: nonEmpty(pair.event.positionSnapshot),
                    title: nonEmpty(pair.event.titleSnapshot) ?? "Unknown track",
                    artist: albumArtist ?? nonEmpty(pair.event.artistSnapshot),
                    record: albumTitle ?? nonEmpty(pair.event.albumSnapshot)
                )
            }
    }

    /// Runs of consecutive plays from one record, in the order given.
    static func groupPlaysByRecord(_ plays: [SpinPlay]) -> [SpinRecordGroup] {
        var groups: [SpinRecordGroup] = []
        for play in plays {
            if let last = groups.last, last.releaseID == play.releaseID, last.medium == play.medium {
                groups[groups.count - 1].plays.append(play)
            } else {
                groups.append(SpinRecordGroup(
                    key: play.key, releaseID: play.releaseID, friendID: play.friendID,
                    inLibrary: play.inLibrary, medium: play.medium, record: play.record,
                    artist: play.artist, thumbnail: play.thumbnail, plays: [play]
                ))
            }
        }
        return groups
    }

    private static func buildSession(_ plays: [SpinPlay]) -> ListeningSession {
        let media = Set(plays.map(\.medium))
        let medium: ListeningSessionMedium = media.count > 1 ? .mixed : (plays[0].medium == .digital ? .digital : .vinyl)
        return ListeningSession(
            key: plays[plays.count - 1].key,
            start: plays[plays.count - 1].playedAt,
            end: plays[0].playedAt,
            plays: plays,
            records: groupPlaysByRecord(plays),
            recordCount: Set(plays.map(\.releaseID)).count,
            medium: medium
        )
    }

    /// Splits spins, newest first, into listening sessions of plays at most `gap` apart.
    /// A session can start before an older one's last track, so the plays themselves are ordered.
    static func groupListeningSessions(_ items: [SpinEntry], gap: TimeInterval = listeningSessionGap) -> [ListeningSession] {
        // A stable sort: offsets keep ties in input order.
        let plays = items.flatMap { plays(of: $0) }.enumerated()
            .sorted { $0.element.playedAt != $1.element.playedAt ? $0.element.playedAt > $1.element.playedAt : $0.offset < $1.offset }
            .map(\.element)
        var sessions: [ListeningSession] = []
        var current: [SpinPlay] = []
        for play in plays {
            if let newer = current.last, newer.playedAt.timeIntervalSince(play.playedAt) > gap {
                sessions.append(buildSession(current))
                current = []
            }
            current.append(play)
        }
        if !current.isEmpty { sessions.append(buildSession(current)) }
        return sessions
    }

    private static func dayKey(_ date: Date, _ calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return "\(parts.year ?? 0)-\(parts.month ?? 0)-\(parts.day ?? 0)"
    }

    /// "TUE OCT 27", with the year when it isn't this year's.
    static func logDate(_ date: Date, now: Date, timeZone: TimeZone) -> String {
        let calendar = calendar(timeZone)
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
        return formatter(sameYear ? "EEE MMM d" : "EEE MMM d yyyy", timeZone).string(from: date).uppercased()
    }

    static func logDay(_ date: Date, now: Date, timeZone: TimeZone) -> String {
        let calendar = calendar(timeZone)
        if dayKey(date, calendar) == dayKey(now, calendar) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), dayKey(date, calendar) == dayKey(yesterday, calendar) {
            return "Yesterday"
        }
        return formatter("EEEE", timeZone).string(from: date)
    }

    /// The listening log: days in `timeZone`, each with its listening sessions. A
    /// session that runs past midnight stays under the day it started.
    static func groupListeningLog(
        _ items: [SpinEntry], timeZone: TimeZone, now: Date = Date(), gap: TimeInterval = listeningSessionGap
    ) -> [ListeningLogDay] {
        let calendar = calendar(timeZone)
        var days: [ListeningLogDay] = []
        for session in groupListeningSessions(items, gap: gap) {
            let key = dayKey(session.start, calendar)
            if days.last?.key != key {
                days.append(ListeningLogDay(
                    key: key, label: logDay(session.start, now: now, timeZone: timeZone),
                    date: logDate(session.start, now: now, timeZone: timeZone),
                    sessions: [], spinCount: 0, recordCount: 0
                ))
            }
            let index = days.count - 1
            days[index].sessions.append(session)
            days[index].spinCount += session.plays.count
            days[index].recordCount = Set(days[index].sessions.flatMap { $0.plays.map(\.releaseID) }).count
        }
        return days
    }

    /// "6 SPINS", "1 RECORD".
    static func count(_ number: Int, _ noun: String) -> String {
        "\(number) \(noun)\(number == 1 ? "" : "S")"
    }

    /// "6 SPINS · 3 RECORDS".
    static func countLine(spins: Int, records: Int) -> String {
        "\(count(spins, "SPIN")) · \(count(records, "RECORD"))"
    }

    // MARK: Months

    private static func parseMonth(_ value: String) -> (year: Int, month: Int)? {
        let parts = value.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count == 4, parts[1].count == 2,
              let year = Int(parts[0]), let month = Int(parts[1]), year > 0, (1 ... 12).contains(month) else { return nil }
        return (year, month)
    }

    private static func formatMonth(year: Int, month: Int) -> String {
        String(format: "%04d-%02d", year, month)
    }

    /// The month `now` falls in, in `timeZone`.
    static func currentMonth(timeZone: TimeZone, now: Date = Date()) -> String {
        let parts = calendar(timeZone).dateComponents([.year, .month], from: now)
        return formatMonth(year: parts.year ?? 0, month: parts.month ?? 0)
    }

    /// `month` when it is a valid month no later than `latest`; otherwise `latest`.
    static func resolveMonth(_ month: String?, latest: String) -> String {
        guard let month, parseMonth(month) != nil else { return latest }
        return month > latest ? latest : month
    }

    /// The month `delta` months from `month`; nil when `month` is invalid.
    static func shiftMonth(_ month: String, by delta: Int) -> String? {
        guard let parts = parseMonth(month) else { return nil }
        let index = parts.year * 12 + (parts.month - 1) + delta
        return formatMonth(year: index / 12, month: index % 12 + 1)
    }

    /// The month as `from`/`to` for the spin list; `to` is inclusive, so it ends 1 ms early.
    static func monthBounds(_ month: String, timeZone: TimeZone) -> (from: String, to: String)? {
        guard let parts = parseMonth(month), let nextKey = shiftMonth(month, by: 1), let next = parseMonth(nextKey) else { return nil }
        let calendar = calendar(timeZone)
        guard let start = calendar.date(from: DateComponents(year: parts.year, month: parts.month, day: 1)),
              let end = calendar.date(from: DateComponents(year: next.year, month: next.month, day: 1)) else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return (formatter.string(from: start), formatter.string(from: end.addingTimeInterval(-0.001)))
    }

    /// "OCTOBER 2026", or "OCT 2026" when `short`.
    static func monthLabel(_ month: String, short: Bool = false) -> String {
        guard let parts = parseMonth(month) else { return month }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        guard let date = calendar.date(from: DateComponents(year: parts.year, month: parts.month, day: 1)) else { return month }
        return formatter(short ? "MMM yyyy" : "MMMM yyyy", TimeZone(identifier: "UTC")!).string(from: date).uppercased()
    }

    /// "OCTOBER", for the recap heading.
    static func monthName(_ month: String) -> String {
        monthLabel(month).split(separator: " ").first.map(String.init) ?? month
    }

    // MARK: Recap

    /// "LATIN · ROCK · ELECTRONIC · +3": the first `limit` genres, then a count.
    static func summarizeGenres(_ names: [String], limit: Int = 3) -> String {
        var parts = names.prefix(limit).map { $0.uppercased() }
        let rest = names.count - limit
        if rest > 0 { parts.append("+\(rest)") }
        return parts.joined(separator: " · ")
    }

    // MARK: Detail

    struct Logging: Equatable {
        let source: String
        let loggedBy: String
        let note: String?
    }

    /// How a play came to be logged. iOS cannot fix a spin, so the auto-detected note points at the web.
    static func describeLogging(_ play: SpinPlay) -> Logging {
        let session = play.item.session
        if play.medium == .digital {
            let output = nonEmpty(session.outputName)
            switch session.contextType {
            case "browser":
                let note = output.flatMap { $0 != "This browser" ? $0 : nil }
                    .map { "Played in the browser, through \($0)." } ?? "Played in the browser."
                return Logging(source: "Digital", loggedBy: "Browser", note: note)
            case "ios":
                return Logging(source: "Digital", loggedBy: "iOS app", note: output.map { "Played on iPhone, through \($0)." } ?? "Played on iPhone.")
            case "player":
                return Logging(source: "Digital", loggedBy: "Player", note: output.map { "Logged when the player played it on \($0)." })
            default:
                return Logging(source: "Digital", loggedBy: "Player", note: nil)
            }
        }
        if session.provenance == "playlist" {
            return Logging(source: "Vinyl", loggedBy: "Playlist", note: "Logged when a playlist was played.")
        }
        if session.provenance != "automatic" {
            return Logging(source: "Vinyl", loggedBy: "Manual entry", note: "Logged by hand.")
        }
        return session.correctedAt != nil
            ? Logging(source: "Vinyl", loggedBy: "Auto-detected", note: "Picked up from the turntable automatically, then corrected by hand.")
            : Logging(source: "Vinyl", loggedBy: "Auto-detected", note: "Picked up from the turntable automatically. Fix it on the web.")
    }

    /// "Track 3 of 6 in this session", counting from the session's first play.
    static func describeSessionPosition(index: Int, of session: ListeningSession) -> String {
        "Track \(session.plays.count - index) of \(session.plays.count) in this session"
    }

    /// "4× PLAYED · LAST OCT 27".
    static func describeTrackPlays(_ stats: SpinTrackStats, timeZone: TimeZone, now: Date = Date()) -> String {
        let count = "\(stats.playCount)× PLAYED"
        guard let last = stats.lastPlayedAt.flatMap(parse) else { return count }
        let calendar = calendar(timeZone)
        let sameYear = calendar.component(.year, from: last) == calendar.component(.year, from: now)
        let date = formatter(sameYear ? "MMM d" : "MMM d yyyy", timeZone).string(from: last).uppercased()
        return "\(count) · LAST \(date)"
    }

    /// "Tue Oct 27 · 7:38 PM".
    static func loggedAt(_ date: Date, timeZone: TimeZone, now: Date = Date()) -> String {
        let calendar = calendar(timeZone)
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
        let day = formatter(sameYear ? "EEE MMM d" : "EEE MMM d yyyy", timeZone).string(from: date)
        return "\(day) · \(clockTime(date, timeZone: timeZone))"
    }

    /// "SIDE A1" for vinyl, "A1" for digital, nil without a position.
    static func headlineTag(_ play: SpinPlay) -> String? {
        guard let position = play.position else { return nil }
        return play.medium == .vinyl ? "SIDE \(position)" : position
    }

    /// The "No vinyl spins in October" line; the medium word only when filtered.
    static func emptyTitle(month: String, medium: String?) -> String {
        let name = monthName(month).capitalized
        return "No \(medium.map { "\($0) " } ?? "")spins in \(name)"
    }
}
