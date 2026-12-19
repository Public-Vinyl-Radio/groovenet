import Foundation
import GroovenetAPI
import NowPlaying
import Observation
import os

// MARK: - Seams

/// What the lock screen follows: the playback target (#1541), or a fake in tests.
@MainActor
protocol RemoteNowPlayingSource: AnyObject {
    var isRemote: Bool { get }
    var paired: Bool { get }
    var remotePlayer: ServerPlayer? { get }
    func artworkURL(for entry: ServerQueueEntry) async -> URL?
}

extension PlaybackTargetModel: RemoteNowPlayingSource {}

/// One started session, as the system's `RemoteMediaSession` offers it.
@MainActor
protocol PublishedNowPlayingSession: AnyObject {
    var id: String { get }
    func update(_ attributes: PlayerSessionAttributes) async throws
    func end() async throws
    func requestToBecomeSystemPrimary() async throws
}

/// Starts lock-screen sessions: the system in the app, a fake in tests.
@MainActor
protocol NowPlayingSessionPublishing: AnyObject {
    func sessions() async throws -> [any PublishedNowPlayingSession]
    func start(_ attributes: PlayerSessionAttributes) async throws -> any PublishedNowPlayingSession
    /// The push-to-start token, now and whenever it changes (#1550).
    func pushToStartTokens() -> AsyncStream<Data>
}

/// The system's remote media sessions (NowPlaying, iOS 27).
@MainActor
final class SystemNowPlayingPublisher: NowPlayingSessionPublishing {
    private final class Session: PublishedNowPlayingSession {
        let session: RemoteMediaSession<PlayerSessionAttributes>
        init(_ session: RemoteMediaSession<PlayerSessionAttributes>) { self.session = session }
        var id: String { session.id }
        func update(_ attributes: PlayerSessionAttributes) async throws { try await session.update(attributes) }
        func end() async throws { try await session.end() }
        func requestToBecomeSystemPrimary() async throws { try await session.requestToBecomeSystemPrimary() }
    }

    func sessions() async throws -> [any PublishedNowPlayingSession] {
        try await RemoteMediaSession<PlayerSessionAttributes>.sessions().map { Session($0) }
    }

    func start(_ attributes: PlayerSessionAttributes) async throws -> any PublishedNowPlayingSession {
        Session(try await RemoteMediaSession.start(attributes: attributes))
    }

