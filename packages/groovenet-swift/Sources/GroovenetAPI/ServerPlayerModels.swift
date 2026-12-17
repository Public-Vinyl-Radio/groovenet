import Foundation

// Swift mirror of `packages/groovenet-contracts/src/players.ts`. Decoding is
// lenient where the contract is additive: unknown keys are ignored, and enums a
// newer server might extend (status, availability) keep the raw value instead
// of failing the whole list.

/// A player's playback status. `other` keeps a value this client does not know yet.
public enum ServerPlayerStatus: Equatable, Hashable, Sendable, Codable {
    case stopped, loading, playing, paused, ended, error
    case other(String)

    public init(rawValue: String) {
        switch rawValue {
        case "stopped": self = .stopped
        case "loading": self = .loading
        case "playing": self = .playing
        case "paused": self = .paused
        case "ended": self = .ended
        case "error": self = .error
        default: self = .other(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .stopped: return "stopped"
        case .loading: return "loading"
        case .playing: return "playing"
        case .paused: return "paused"
        case .ended: return "ended"
        case .error: return "error"
        case let .other(value): return value
        }
    }

    public init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

/// What a speaker's observer last saw. `other` keeps a value this client does not know yet.
public enum SpeakerAvailability: Equatable, Hashable, Sendable, Codable {
    case idle, occupied, unknown
    case other(String)

    public init(rawValue: String) {
        switch rawValue {
        case "idle": self = .idle
        case "occupied": self = .occupied
        case "unknown": self = .unknown
        default: self = .other(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .idle: return "idle"
        case .occupied: return "occupied"
        case .unknown: return "unknown"
        case let .other(value): return value
        }
    }

    public init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

/// How a player treats a speaker whose availability it cannot confirm.
public enum AvailabilityPolicy: String, Equatable, Sendable, Codable {
    case ask
    case allowUnknown = "allow_unknown"
    case always
}

/// A track as the player queue names it: a library track for one friend.
public struct PlayerTrackRef: Codable, Equatable, Hashable, Sendable {
    public var trackID: String
    public var friendID: Int

    public init(trackID: String, friendID: Int) {
        self.trackID = trackID
        self.friendID = friendID
    }

    enum CodingKeys: String, CodingKey {
        case trackID = "track_id"
        case friendID = "friend_id"
    }
}

public struct ServerQueueEntry: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var trackID: String
    public var friendID: Int
    public var title: String
    public var artist: String

    public init(id: String, trackID: String, friendID: Int, title: String, artist: String) {
        self.id = id
        self.trackID = trackID
        self.friendID = friendID
        self.title = title
        self.artist = artist
    }

    enum CodingKeys: String, CodingKey {
        case id, title, artist
        case trackID = "track_id"
        case friendID = "friend_id"
    }
}

public struct EngineSession: Codable, Equatable, Hashable, Sendable {
    public var engineID: String
    public var itemID: Int
    public var queueVersion: Int
    public var instance: String
    public var sequence: Int

    enum CodingKeys: String, CodingKey {
        case engineID = "engine_id"
        case itemID = "itemId"
        case queueVersion, instance, sequence
    }
}

/// The speaker a session lost, kept on the error so clients can say which one and when.
public struct LostOutput: Codable, Equatable, Hashable, Sendable {
    public var id: String
    public var name: String?
    /// When the output was first lost (ISO 8601); later failures keep it.
    public var lostAt: String
    /// output_lost | disconnected | not_listed | activation_failed | engine_timeout, or a newer value.
    public var reason: String
    /// The engine's last word on it, when it said anything.
    public var detail: String?
    /// When the engine listed the output again; the error then reads "is back".
    public var backAt: String?
    /// The worker already retried this loss once.
    public var retried: Bool?

    public init(
        id: String,
        name: String?,
        lostAt: String,
        reason: String,
        detail: String?,
        backAt: String? = nil,
        retried: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.lostAt = lostAt
        self.reason = reason
        self.detail = detail
        self.backAt = backAt
        self.retried = retried
    }

    enum CodingKeys: String, CodingKey {
        case id, name, reason, detail, retried
        case lostAt = "lost_at"
        case backAt = "back_at"
    }
}

/// The error a player holds in its state (not a failed request).
public struct ServerPlayerErrorState: Codable, Equatable, Hashable, Sendable {
    public var code: String
    public var message: String
    public var output: LostOutput?

    public init(code: String, message: String, output: LostOutput? = nil) {
        self.code = code
        self.message = message
        self.output = output
    }
}

public struct ServerPlayerState: Codable, Equatable, Hashable, Sendable {
    public var queue: [ServerQueueEntry]
    public var currentEntryID: String?
    public var status: ServerPlayerStatus
    public var position: Double
    public var duration: Double?
    public var volume: Double
    public var desiredOutput: String?
    public var checkpoint: Bool
    public var engineSession: EngineSession?
    public var error: ServerPlayerErrorState?

    public init(
        queue: [ServerQueueEntry],
        currentEntryID: String?,
        status: ServerPlayerStatus,
        position: Double,
        duration: Double?,
        volume: Double,
        desiredOutput: String?,
        checkpoint: Bool,
        engineSession: EngineSession? = nil,
        error: ServerPlayerErrorState?
    ) {
        self.queue = queue
        self.currentEntryID = currentEntryID
        self.status = status
        self.position = position
        self.duration = duration
        self.volume = volume
        self.desiredOutput = desiredOutput
        self.checkpoint = checkpoint
        self.engineSession = engineSession
        self.error = error
    }

    enum CodingKeys: String, CodingKey {
        case queue, status, position, duration, volume, checkpoint, error
        case currentEntryID = "current_entry_id"
        case desiredOutput = "desired_output"
        case engineSession = "engine_session"
    }
}

/// A named player on the music server.
public struct ServerPlayer: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var engineID: String
    /// ask | allow_unknown | always, kept raw so a newer policy never fails a decode.
    public var availabilityPolicy: String
    public var revision: Int
    public var assignedOutput: String?
    public var state: ServerPlayerState

    public init(
        id: String,
        name: String,
        engineID: String,
        availabilityPolicy: String,
        revision: Int,
        assignedOutput: String?,
        state: ServerPlayerState
    ) {
        self.id = id
        self.name = name
        self.engineID = engineID
        self.availabilityPolicy = availabilityPolicy
        self.revision = revision
        self.assignedOutput = assignedOutput
        self.state = state
    }

    enum CodingKeys: String, CodingKey {
        case id, name, revision, state
        case engineID = "engine_id"
        case availabilityPolicy = "availability_policy"
        case assignedOutput = "assigned_output"
    }

    /// Nothing is playing or loading: joining starts a session with the joiner's queue.
    public var isIdle: Bool {
        state.currentEntryID == nil || state.status == .stopped || state.status == .ended
    }

    /// A session is under way (the picker's LIVE tag).
    public var isLive: Bool {
        [.playing, .paused, .loading].contains(state.status)
    }
}

public struct SpeakerObservation: Codable, Equatable, Hashable, Sendable {
    public var availability: SpeakerAvailability
    public var observedAt: String?
    /// home_assistant | unconfigured
    public var source: String
    /// unknown | groovenet | foreign
    public var senderIdentity: String
    public var senderEngineID: String?
    public var entityID: String?

    public init(
        availability: SpeakerAvailability,
        observedAt: String?,
        source: String,
        senderIdentity: String,
        senderEngineID: String? = nil,
        entityID: String? = nil
    ) {
        self.availability = availability
        self.observedAt = observedAt
        self.source = source
        self.senderIdentity = senderIdentity
        self.senderEngineID = senderEngineID
        self.entityID = entityID
    }

    enum CodingKeys: String, CodingKey {
        case availability, source
        case observedAt = "observed_at"
        case senderIdentity = "sender_identity"
        case senderEngineID = "sender_engine_id"
        case entityID = "entity_id"
    }
}

/// A speaker a player can play to, with what was last observed about it.
public struct ServerPlayerDevice: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var description: String?
    public var assignedPlayerID: String?
    public var desiredBy: [String]
    public var observed: SpeakerObservation

    public init(
        id: String,
        name: String,
        description: String? = nil,
        assignedPlayerID: String?,
        desiredBy: [String],
        observed: SpeakerObservation
    ) {
        self.id = id
        self.name = name
        self.description = description
        self.assignedPlayerID = assignedPlayerID
        self.desiredBy = desiredBy
        self.observed = observed
    }

    enum CodingKeys: String, CodingKey {
        case id, name, description, observed
        case assignedPlayerID = "assigned_player_id"
        case desiredBy = "desired_by"
    }
}

public struct ServerPlayerTransfer: Codable, Equatable, Sendable {
    public struct Failure: Codable, Equatable, Sendable {
        public var code: String
        public var message: String

