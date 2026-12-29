import Foundation
import Observation

// A server player session: one observer of a named server player, ported from
// `packages/groovenet-client/src/serverPlayerSession.ts`. The transport is
// injected, so tests drive it with scripted events.

/// Runs `action` after `delay` seconds unless the returned cancel runs first.
public typealias ServerPlayerSchedule = @MainActor (
    _ delay: TimeInterval,
    _ action: @escaping @MainActor () -> Void
) -> ServerPlayerUnsubscribe

/// The default schedule: a main-actor task that sleeps.
@MainActor
public func sleepingSchedule(_ delay: TimeInterval, _ action: @escaping @MainActor () -> Void) -> ServerPlayerUnsubscribe {
    let task = Task { @MainActor in
        try? await Task.sleep(nanoseconds: UInt64(max(0, delay) * 1_000_000_000))
        if !Task.isCancelled { action() }
    }
    return { task.cancel() }
}

/// A connecting command the server refused until someone confirms it.
public struct ServerPlayerAcknowledgement: Equatable, Sendable {
    public var command: ServerPlayerCommand
    /// AVAILABILITY_UNKNOWN ("Play anyway") or SPEAKER_OCCUPIED ("Take over").
    public var code: String
    /// The player revision the refusal answered; a newer one voids the confirm.
    public var revision: Int
    /// The revision the replay is conditional on, when the original was.
    public var expectedRevision: Int?

    public init(command: ServerPlayerCommand, code: String, revision: Int, expectedRevision: Int? = nil) {
        self.command = command
        self.code = code
        self.revision = revision
        self.expectedRevision = expectedRevision
    }
}

/// Everything a UI shows about one server player.
public struct ServerPlayerSessionView: Equatable, Sendable {
    public var player: ServerPlayer?
    public var devices: [ServerPlayerDevice] = []
    /// False until a fresh snapshot arrives, and while reconnecting.
    public var connected = false
    public var busy = false
    public var pending: PendingPlayerCommand?
    public var problem: String?
    public var acknowledgement: ServerPlayerAcknowledgement?

    public init() {}
}

public enum ServerPlayerSessionError: LocalizedError, Equatable, Sendable {
    case closed

    public var errorDescription: String? { "Server player session is closed." }
}

public struct ServerPlayerSessionOptions {
    /// Wait before reconnecting for a fresh snapshot.
    public var reconnectDelay: TimeInterval
    /// Called after a join commits, including after speaker acknowledgement.
    public var onJoined: (@MainActor () -> Void)?
    /// The problem shown while reconnecting; receives whatever ended the stream.
    public var disconnectMessage: (@MainActor (Error?) -> String)?
    /// Called each time the stream is lost, after the view shows the problem.
    public var onDisconnect: (@MainActor (Error?) -> Void)?
    /// Fetch the outputs with every snapshot and command. Callers that never show them turn this off.
    public var devices: Bool
    public var schedule: ServerPlayerSchedule
    public var now: @MainActor () -> Date

    public init(
        reconnectDelay: TimeInterval = 1.5,
        onJoined: (@MainActor () -> Void)? = nil,
        disconnectMessage: (@MainActor (Error?) -> String)? = nil,
        onDisconnect: (@MainActor (Error?) -> Void)? = nil,
        devices: Bool = true,
        schedule: @escaping ServerPlayerSchedule = sleepingSchedule,
        now: @escaping @MainActor () -> Date = Date.init
    ) {
        self.reconnectDelay = reconnectDelay
        self.onJoined = onJoined
        self.disconnectMessage = disconnectMessage
        self.onDisconnect = onDisconnect
        self.devices = devices
        self.schedule = schedule
        self.now = now
    }
}

/// The text of a failed request, as the web shows it.
func playerProblemMessage(_ error: Error) -> String {
    (error as? LocalizedError)?.errorDescription ?? "Player request failed"
}

/// Owns remote observations only. Closing it never sends an audio command.
@available(iOS 17, macOS 14, *)
@MainActor
@Observable
public final class ServerPlayerSession {
    public static let connectionLost = "Connection lost. Reconnecting for fresh state; server audio continues."