    func pushToStartTokens() -> AsyncStream<Data> {
        AsyncStream { continuation in
            let task = Task { @MainActor in
                if let token = RemoteMediaSession<PlayerSessionAttributes>.pushToStartToken { continuation.yield(token) }
                for await token in RemoteMediaSession<PlayerSessionAttributes>.pushToStartTokenUpdates {
                    continuation.yield(token)
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

// MARK: - Model

/// Puts the remote player on the lock screen and in Control Center (#1542). In remote mode it
/// starts one session per player once a snapshot arrives, updates it when the snapshot
/// changes (never for the position moving on: the system extrapolates), and ends it on
/// **Play here**, when the player stops, or on unpairing. A dropped stream keeps the card:
/// the server keeps playing. The extension sends the card's controls to the player itself.
///
/// While the app is suspended the server's pushes keep the card current (#1550); this model
/// registers the push-to-start token for them, and deletes this iPhone's tokens on Play here.
@MainActor
@Observable
final class RemoteNowPlayingModel {
    /// The session on the lock screen, by its attributes; nil when there is none.
    private(set) var published: PlayerSessionAttributes?
    /// Why the lock screen's controls can't work here, for Now Playing to show.
    private(set) var reachabilityProblem: String?
    /// The last failure talking to the system, for the log and tests.
    private(set) var lastError: String?

    @ObservationIgnored private weak var source: (any RemoteNowPlayingSource)?
    @ObservationIgnored private let publisher: any NowPlayingSessionPublishing
    @ObservationIgnored private let serverURL: @MainActor () -> URL?
    @ObservationIgnored private let isForeground: @MainActor () -> Bool
    @ObservationIgnored private let tokens: any NowPlayingPushTokenSink
    @ObservationIgnored private var session: (any PublishedNowPlayingSession)?
    @ObservationIgnored private var adopted = false
    @ObservationIgnored private var syncing = false
    @ObservationIgnored private var needsSync = false
    @ObservationIgnored private var observing = false
    @ObservationIgnored private var tokenTask: Task<Void, Never>?
    /// The latest push-to-start token, reported while this iPhone follows a house player.
    @ObservationIgnored private var startToken: Data?
    /// Whether the server has this iPhone's push tokens; nil before the first reconcile.
    @ObservationIgnored private var followingRemote: Bool?
    @ObservationIgnored private var artworkURLs: [String: URL] = [:]
    @ObservationIgnored private var artworkLookups: Set<String> = []
    /// Downloads a cover and leaves a small copy for the extension (it can't decode a full-size one).
    @ObservationIgnored private let prepareCover: @Sendable (URL) async -> Void
    /// How many tracks past the current one get their cover ready, for skips from the lock screen.
    static let coversAhead = 3

    init(
        source: any RemoteNowPlayingSource,
        publisher: any NowPlayingSessionPublishing,
        serverURL: @escaping @MainActor () -> URL?,
        isForeground: @escaping @MainActor () -> Bool,
        tokens: any NowPlayingPushTokenSink = NoopPushTokenSink(),
        prepareCover: @escaping @Sendable (URL) async -> Void = { _ in }
    ) {
        self.prepareCover = prepareCover
        self.source = source
        self.publisher = publisher
        self.serverURL = serverURL
        self.isForeground = isForeground
        self.tokens = tokens
    }

    /// Follows the source from now on, and reports the push-to-start token while remote.
    func start() {
        guard !observing else { return }
        observing = true
        observe()
        let stream = publisher.pushToStartTokens()
        tokenTask = Task { [weak self] in
            for await token in stream { await self?.startTokenChanged(token) }
        }
        sync()
    }

    private func startTokenChanged(_ token: Data) async {
        startToken = token
        if followingRemote == true { await tokens.pushToStartTokenChanged(token) }
    }

    /// The server pushes to this iPhone only while it follows a house player (#1550): the
    /// start token goes up when it starts following one, and every token goes on Play here.
    private func updatePushTokens() async {
        let following = source.map { $0.isRemote && $0.paired } ?? false
        guard following != followingRemote else { return }
        let before = followingRemote
        followingRemote = following
        if following {
            if let startToken { await tokens.pushToStartTokenChanged(startToken) }
        } else if before == true {
            await tokens.unregisterAll()
        }
    }

    func stop() {
        observing = false
        tokenTask?.cancel()
        tokenTask = nil
    }

    /// Back in the foreground: ask for the lock screen again (only a foreground app may),
    /// and catch up on what changed while suspended.
    func appBecameActive() {
        if let session { Task { await requestPrimary(session) } }
        sync()
    }

    private func observe() {
        guard observing, let source else { return }
        withObservationTracking {
            _ = source.isRemote
            _ = source.paired
            _ = source.remotePlayer
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, self.observing else { return }
                self.observe()
                self.sync()
            }
        }
    }

    // MARK: Reconciling

    /// The session the lock screen should show now; nil for none.
    var desired: PlayerSessionAttributes? {
        guard let source, source.isRemote, source.paired, let server = serverURL(),
              let player = source.remotePlayer else { return nil }
        let current = player.state.queue.first { $0.id == player.state.currentEntryID }
        let artwork = current.flatMap { artworkURLs[Self.artworkKey($0, server: server)] }
        return PlayerSessionAttributes(player: player, serverURL: server, artworkURL: artwork)
    }

    /// Brings the system in line with `desired`, one step at a time: calls overlap otherwise.
    func sync() {
        needsSync = true
        guard !syncing else { return }
        syncing = true
        Task {
            while needsSync {
                needsSync = false
                await reconcile()
            }
            syncing = false
        }
    }

    private func reconcile() async {
        await updatePushTokens()
        reachabilityProblem = serverURL().flatMap { source?.isRemote == true ? LockScreenReachability.problem(for: $0) : nil }
        let wanted = desired
        if !adopted {
            adopted = true
            await adoptExisting(wanting: wanted?.id)
        }
        guard let wanted else { return await end() }
        if let session, session.id != wanted.id { await end() }
        if let session {
            // An adopted session's state is unknown: it always gets the current one.
            if let published, !wanted.differsFromProgress(of: published) { return }
            do {
                try await session.update(wanted)
                self.published = wanted
            } catch {
                record(error)
            }
        } else {
            do {
                let started = try await publisher.start(wanted)
                session = started
                published = wanted
                await requestPrimary(started)
            } catch {
                record(error)
            }
        }
        loadArtwork(for: wanted)
    }

    /// Sessions a previous run of the app left: keep the one for the current player, end the rest.
    private func adoptExisting(wanting id: String?) async {
        do {
            for existing in try await publisher.sessions() {
                if existing.id == id, session == nil {
                    session = existing
                    // Unknown state: the next reconcile sends the current one.
                    published = nil
                } else {
                    try? await existing.end()
                }
            }
        } catch {
            record(error)
        }
    }

    private func end() async {
        guard let session else { return }
        self.session = nil
        published = nil
        do {
            try await session.end()
        } catch {
            record(error)
        }
    }

    private func requestPrimary(_ session: any PublishedNowPlayingSession) async {
        guard isForeground() else { return }
        do {
            try await session.requestToBecomeSystemPrimary()
        } catch {
            // Only a request: the system may keep another source on the lock screen.
            record(error)
        }
    }

    private func record(_ error: Error) {
        lastError = String(describing: error)
        lockScreenLog.error("lock-screen session: \(String(describing: error), privacy: .public)")
    }

    // MARK: Artwork

    /// Per server: the same track resolves to another URL after re-pairing with a different one.
    private static func artworkKey(_ entry: ServerQueueEntry, server: URL) -> String {
        "\(server.absoluteString)|\(entry.trackID)#\(entry.friendID)"
    }

    /// Looks up the current cover once per track, prepares it for the extension, then updates the
    /// card with it. The next few tracks' covers are prepared too: a skip from the lock screen
    /// happens with the app suspended.
    private func loadArtwork(for attributes: PlayerSessionAttributes) {
        guard let source, let player = source.remotePlayer,
              let server = URL(string: attributes.serverURL),
              let current = player.state.queue.firstIndex(where: { $0.id == attributes.entryID }) else { return }
        let queue = player.state.queue
        let wanted = queue[current ... min(current + Self.coversAhead, queue.count - 1)].map { ($0, Self.artworkKey($0, server: server)) }
        for (offset, (entry, key)) in wanted.enumerated() {
            let isCurrent = offset == 0
            if isCurrent, attributes.artworkURL != nil {
                if let known = attributes.artworkURL.flatMap(URL.init(string:)) { Task { await prepareCover(known) } }
                continue
            }
            guard !artworkLookups.contains(key) else { continue }
            artworkLookups.insert(key)
            Task {
                guard let url = await source.artworkURL(for: entry) else { return }
                await prepareCover(url)
                artworkURLs[key] = url
                if isCurrent { sync() }
            }
        }
    }
}