        public init(code: String, message: String) {
            self.code = code
            self.message = message
        }
    }

    public var fromPlayer: ServerPlayer
    public var detached: Bool
    public var attached: Bool
    public var error: Failure?

    public init(fromPlayer: ServerPlayer, detached: Bool, attached: Bool, error: Failure?) {
        self.fromPlayer = fromPlayer
        self.detached = detached
        self.attached = attached
        self.error = error
    }

    enum CodingKeys: String, CodingKey {
        case detached, attached, error
        case fromPlayer = "from_player"
    }
}

public struct ServerPlayerCommandResult: Codable, Equatable, Sendable {
    public var player: ServerPlayer
    public var transfer: ServerPlayerTransfer?

    public init(player: ServerPlayer, transfer: ServerPlayerTransfer? = nil) {
        self.player = player
        self.transfer = transfer
    }
}

struct ServerPlayerList: Decodable {
    let players: [ServerPlayer]
}

struct ServerPlayerDeviceList: Decodable {
    let devices: [ServerPlayerDevice]
}

// MARK: - Stream events

/// A whole player, as both streams send it.
public struct ServerPlayerSnapshotEvent: Codable, Equatable, Sendable {
    public var player: ServerPlayer
    public var workerInstance: String
    public var sequence: Int

    public init(player: ServerPlayer, workerInstance: String, sequence: Int) {
        self.player = player
        self.workerInstance = workerInstance
        self.sequence = sequence
    }

