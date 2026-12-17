import Foundation
import GroovenetAPI
import Observation

/// What the players API needs from a transport here: the all-players stream for the
/// cards, and one player's stream for position ticks.
typealias PlayersFeedTransport = ServerPlayersTransport & ServerPlayerTransport

/// The order this device saw players change in, as a counter per player: a revision that
/// moved takes the next tick, first sight counts as oldest (0). Mirrors the web's
/// `useUpdateOrder` in `HomeNowPlaying.tsx`.
struct PlayerUpdateOrder {
    private var tick = 0
    private var seen: [String: (revision: Int, at: Int)] = [:]

    mutating func update(_ players: [ServerPlayer]) {
        var next: [String: (revision: Int, at: Int)] = [:]
        for player in players {
            let at: Int
            if let last = seen[player.id] {
                if last.revision == player.revision {
                    at = last.at
                } else {
                    tick += 1
                    at = tick
                }
            } else {
                at = 0
            }
            next[player.id] = (player.revision, at)
        }
        seen = next
    }

    func at(_ id: String) -> Int { seen[id]?.at ?? 0 }
}

/// "Playing in Lounge": the house players that are live, read-only. The stream runs only
/// while Home is on screen and the app is in the foreground, and a fresh one starts each
/// time, so a return from the background refreshes (#1540).
@MainActor
@Observable
final class PlayingElsewhereModel {
    struct Progress: Equatable {
        var position: Double
        var duration: Double?

        /// 0...1, or nil while the length is unknown.
        var fraction: Double? {
            guard let duration, duration > 0 else { return nil }
            return min(max(position / duration, 0), 1)
        }
    }

    struct Card: Identifiable, Equatable {
        var id: String
        var playerName: String
        var status: ServerPlayerStatus
        var title: String
        var artist: String
        var artworkURL: URL?
        var progress: Progress?
    }

    typealias ArtworkLoader = @MainActor (_ trackID: String, _ friendID: Int) async -> URL?

    private(set) var cards: [Card] = []
    /// The server said no players here for this token (disabled, 401 or 403): nothing shows.
    private(set) var unavailable = false

    /// Whether this device may ask at all: paired, and the token fits the server.
    var isEligible = false { didSet { reconcile() } }
    var isVisible = false { didSet { reconcile() } }
    var isForeground = true { didSet { reconcile() } }

    @ObservationIgnored private let transport: any PlayersFeedTransport
    @ObservationIgnored private let artworkLoader: ArtworkLoader
    @ObservationIgnored private let reconnectDelay: TimeInterval
    @ObservationIgnored private let schedule: ServerPlayerSchedule
    @ObservationIgnored private var observer: ServerPlayersObserver?
    @ObservationIgnored private var order = PlayerUpdateOrder()
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var positions: [String: PositionStream] = [:]
    @ObservationIgnored private var progress: [String: TrackedProgress] = [:]
    @ObservationIgnored private var artwork: [String: URL?] = [:]
    @ObservationIgnored private var artworkTasks: [String: Task<Void, Never>] = [:]

    private struct TrackedProgress {
        var revision: Int
        var entryID: String
        var value: Progress
    }

    /// One player's position stream: its worker and the last sequence taken from it.
    private final class PositionStream {
        var unsubscribe: ServerPlayerUnsubscribe?
        var worker: String?
        var sequence = -1
    }

    init(
        transport: any PlayersFeedTransport,
        reconnectDelay: TimeInterval = 1.5,
        schedule: @escaping ServerPlayerSchedule = sleepingSchedule,
        artworkLoader: @escaping ArtworkLoader
    ) {
        self.transport = transport
        self.reconnectDelay = reconnectDelay
        self.schedule = schedule
        self.artworkLoader = artworkLoader
    }

    var isStreaming: Bool { observer != nil }

    private var shouldStream: Bool { isEligible && isVisible && isForeground && !unavailable }

