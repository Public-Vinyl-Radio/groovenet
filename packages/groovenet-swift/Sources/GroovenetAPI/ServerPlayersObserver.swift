import Foundation
import Observation

/// Every server player, kept current off `/api/players/events`, as the web's
/// `PlaybackTargetProvider` does: the first `players` event fixes the worker
/// instance and sequence, later snapshots from that worker with a higher
/// sequence replace (or add) one player unless a newer revision is held, and a
/// lost stream reconnects for a fresh `players` event. Read-only: it never sends a command.
@available(iOS 17, macOS 14, *)
@MainActor
@Observable
public final class ServerPlayersObserver {
    public static let disconnectedMessage = "Music server updates disconnected. Reconnecting."

    public private(set) var players: [ServerPlayer] = []
    /// True from the first `players` event until the stream is lost.
    public private(set) var connected = false
    public private(set) var problem: String?

    @ObservationIgnored private let transport: any ServerPlayersTransport
    @ObservationIgnored private let reconnectDelay: TimeInterval
    @ObservationIgnored private let schedule: ServerPlayerSchedule
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var active = false
    @ObservationIgnored private var unsubscribe: ServerPlayerUnsubscribe?
    @ObservationIgnored private var cancelTimer: ServerPlayerUnsubscribe?

    public init(
        transport: any ServerPlayersTransport,
        reconnectDelay: TimeInterval = 1.5,
        schedule: @escaping ServerPlayerSchedule = sleepingSchedule
    ) {
        self.transport = transport
        self.reconnectDelay = reconnectDelay
        self.schedule = schedule
    }

    /// One fetch of the list, for a picker opened without a live stream.
    public func loadPlayers() async {
        do {
            players = try await transport.list()
            problem = nil
        } catch {
            problem = (error as? LocalizedError)?.errorDescription ?? "Server players unavailable"
        }
    }

    /// Opens the stream. Returns the closer.
    @discardableResult
    public func start() -> ServerPlayerUnsubscribe {
        active = true
        connect()
        return { [weak self] in self?.close() }
    }

    public func close() {
        active = false
        generation += 1
        cancelTimer?()
        cancelTimer = nil
        unsubscribe?()
        connected = false
    }

    private final class StreamState {
        var worker: String?
        var sequence = -1
    }

    private func connect() {
        generation += 1
        let current = generation
        let stream = StreamState()
        unsubscribe = transport.subscribeAll(
            onEvent: { [weak self] event in
                guard let self, self.active, current == self.generation else { return }
                self.receive(event, stream: stream)
            },
            onDisconnect: { [weak self] _ in
                guard let self, self.active, current == self.generation else { return }
                self.generation += 1
                self.unsubscribe?()
                self.connected = false
                self.problem = Self.disconnectedMessage
                self.cancelTimer = self.schedule(self.reconnectDelay) { [weak self] in self?.connect() }
            }
        )
    }

    private func receive(_ event: ServerPlayersStreamEvent, stream: StreamState) {
        switch event {
        case let .players(event):
            guard stream.worker == nil else { return }
            stream.worker = event.workerInstance
            stream.sequence = event.sequence
            players = event.players
            connected = true
            problem = nil
        case let .snapshot(event):
            guard event.workerInstance == stream.worker, event.sequence > stream.sequence else { return }
            stream.sequence = event.sequence
            if let index = players.firstIndex(where: { $0.id == event.player.id }) {
                if players[index].revision > event.player.revision { return }
                players[index] = event.player
            } else {
                players.append(event.player)
            }
        }
    }
}