    public let id: String
    public private(set) var view = ServerPlayerSessionView()

    @ObservationIgnored private let transport: any ServerPlayerTransport
    @ObservationIgnored private let options: ServerPlayerSessionOptions
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var unsubscribe: ServerPlayerUnsubscribe?
    @ObservationIgnored private var cancelTimer: ServerPlayerUnsubscribe?
    @ObservationIgnored private var closed = false
    @ObservationIgnored private var worker: String?
    @ObservationIgnored private var sequence = -1
    @ObservationIgnored private var reconnecting = false
    @ObservationIgnored private var waiters: [CheckedContinuation<Bool, Never>] = []
    @ObservationIgnored private var pendingVolume: Double?

    public init(id: String, transport: any ServerPlayerTransport, options: ServerPlayerSessionOptions = .init()) {
        self.id = id
        self.transport = transport
        self.options = options
    }

    private func update(_ change: (inout ServerPlayerSessionView) -> Void) {
        change(&view)
        if view.connected, view.player != nil, !waiters.isEmpty { settle(true) }
    }

    private func settle(_ ready: Bool) {
        let waiting = waiters
        waiters = []
        waiting.forEach { $0.resume(returning: ready) }
    }

    /// Resolves once a fresh snapshot arrives, or false if the session closes first.
    public func ready() async -> Bool {
        if closed { return false }
        if view.connected, view.player != nil { return true }
        return await withCheckedContinuation { waiters.append($0) }
    }

    /// Opens the stream, marking the session disconnected until its first snapshot. `close()` ends it.
    public func start() {
        update {
            $0.connected = false
            $0.busy = false
        }
        observe()
    }

    /// Opens the stream and leaves the current view as it is until a snapshot replaces it.
    public func observe() {
        closed = false
        connect()
    }

    /// Ends the stream and any pending reconnect, and fences replies still in flight.
    public func close() {
        closed = true
        generation += 1
        unsubscribe?()
        cancelTimer?()
        cancelTimer = nil
        settle(false)
    }

    /// Back to this device: the server keeps its queue and audio, and no command is sent.
    public func playHere() {
        close()
    }

    private func isCurrent(_ generation: Int) -> Bool {
        !closed && generation == self.generation
    }

    private final class StreamState {
        var first = true
    }

    private func connect() {
        generation += 1
        let generation = self.generation
        unsubscribe?()
        let stream = StreamState()
        unsubscribe = transport.subscribe(
            id,
            onEvent: { [weak self] event in self?.receive(event, stream: stream, generation: generation) },
            onDisconnect: { [weak self] reason in self?.disconnected(reason, generation: generation) }
        )
    }

    private func disconnected(_ reason: Error?, generation: Int) {
        guard isCurrent(generation) else { return }
        self.generation += 1
        reconnecting = true
        unsubscribe?()
        let problem = options.disconnectMessage?(reason) ?? Self.connectionLost
        update {
            $0.connected = false
            $0.busy = false
            $0.acknowledgement = nil
            $0.problem = problem
        }
        cancelTimer = options.schedule(options.reconnectDelay) { [weak self] in self?.connect() }
        options.onDisconnect?(reason)
    }

    private func receive(_ event: ServerPlayerStreamEvent, stream: StreamState, generation: Int) {
        guard isCurrent(generation) else { return }
        if stream.first {
            guard case let .snapshot(snapshot) = event, snapshot.player.id == id else { return }
            if worker != snapshot.workerInstance { update { $0.player = nil } }
            worker = snapshot.workerInstance
            sequence = -1
            stream.first = false
        }
        guard event.workerInstance == worker, event.sequence > sequence else { return }
        sequence = event.sequence
        let player = view.player
        switch event {
        case let .snapshot(snapshot):
            if snapshot.player.id != id { return }
            if let player, snapshot.player.revision < player.revision { return }
            let clearProblem = reconnecting
            update {
                $0.player = snapshot.player
                $0.connected = true
                if clearProblem { $0.problem = nil }
            }
            reconnecting = false
            Task { await refreshDevices(generation) }
        case let .position(position):
            guard var player,
                  position.playerID == id,
                  position.revision == player.revision,
                  position.currentEntryID == player.state.currentEntryID else { return }
            player.state.position = position.position
            player.state.duration = position.duration
            update { $0.player = player }
        }
    }