    private func reconcile() {
        if shouldStream, observer == nil {
            start()
        } else if !shouldStream, observer != nil {
            stop()
        }
        // Becoming ineligible forgets a refusal, so a fresh pairing tries again.
        if !isEligible || !isVisible || !isForeground { unavailable = false }
    }

    private func start() {
        generation += 1
        let started = generation
        let gate = FatalGate(transport: transport) { [weak self] in
            guard let self, started == self.generation else { return }
            self.unavailable = true
            self.stop()
        }
        let observer = ServerPlayersObserver(transport: gate, reconnectDelay: reconnectDelay, schedule: schedule)
        self.observer = observer
        order = PlayerUpdateOrder()
        observer.start()
        track(observer)
    }

    private func stop() {
        generation += 1
        observer?.close()
        observer = nil
        for stream in positions.values { stream.unsubscribe?() }
        positions = [:]
        progress = [:]
        for task in artworkTasks.values { task.cancel() }
        artworkTasks = [:]
        cards = []
    }

    private func track(_ observer: ServerPlayersObserver) {
        let current = generation
        withObservationTracking {
            _ = observer.players
        } onChange: { [weak self] in
            Task { @MainActor in
                guard let self, current == self.generation, self.observer === observer else { return }
                self.refresh(observer.players)
                self.track(observer)
            }
        }
    }

    // MARK: Choosing and ordering

    /// Live players with something current, most recently changed first; the server's order breaks ties.
    static func liveCards(_ players: [ServerPlayer], order: PlayerUpdateOrder) -> [ServerPlayer] {
        players.enumerated()
            .filter { _, player in
                player.isLive && player.state.queue.contains { $0.id == player.state.currentEntryID }
            }
            .sorted { lhs, rhs in
                let (l, r) = (order.at(lhs.element.id), order.at(rhs.element.id))
                return l == r ? lhs.offset < rhs.offset : l > r
            }
            .map(\.element)
    }

    private func refresh(_ players: [ServerPlayer]) {
        order.update(players)
        let live = Self.liveCards(players, order: order)
        let ids = Set(live.map(\.id))
        for id in positions.keys where !ids.contains(id) {
            positions[id]?.unsubscribe?()
            positions[id] = nil
            progress[id] = nil
        }
        for player in live {
            syncProgress(player)
            if positions[player.id] == nil { followPosition(of: player.id) }
            loadArtwork(for: player)
        }
        rebuild(live)
    }

    private func entry(of player: ServerPlayer) -> ServerQueueEntry? {
        player.state.queue.first { $0.id == player.state.currentEntryID }
    }

    private func rebuild(_ live: [ServerPlayer]) {
        cards = live.compactMap { player in
            guard let entry = entry(of: player) else { return nil }
            return Card(
                id: player.id,
                playerName: player.name,
                status: player.state.status,
                title: entry.title,
                artist: entry.artist,
                artworkURL: artwork[Self.key(entry.trackID, entry.friendID)] ?? nil,
                progress: progress[player.id]?.value
            )
        }
    }

    private static func key(_ trackID: String, _ friendID: Int) -> String { "\(trackID)#\(friendID)" }

    // MARK: Progress

    /// A newer snapshot or another track starts the line from the snapshot's own position.
    private func syncProgress(_ player: ServerPlayer) {
        guard let entryID = player.state.currentEntryID else { return }
        if let tracked = progress[player.id], tracked.entryID == entryID, tracked.revision >= player.revision { return }
        progress[player.id] = TrackedProgress(
            revision: player.revision,
            entryID: entryID,
            value: Progress(position: player.state.position, duration: player.state.duration)
        )
    }

