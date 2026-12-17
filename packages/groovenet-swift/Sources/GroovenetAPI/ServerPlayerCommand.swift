import Foundation

/// The `type` of a player command, as the contract spells it.
public enum ServerPlayerCommandType: String, CaseIterable, Equatable, Sendable {
    case engineStop = "engine.stop"
    case rename
    case availabilitySet = "availability.set"
    case sessionJoin = "session.join"
    case queueAdd = "queue.add"
    case queueRemove = "queue.remove"
    case queueMove = "queue.move"
    case queueClear = "queue.clear"
    case queueReplace = "queue.replace"
    case play
    case pause
    case resume
    case stop
    case next
    case previous
    case seek
    case volume
    case outputSelect = "output.select"
    case outputTransfer = "output.transfer"

    /// Commands that reach for a speaker, judged by type alone (an enqueue-only
    /// `queue.replace` is not one; see `ServerPlayerCommand.connects`).
    var connects: Bool {
        switch self {
        case .engineStop, .sessionJoin, .play, .resume, .next, .previous, .outputSelect, .outputTransfer:
            return true
        default:
            return false
        }
    }
}

/// How a connecting command treats a speaker it cannot confirm, or one another
/// sender holds. Nil leaves the field out, and the server defaults it to false.
public struct ConnectOptions: Equatable, Sendable {
    public var allowUnknown: Bool?
    public var takeover: Bool?

    public init(allowUnknown: Bool? = nil, takeover: Bool? = nil) {
        self.allowUnknown = allowUnknown
        self.takeover = takeover
    }
}

/// One entry of an atomic queue replacement; an `id` keeps an existing entry.
public struct ReplacementEntry: Codable, Equatable, Sendable {
    public var id: String?
    public var trackID: String
    public var friendID: Int

    public init(id: String? = nil, trackID: String, friendID: Int) {
        self.id = id
        self.trackID = trackID
        self.friendID = friendID
    }

    enum CodingKeys: String, CodingKey {
        case id
        case trackID = "track_id"
        case friendID = "friend_id"
    }
}

/// The whole queue in one command.
public struct QueueReplacement: Equatable, Sendable {
    public var entries: [ReplacementEntry]
    /// Absent (`.none`) leaves it out; `.some(nil)` sends null.
    public var currentEntryID: String??
    public var position: Double?
    public var play: Bool?
    public var connect: ConnectOptions

    public init(
        entries: [ReplacementEntry],
        currentEntryID: String?? = .none,
        position: Double? = nil,
        play: Bool? = nil,
        connect: ConnectOptions = ConnectOptions()
    ) {
        self.entries = entries
        self.currentEntryID = currentEntryID
        self.position = position
        self.play = play
        self.connect = connect
    }
}

/// Every command the players API takes (`POST /api/players/{id}/commands`),
/// without `expected_revision`, which travels beside it.
public enum ServerPlayerCommand: Equatable, Sendable {
    /// Stops whatever another session is playing on the engine; always a takeover.
    case engineStop(allowUnknown: Bool? = nil)
    case rename(name: String)
    case availabilitySet(AvailabilityPolicy)
    case sessionJoin(tracks: [PlayerTrackRef], connect: ConnectOptions = ConnectOptions())
    case queueAdd(tracks: [PlayerTrackRef], at: Int? = nil)
    case queueRemove(entryID: String)
    case queueMove(entryID: String, to: Int)
    case queueClear
    case queueReplace(QueueReplacement)
    case play(entryID: String? = nil, connect: ConnectOptions = ConnectOptions())
    case pause
    case resume(connect: ConnectOptions = ConnectOptions())
    case stop
    case next(connect: ConnectOptions = ConnectOptions())
    case previous(connect: ConnectOptions = ConnectOptions())
    case seek(seconds: Double)
    case volume(Double)
    case outputSelect(outputID: String, connect: ConnectOptions = ConnectOptions())
    case outputTransfer(
        fromPlayerID: String,
        fromRevision: Int,
        outputID: String,
        play: Bool? = nil,
        connect: ConnectOptions = ConnectOptions()
    )

    public var type: ServerPlayerCommandType {
        switch self {
        case .engineStop: return .engineStop
        case .rename: return .rename
        case .availabilitySet: return .availabilitySet
        case .sessionJoin: return .sessionJoin
        case .queueAdd: return .queueAdd
        case .queueRemove: return .queueRemove
        case .queueMove: return .queueMove
        case .queueClear: return .queueClear
        case .queueReplace: return .queueReplace
        case .play: return .play
        case .pause: return .pause
        case .resume: return .resume
        case .stop: return .stop
        case .next: return .next
        case .previous: return .previous
        case .seek: return .seek
        case .volume: return .volume
        case .outputSelect: return .outputSelect
        case .outputTransfer: return .outputTransfer
        }
    }

    /// Whether the command reaches for a speaker, and so can come back asking
    /// for an acknowledgement: a replacement only when it also plays.
    public var connects: Bool {
        if case let .queueReplace(replacement) = self { return replacement.play == true }
        return type.connects
    }