    enum CodingKeys: String, CodingKey {
        case player, sequence
        case workerInstance = "worker_instance"
    }
}

/// Every player, sent first on the all-players stream.
public struct ServerPlayersEvent: Codable, Equatable, Sendable {
    public var players: [ServerPlayer]
    public var workerInstance: String
    public var sequence: Int

    public init(players: [ServerPlayer], workerInstance: String, sequence: Int) {
        self.players = players
        self.workerInstance = workerInstance
        self.sequence = sequence
    }

    enum CodingKeys: String, CodingKey {
        case players, sequence
        case workerInstance = "worker_instance"
    }
}

/// A playback position tick on one player's stream.
public struct ServerPlayerPositionEvent: Codable, Equatable, Sendable {
    public var playerID: String
    public var revision: Int
    public var currentEntryID: String?
    public var position: Double
    public var duration: Double?
    public var observedAt: String
    public var workerInstance: String
    public var sequence: Int

    public init(
        playerID: String,
        revision: Int,
        currentEntryID: String?,
        position: Double,
        duration: Double?,
        observedAt: String,
        workerInstance: String,
        sequence: Int
    ) {
        self.playerID = playerID
        self.revision = revision
        self.currentEntryID = currentEntryID
        self.position = position
        self.duration = duration
        self.observedAt = observedAt
        self.workerInstance = workerInstance
        self.sequence = sequence
    }

    enum CodingKeys: String, CodingKey {
        case revision, position, duration, sequence
        case playerID = "player_id"
        case currentEntryID = "current_entry_id"
        case observedAt = "observed_at"
        case workerInstance = "worker_instance"
    }
}

/// An event off one player's stream (`/api/players/{id}/events`).
public enum ServerPlayerStreamEvent: Equatable, Sendable {
    case snapshot(ServerPlayerSnapshotEvent)
    case position(ServerPlayerPositionEvent)

    public var workerInstance: String {
        switch self {
        case let .snapshot(event): return event.workerInstance
        case let .position(event): return event.workerInstance
        }
    }

    public var sequence: Int {
        switch self {
        case let .snapshot(event): return event.sequence
        case let .position(event): return event.sequence
        }
    }
}

/// An event off the all-players stream (`/api/players/events`).
public enum ServerPlayersStreamEvent: Equatable, Sendable {
    case players(ServerPlayersEvent)
    case snapshot(ServerPlayerSnapshotEvent)
}

private struct EventType: Decodable {
    let type: String
}

extension ServerPlayerStreamEvent {
    /// The SSE event names this stream listens to; others are skipped, as an `EventSource` would.
    static let names: Set<String> = ["snapshot", "position"]

    /// Decodes one event's data by its `type`; throws on a type this stream never sends.
    static func decode(_ data: Data) throws -> ServerPlayerStreamEvent {
        switch try APIClient.decode(EventType.self, from: data).type {
        case "snapshot": return .snapshot(try APIClient.decode(ServerPlayerSnapshotEvent.self, from: data))
        case "position": return .position(try APIClient.decode(ServerPlayerPositionEvent.self, from: data))
        case let other: throw APIError.decodingError("Unexpected player event type '\(other)'.")
        }
    }
}

extension ServerPlayersStreamEvent {
    static let names: Set<String> = ["players", "snapshot"]

    static func decode(_ data: Data) throws -> ServerPlayersStreamEvent {
        switch try APIClient.decode(EventType.self, from: data).type {
        case "players": return .players(try APIClient.decode(ServerPlayersEvent.self, from: data))
        case "snapshot": return .snapshot(try APIClient.decode(ServerPlayerSnapshotEvent.self, from: data))
        case let other: throw APIError.decodingError("Unexpected players event type '\(other)'.")
        }
    }
}