    private func refreshDevices(_ generation: Int) async {
        guard options.devices else { return }
        do {
            let devices = try await transport.devices(id)
            if isCurrent(generation) { update { $0.devices = devices } }
        } catch {
            if isCurrent(generation) { update { $0.problem = "Outputs unavailable: \(playerProblemMessage(error))" } }
        }
    }

    /// Fetches the player and its outputs, keeping whichever revision is newer.
    public func refresh() async {
        let generation = self.generation
        do {
            let player = try await transport.get(id)
            if isCurrent(generation), view.player.map({ player.revision >= $0.revision }) ?? true {
                update { $0.player = player }
            }
            await refreshDevices(generation)
        } catch {
            if isCurrent(generation) { update { $0.problem = "Refresh failed: \(playerProblemMessage(error))" } }
        }
    }

    /// One fetch of the player that counts as proof of connection, for callers
    /// without a stream. Throws on failure; a stale response never replaces a newer one.
    @discardableResult
    public func load() async throws -> ServerPlayer {
        let player = try await transport.get(id)
        if closed { throw ServerPlayerSessionError.closed }
        if let held = view.player, held.revision > player.revision {
            update { $0.connected = true }
            return held
        }
        update {
            $0.player = player
            $0.connected = true
        }
        return player
    }

    /// Cancels a confirm; the rejection that raised it goes with it.
    public func dismissAcknowledgement() {
        update {
            $0.acknowledgement = nil
            $0.problem = nil
        }
    }

    public func dismissProblem() {
        update { $0.problem = nil }
    }

    /// Appends and starts an idle server in one serialized command. True once
    /// the server accepted the tracks: only then may the caller clear its own queue.
    @discardableResult
    public func join(_ tracks: [PlayerTrackRef]) async -> Bool {
        guard !tracks.isEmpty, await ready() else { return false }
        return await command(.sessionJoin(tracks: tracks)) != nil
    }

    /// Latest-wins volume: a change made while a command is in flight is sent when it finishes.
    public func setVolume(_ volume: Double) {
        pendingVolume = volume
        flushVolume()
    }

    private func flushVolume() {
        guard let volume = pendingVolume, !view.busy, view.connected, !closed else { return }
        pendingVolume = nil
        guard volume != view.player?.state.volume, let sending = begin(.volume(volume), expectedRevision: nil) else { return }
        Task { _ = await finish(sending) }
    }

    /// Replays the confirmed command with `allow_unknown` or `takeover`, unless the player moved on.
    /// Pass the value the person was shown when the confirming UI may clear it first (a
    /// SwiftUI dialog closes through the same binding as Cancel).
    public func acknowledge(_ confirmed: ServerPlayerAcknowledgement? = nil) async {
        guard let acknowledgement = confirmed ?? view.acknowledgement else { return }
        guard view.player?.revision == acknowledgement.revision else {
            update {
                $0.acknowledgement = nil
                $0.problem = "Player changed while awaiting acknowledgement. Review its output and repeat the action."
            }
            return
        }
        await command(
            acknowledgement.command.acknowledged(code: acknowledgement.code),
            expectedRevision: acknowledgement.expectedRevision
        )
    }

    /// Sends the command and applies its result when it is not older than what is held. Nil when the session moved on first.
    private func exchange(_ command: ServerPlayerCommand, expectedRevision: Int?) async throws -> ServerPlayerCommandResult? {
        let generation = self.generation
        let result = try await transport.command(id, ServerPlayerCommandRequest(command, expectedRevision: expectedRevision))
        if closed || generation != self.generation { return nil }
        if view.player.map({ result.player.revision >= $0.revision }) ?? true {
            update { $0.player = result.player }
        }
        if command.type == .sessionJoin { options.onJoined?() }
        return result
    }