    /// The same command, acknowledged: `allow_unknown` for an unconfirmed
    /// speaker, `takeover` for one another sender holds. Other commands are unchanged.
    func acknowledged(code: String) -> ServerPlayerCommand {
        let unknown = code == ServerPlayerErrorCode.availabilityUnknown
        func mark(_ connect: ConnectOptions) -> ConnectOptions {
            var connect = connect
            if unknown { connect.allowUnknown = true } else { connect.takeover = true }
            return connect
        }
        switch self {
        case let .engineStop(allowUnknown):
            return .engineStop(allowUnknown: unknown ? true : allowUnknown)
        case let .sessionJoin(tracks, connect):
            return .sessionJoin(tracks: tracks, connect: mark(connect))
        case var .queueReplace(replacement):
            replacement.connect = mark(replacement.connect)
            return .queueReplace(replacement)
        case let .play(entryID, connect):
            return .play(entryID: entryID, connect: mark(connect))
        case let .resume(connect):
            return .resume(connect: mark(connect))
        case let .next(connect):
            return .next(connect: mark(connect))
        case let .previous(connect):
            return .previous(connect: mark(connect))
        case let .outputSelect(outputID, connect):
            return .outputSelect(outputID: outputID, connect: mark(connect))
        case let .outputTransfer(fromPlayerID, fromRevision, outputID, play, connect):
            return .outputTransfer(
                fromPlayerID: fromPlayerID,
                fromRevision: fromRevision,
                outputID: outputID,
                play: play,
                connect: mark(connect)
            )
        default:
            return self
        }
    }
}

/// A command as sent: the command's fields plus `expected_revision` when given.
public struct ServerPlayerCommandRequest: Encodable, Equatable, Sendable {
    public var command: ServerPlayerCommand
    public var expectedRevision: Int?

    public init(_ command: ServerPlayerCommand, expectedRevision: Int? = nil) {
        self.command = command
        self.expectedRevision = expectedRevision
    }

    private enum Key: String, CodingKey {
        case type, name, tracks, at, entries, position, play, seconds, volume, to
        case expectedRevision = "expected_revision"
        case allowUnknown = "allow_unknown"
        case takeover
        case availabilityPolicy = "availability_policy"
        case entryID = "entry_id"
        case currentEntryID = "current_entry_id"
        case outputID = "output_id"
        case fromPlayerID = "from_player_id"
        case fromRevision = "from_revision"
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(command.type.rawValue, forKey: .type)
        try c.encodeIfPresent(expectedRevision, forKey: .expectedRevision)

        func connect(_ options: ConnectOptions) throws {
            try c.encodeIfPresent(options.allowUnknown, forKey: .allowUnknown)
            try c.encodeIfPresent(options.takeover, forKey: .takeover)
        }

        switch command {
        case let .engineStop(allowUnknown):
            try c.encode(true, forKey: .takeover)
            try c.encodeIfPresent(allowUnknown, forKey: .allowUnknown)
        case let .rename(name):
            try c.encode(name, forKey: .name)
        case let .availabilitySet(policy):
            try c.encode(policy, forKey: .availabilityPolicy)
        case let .sessionJoin(tracks, options):
            try c.encode(tracks, forKey: .tracks)
            try connect(options)
        case let .queueAdd(tracks, at):
            try c.encode(tracks, forKey: .tracks)
            try c.encodeIfPresent(at, forKey: .at)
        case let .queueRemove(entryID):
            try c.encode(entryID, forKey: .entryID)
        case let .queueMove(entryID, to):
            try c.encode(entryID, forKey: .entryID)
            try c.encode(to, forKey: .to)
        case .queueClear, .pause, .stop:
            break
        case let .queueReplace(replacement):
            try c.encode(replacement.entries, forKey: .entries)
            if case let .some(current) = replacement.currentEntryID {
                if let current {
                    try c.encode(current, forKey: .currentEntryID)
                } else {
                    try c.encodeNil(forKey: .currentEntryID)
                }
            }
            try c.encodeIfPresent(replacement.position, forKey: .position)
            try c.encodeIfPresent(replacement.play, forKey: .play)
            try connect(replacement.connect)
        case let .play(entryID, options):
            try c.encodeIfPresent(entryID, forKey: .entryID)
            try connect(options)
        case let .resume(options), let .next(options), let .previous(options):
            try connect(options)
        case let .seek(seconds):
            try c.encode(seconds, forKey: .seconds)
        case let .volume(volume):
            try c.encode(volume, forKey: .volume)
        case let .outputSelect(outputID, options):
            try c.encode(outputID, forKey: .outputID)
            try connect(options)
        case let .outputTransfer(fromPlayerID, fromRevision, outputID, play, options):
            try c.encode(fromPlayerID, forKey: .fromPlayerID)
            try c.encode(fromRevision, forKey: .fromRevision)
            try c.encode(outputID, forKey: .outputID)
            try c.encodeIfPresent(play, forKey: .play)
            try connect(options)
        }
    }
}
