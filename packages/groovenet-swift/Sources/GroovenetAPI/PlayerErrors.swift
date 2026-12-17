import Foundation

// How a server player's error reads in every client (#1241). The worker writes
// the whole story into `message`, so this only adds what a client can say
// better locally: which speaker, and when, in the reader's own time zone.

public struct PlayerErrorView: Equatable, Sendable {
    /// The worker's sentence: what happened and what to do.
    public var headline: String
    /// Speaker, times and the engine's last word; nil for errors that aren't about a speaker.
    public var detail: String?
    /// The lost speaker is listed again: a recovery hint, not a failure.
    public var back: Bool
    /// The speaker's ID when it is lost and still not back, for a "choose a speaker" action.
    public var lostOutputID: String?

    public init(headline: String, detail: String?, back: Bool, lostOutputID: String?) {
        self.headline = headline
        self.detail = detail
        self.back = back
        self.lostOutputID = lostOutputID
    }
}

private func parseISO8601(_ iso: String) -> Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
}

private func clockTime(_ iso: String, locale: Locale, timeZone: TimeZone) -> String? {
    guard let date = parseISO8601(iso) else { return nil }
    let formatter = DateFormatter()
    formatter.locale = locale
    formatter.timeZone = timeZone
    formatter.setLocalizedDateFormatFromTemplate("jjmmss")
    return formatter.string(from: date)
}

/// The player error as the notice shows it, or nil when there is none.
public func describePlayerError(
    _ error: ServerPlayerErrorState?,
    locale: Locale = .current,
    timeZone: TimeZone = .current
) -> PlayerErrorView? {
    guard let error else { return nil }
    guard let output = error.output else {
        return PlayerErrorView(headline: error.message, detail: nil, back: false, lostOutputID: nil)
    }
    let lost = clockTime(output.lostAt, locale: locale, timeZone: timeZone)
    let back = output.backAt.flatMap { clockTime($0, locale: locale, timeZone: timeZone) }
    let isBack = !(output.backAt ?? "").isEmpty
    let parts: [String?] = [
        output.name ?? output.id,
        lost.map { "lost \($0)" },
        back.map { "back \($0)" },
        isBack ? nil : output.detail,
        output.retried == true ? "retried once" : nil,
    ]
    return PlayerErrorView(
        headline: error.message,
        detail: parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "),
        back: isBack,
        lostOutputID: isBack ? nil : output.id
    )
}

/// The command the busy lock waits on, and when it was sent.
public struct PendingPlayerCommand: Equatable, Sendable {
    public var type: ServerPlayerCommandType
    public var since: Date

    public init(type: ServerPlayerCommandType, since: Date) {
        self.type = type
        self.since = since
    }
}

private let commandLabels: [ServerPlayerCommandType: String] = [
    .play: "Play",
    .resume: "Resume",
    .pause: "Pause",
    .stop: "Stop",
    .next: "Next",
    .previous: "Previous",
    .seek: "Seek",
    .volume: "Volume",
    .sessionJoin: "Join",
    .queueReplace: "Replace queue",
    .outputSelect: "Choose speaker",
    .outputTransfer: "Transfer",
    .engineStop: "Take over",
]

/// What the busy lock is waiting on. The server answers one command at a time
/// per worker, and a connecting command can sit for several engine timeouts
/// while the engine waits on a receiver that is not answering (#1241).
public func pendingMessage(_ pending: PendingPlayerCommand?, now: Date = Date()) -> String {
    guard let pending else { return "A command is in progress. Try again when it finishes." }
    let label = commandLabels[pending.type] ?? "The last command"
    let seconds = max(0, Int(now.timeIntervalSince(pending.since).rounded()))
    let reaching = pending.type.connects ? " while the server reaches the speaker" : ""
    return "Still waiting for \(label) (\(seconds) s)\(reaching). Try again when it finishes."
}

/// What joining a server takes from a device's queue: the current track onward, never what already played.
public func upcomingTracks<T>(playlist: [T], currentTrackIndex: Int?, hasFinishedTrack: Bool) -> [T] {
    if let currentTrackIndex { return Array(playlist[min(max(currentTrackIndex, 0), playlist.count)...]) }
    return hasFinishedTrack ? [] : playlist
}