    private func followPosition(of id: String) {
        let stream = PositionStream()
        positions[id] = stream
        let current = generation
        stream.unsubscribe = transport.subscribe(
            id,
            onEvent: { [weak self] event in
                guard let self, current == self.generation else { return }
                self.receive(event, from: id, stream: stream)
            },
            // A dropped tick stream just stops the line; the next snapshot or return reconnects it.
            onDisconnect: { [weak self] _ in
                guard let self, current == self.generation, self.positions[id] === stream else { return }
                self.positions[id] = nil
            }
        )
    }

    private func receive(_ event: ServerPlayerStreamEvent, from id: String, stream: PositionStream) {
        switch event {
        case let .snapshot(snapshot):
            guard stream.worker == nil || snapshot.workerInstance == stream.worker,
                  snapshot.sequence > stream.sequence else { return }
            stream.worker = snapshot.workerInstance
            stream.sequence = snapshot.sequence
            guard let observer, snapshot.player.id == id,
                  let held = observer.players.first(where: { $0.id == id }),
                  held.revision <= snapshot.player.revision else { return }
            if let entryID = snapshot.player.state.currentEntryID {
                progress[id] = TrackedProgress(
                    revision: snapshot.player.revision,
                    entryID: entryID,
                    value: Progress(position: snapshot.player.state.position, duration: snapshot.player.state.duration)
                )
            }
        case let .position(tick):
            guard tick.workerInstance == stream.worker, tick.sequence > stream.sequence,
                  var tracked = progress[id], tracked.entryID == tick.currentEntryID,
                  tick.revision >= tracked.revision else { return }
            stream.sequence = tick.sequence
            tracked.value = Progress(position: tick.position, duration: tick.duration ?? tracked.value.duration)
            progress[id] = tracked
        }
        if let observer { rebuild(Self.liveCards(observer.players, order: order)) }
    }

    // MARK: Artwork

    private func loadArtwork(for player: ServerPlayer) {
        guard let entry = entry(of: player) else { return }
        let key = Self.key(entry.trackID, entry.friendID)
        guard artwork[key] == nil, artworkTasks[key] == nil else { return }
        let current = generation
        artworkTasks[key] = Task { [weak self, artworkLoader] in
            let url = await artworkLoader(entry.trackID, entry.friendID)
            guard let self, current == self.generation, !Task.isCancelled else { return }
            self.artworkTasks[key] = nil
            self.artwork[key] = .some(url)
            if let observer = self.observer { self.rebuild(Self.liveCards(observer.players, order: self.order)) }
        }
    }
}

/// Wraps the transport so a refusal that means "no players for you" ends the stream for
/// good instead of letting the observer retry it forever.
@MainActor
private final class FatalGate: ServerPlayersTransport {
    nonisolated private let inner: any ServerPlayersTransport
    private let onFatal: @MainActor () -> Void

    init(transport: any ServerPlayersTransport, onFatal: @escaping @MainActor () -> Void) {
        inner = transport
        self.onFatal = onFatal
    }

    nonisolated func list() async throws -> [ServerPlayer] { try await inner.list() }

    func subscribeAll(
        onEvent: @escaping @MainActor (ServerPlayersStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        inner.subscribeAll(onEvent: onEvent) { [onFatal] error in
            if Self.isFatal(error) {
                onFatal()
            } else {
                onDisconnect(error)
            }
        }
    }

    static func isFatal(_ error: Error?) -> Bool {
        guard let error = error as? ServerPlayerAPIError else { return false }
        return error.status == 401 || error.status == 403 || error.code == "PLAYERS_DISABLED"
    }
}

extension PlayingElsewhereModel {
    /// The app's own wiring: the players API with the paired token, covers from the track record.
    static func live(client: APIClient) -> PlayingElsewhereModel {
        let url = client.baseURL
        let players = ServerPlayerClient(api: client, token: { APICredentials.provider?(url) })
        return PlayingElsewhereModel(transport: players) { trackID, friendID in
            let track = try? await client.fetchTrackDetail(trackID: trackID, friendID: friendID)
            return track?.albumArtURL(relativeTo: url)
        }
    }
}