    private struct Sending {
        let command: ServerPlayerCommand
        let expectedRevision: Int?
        let generation: Int
        let revision: Int
    }

    /// The synchronous half of `command`: the checks and the busy lock, taken
    /// before anything else on the main actor can send.
    private func begin(_ command: ServerPlayerCommand, expectedRevision: Int?) -> Sending? {
        guard view.connected, let player = view.player, !closed else {
            update { $0.problem = "Wait for a fresh server snapshot before trying the action again." }
            return nil
        }
        if view.busy {
            let message = pendingMessage(view.pending, now: options.now())
            update { $0.problem = message }
            return nil
        }
        let since = options.now()
        update {
            $0.busy = true
            $0.pending = PendingPlayerCommand(type: command.type, since: since)
            $0.problem = nil
            $0.acknowledgement = nil
        }
        return Sending(command: command, expectedRevision: expectedRevision, generation: generation, revision: player.revision)
    }

    private func finish(_ sending: Sending) async -> ServerPlayer? {
        let command = sending.command
        defer {
            if isCurrent(sending.generation) {
                update {
                    $0.busy = false
                    $0.pending = nil
                }
                flushVolume()
            }
        }
        do {
            guard let result = try await exchange(command, expectedRevision: sending.expectedRevision) else { return nil }
            if let transfer = result.transfer {
                var playWanted = false
                if case let .outputTransfer(_, _, _, play, _) = command { playWanted = play == true }
                if transfer.error != nil || (transfer.detached && playWanted && !transfer.attached) {
                    let reason = transfer.error?.message ?? "Playback did not attach."
                    update {
                        $0.problem = "Transfer partially completed: source detached=\(transfer.detached), destination attached=\(transfer.attached). \(reason) Review both players before another action."
                    }
                }
            }
            Task { await refreshDevices(sending.generation) }
            return result.player
        } catch {
            if !isCurrent(sending.generation) { return nil }
            let message = playerProblemMessage(error)
            update { $0.problem = message }
            await refresh()
            // Offered only after the refresh, so there is no await between here and the
            // busy lock's release: a confirm is never refused as still busy.
            if isCurrent(sending.generation), let code = (error as? ServerPlayerAPIError)?.code,
               code == ServerPlayerErrorCode.availabilityUnknown || code == ServerPlayerErrorCode.speakerOccupied,
               command.connects {
                let expected = sending.expectedRevision == nil && command.type != .sessionJoin
                    ? nil
                    : (sending.expectedRevision ?? sending.revision)
                update {
                    $0.acknowledgement = ServerPlayerAcknowledgement(
                        command: command,
                        code: code,
                        revision: sending.revision,
                        expectedRevision: expected
                    )
                }
            }
            return nil
        }
    }

    /// Sends one command and reports trouble as a `problem` on the view; never
    /// throws and never replays. Nil when nothing came of it.
    @discardableResult
    public func command(_ command: ServerPlayerCommand, expectedRevision: Int? = nil) async -> ServerPlayer? {
        guard let sending = begin(command, expectedRevision: expectedRevision) else { return nil }
        return await finish(sending)
    }

    /// Like `command`, for callers that report failures themselves: it throws what
    /// went wrong (after a fresh `load`, marking the session disconnected if that
    /// fails too) and returns the whole result, transfer outcome included.
    /// The caller owns the connected and busy checks.
    public func execute(_ command: ServerPlayerCommand, expectedRevision: Int) async throws -> ServerPlayerCommandResult {
        let generation = self.generation
        let since = options.now()
        update {
            $0.busy = true
            $0.pending = PendingPlayerCommand(type: command.type, since: since)
        }
        defer {
            if generation == self.generation {
                update {
                    $0.busy = false
                    $0.pending = nil
                }
            }
        }
        do {
            guard let result = try await exchange(command, expectedRevision: expectedRevision) else {
                throw ServerPlayerSessionError.closed
            }
            return result
        } catch {
            // Commands are never replayed, including ambiguous transport failures.
            do {
                try await load()
            } catch {
                update { $0.connected = false }
            }
            throw error
        }
    }
}
