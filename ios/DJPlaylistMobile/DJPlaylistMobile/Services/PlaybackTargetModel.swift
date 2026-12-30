import Foundation
import GroovenetAPI
import Observation

/// The phone's own player, as the playback target uses it. `AudioPlayerService` is the
/// real one; tests pass a fake.
@MainActor
protocol LocalPlayback: AnyObject {
    var currentTrack: Track? { get }
    var isPlaying: Bool { get }
    var hasNext: Bool { get }
    var queueTracks: [Track] { get }
    var currentQueueIndex: Int { get }
    /// Queued tracks that Autoplay fetched, not the person.
    var autoplayTrackIDs: Set<String> { get }
    func pause()
    func resume()
    func stop()
    func skipToNext()
    func skipToPrevious()
    func seek(to seconds: Double)
    func togglePlayback(for track: Track, serverURL: URL) async throws
    func play(tracks: [Track], startingAt startIndex: Int, serverURL: URL) async throws
    func appendPendingTracks(_ tracks: [Track], serverURL: URL, isAutoplay: Bool)
    func playNext(_ tracks: [Track], serverURL: URL)
    func skipToIndex(_ index: Int)
    func removeFromQueue(at index: Int)
    func moveInQueue(from: Int, to: Int)
    func playDownloadedTracks(_ tracks: [(Track, URL)]) throws
}

extension AudioPlayerService: LocalPlayback {}

/// Where audio plays: this iPhone, or one of the house's music servers (#1541). Ported
/// from the web's `PlaybackTargetProvider`. The mini player, Now Playing and every "play"
/// action go through it, so no view branches on the target.
///
/// - Joining from this iPhone appends its upcoming tracks (current onward, never what
///   already played) to the server's queue, pauses local playback, and clears the local
///   queue only once the server accepted them.
/// - Switching between servers carries nothing. **Play here** sends the server nothing.
/// - The choice is remembered; a remembered player the server no longer lists falls back
///   to this iPhone. A dropped stream greys the controls and never plays here by itself.
@MainActor
@Observable
final class PlaybackTargetModel {
    static let storageKey = "mobile.playbackTarget"
    /// The target that means this iPhone.
    static let local = ""
    static let lockedMessage = "Pair this iPhone before trying this action again."
    static let accessRefused = "This iPhone's pairing can't reach the music servers. Pair again in Settings."

    /// "" for this iPhone, else a server player's ID.
    private(set) var target: String
    private(set) var session: ServerPlayerSession?
    /// Paired, and the token applies to this server: players can be listed and commanded.
    private(set) var paired = false
    /// The picker's own problem: the player list, or a one-off command from Home.
    var problem: String?
    var isPickerPresented = false
    /// The row the picker opens on, when something other than the current target (Home's Join).
    var pickerPreselection: String?

    @ObservationIgnored private weak var local: LocalPlayback?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let schedule: ServerPlayerSchedule
    @ObservationIgnored private let reconnectDelay: TimeInterval
    @ObservationIgnored private let defaultFriendID: @MainActor () -> Int?
    @ObservationIgnored private(set) var transport: (any PlayersFeedTransport)?
    @ObservationIgnored private var pendingJoin: [PlayerTrackRef]?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var artworkCache: [String: URL] = [:]
    @ObservationIgnored var artworkLoader: (@MainActor (_ trackID: String, _ friendID: Int) async -> URL?)?

    private var observer: ServerPlayersObserver?

    init(
        local: LocalPlayback?,
        defaults: UserDefaults = SharedSettings.defaults,
        reconnectDelay: TimeInterval = 1.5,
        schedule: @escaping ServerPlayerSchedule = sleepingSchedule,
        defaultFriendID: @escaping @MainActor () -> Int? = { nil }
    ) {
        self.local = local
        self.defaults = defaults
        self.reconnectDelay = reconnectDelay
        self.schedule = schedule
        self.defaultFriendID = defaultFriendID
        target = defaults.string(forKey: Self.storageKey) ?? Self.local
    }

    func attach(local: LocalPlayback) { self.local = local }

    // MARK: Connection

    /// Hands the model a transport when this iPhone is paired to the configured server, or
    /// nil when it isn't. The remembered target survives either way.
    func connect(_ transport: (any PlayersFeedTransport)?) {
        generation += 1
        // A cover resolved against the previous server (or not at all) must not outlive it.
        artworkCache = [:]
        observer?.close()
        observer = nil
        closeSession()
        self.transport = transport
        paired = transport != nil
        guard let transport else { return }
        let started = generation
        let gate = PlayersAccessGate(
            transport: transport,
            afterEvent: { [weak self] in
                guard let self, started == self.generation else { return }
                self.playersChanged()
            },
            onFatal: { [weak self] in
                guard let self, started == self.generation else { return }
                self.observer?.close()
                self.problem = Self.accessRefused
            }
        )
        let observer = ServerPlayersObserver(transport: gate, reconnectDelay: reconnectDelay, schedule: schedule)
        self.observer = observer
        observer.start()
        openSession()
    }

    /// One fetch of the list, for the picker's Retry.
    func loadPlayers() async {
        guard let observer else { return }
        await observer.loadPlayers()
        problem = observer.problem
    }

    /// Every server player, preferring the newer of the list's and the session's snapshot.
    var players: [ServerPlayer] {
        var list = observer?.players ?? []
        if let held = session?.view.player {
            if let index = list.firstIndex(where: { $0.id == held.id }) {
                if held.revision >= list[index].revision { list[index] = held }
            } else {
                list.append(held)
            }
        }
        return list
    }

    var playersProblem: String? { problem ?? observer?.problem }

    private func playersChanged() {
        guard let observer, observer.connected, isRemote else { return }
        // A fresh list without the remembered player: it was removed. Back to this iPhone.
        if !observer.players.contains(where: { $0.id == target }) { playHere() }
    }

    private func openSession() {
        guard isRemote, let transport, session == nil else { return }
        let session = ServerPlayerSession(
            id: target,
            transport: transport,
            options: ServerPlayerSessionOptions(
                reconnectDelay: reconnectDelay,
                // The local queue goes only once its tracks are safely on the server.
                onJoined: { [weak self] in self?.local?.stop() },
                schedule: schedule
            )
        )
        self.session = session
        session.start()
        if let tracks = pendingJoin {
            pendingJoin = nil
            Task { await session.join(tracks) }
        }
    }

    private func closeSession() {
        session?.close()
        session = nil
    }

    private func remember(_ next: String) {
        target = next
        defaults.set(next, forKey: Self.storageKey)
    }

    // MARK: Choosing

    var isRemote: Bool { target != Self.local }

    /// What joining takes from this iPhone: the current track onward, never what already played.
    var upcomingLocalTracks: [Track] {
        guard let local, local.currentTrack != nil else { return [] }
        return upcomingTracks(playlist: local.queueTracks, currentTrackIndex: local.currentQueueIndex, hasFinishedTrack: false)
    }

    func select(_ id: String) {
        if id == Self.local { playHere() } else { join(id) }
    }

    /// Plays on a server. From this iPhone its upcoming tracks join the end of the server's
    /// queue (an idle server starts them) and local playback pauses; from another server
    /// nothing is carried over.
    func join(_ id: String) {
        guard id != Self.local, id != target else { return }
        if isRemote {
            pendingJoin = nil
        } else {
            let refs = references(upcomingLocalTracks)
            local?.pause()
            pendingJoin = refs.isEmpty ? nil : refs
        }
        closeSession()
        remember(id)
        openSession()
    }

    /// Back to this iPhone. The server is sent nothing and keeps playing its queue.
    func playHere() {
        pendingJoin = nil
        session?.playHere()
        session = nil
        remember(Self.local)
    }

    func openPicker(preselecting id: String? = nil) {
        pickerPreselection = id
        isPickerPresented = true
    }

    private func references(_ tracks: [Track]) -> [PlayerTrackRef] {
        let fallback = defaultFriendID()
        return tracks.compactMap { track in
            guard let friendID = track.friendID ?? fallback else { return nil }
            return PlayerTrackRef(trackID: track.trackID, friendID: friendID)
        }
    }

    // MARK: Remote state

    var remotePlayer: ServerPlayer? { session?.view.player }

    /// The server's name, from whichever snapshot is at hand.
    var remoteName: String {
        remotePlayer?.name ?? players.first { $0.id == target }?.name ?? target
    }

    private var remoteIndex: Int? {
        guard let player = remotePlayer else { return nil }
        return player.state.queue.firstIndex { $0.id == player.state.currentEntryID }
    }

    var remoteEntry: ServerQueueEntry? { remoteIndex.flatMap { remotePlayer?.state.queue[$0] } }

    /// False until a fresh snapshot arrives and while the stream is down: controls grey out.
    var controlsEnabled: Bool { !isRemote || (session?.view.connected ?? false) }

    /// "Connecting…" before the first snapshot, "Reconnecting…" once one was lost; nil otherwise.
    var connectionStatus: String? {
        guard isRemote, paired, let session, !session.view.connected else { return nil }
        return session.view.player == nil ? "Connecting…" : "Reconnecting…"
    }

    /// What the notice strip and dialogs show; nil on this iPhone.
    var notice: ServerNotice? {
        guard isRemote else { return nil }
        return ServerNotice.current(session: session?.view, paired: paired, name: remoteName, targetProblem: problem)
    }

    // MARK: Transport (either target)

    /// Something to show in the mini player: a local track, or the remote target itself.
    var hasPlayback: Bool { isRemote || local?.currentTrack != nil }

    var title: String {
        isRemote ? remoteEntry?.title ?? "Nothing playing" : local?.currentTrack?.displayTitle ?? ""
    }

    var artist: String {
        isRemote ? remoteEntry?.artist ?? "" : local?.currentTrack?.displayArtist ?? ""
    }

    var isPlaying: Bool {
        guard isRemote else { return local?.isPlaying ?? false }
        return [.playing, .loading].contains(remotePlayer?.state.status)
    }

    var hasNext: Bool {
        guard isRemote else { return local?.hasNext ?? false }
        guard let index = remoteIndex, let player = remotePlayer else { return false }
        return index < player.state.queue.count - 1
    }

    var hasPrevious: Bool {
        guard isRemote else { return local?.currentTrack != nil }
        return (remoteIndex ?? 0) > 0
    }

    var remotePosition: Double { remotePlayer?.state.position ?? 0 }
    var remoteDuration: Double { remotePlayer?.state.duration ?? 0 }
    /// The server's volume, 0–100.
    var remoteVolume: Double { remotePlayer?.state.volume ?? 0 }

    func togglePlayPause() {
        guard isRemote else {
            guard let local else { return }
            if local.isPlaying { local.pause() } else { local.resume() }
            return
        }
        switch remotePlayer?.state.status {
        case .playing?, .loading?: send(.pause)
        case .paused?: send(.resume())
        default: send(.play())
        }
    }

    func next() {
        if isRemote { send(.next()) } else { local?.skipToNext() }
    }

    func previous() {
        if isRemote { send(.previous()) } else { local?.skipToPrevious() }
    }

    /// Seeks; Now Playing calls it once, on release.
    func seek(to seconds: Double) {
        if isRemote { send(.seek(seconds: max(0, seconds))) } else { local?.seek(to: seconds) }
    }

    /// The server's volume, 0–100, latest wins.
    func setVolume(_ volume: Double) {
        guard isRemote else { return }
        guard let session else {
            problem = Self.lockedMessage
            return
        }
        session.setVolume(min(max(volume.rounded(), 0), 100))
    }

    private func send(_ command: ServerPlayerCommand, expectedRevision: Int? = nil) {
        guard let session else {
            problem = Self.lockedMessage
            return
        }
        Task { await session.command(command, expectedRevision: expectedRevision) }
    }

    // MARK: Play actions (either target)

    /// The queue becomes `tracks`, playing from `startIndex`: here, or as the server's whole queue.
    func play(tracks: [Track], startingAt startIndex: Int = 0, serverURL: URL) async throws {
        guard isRemote else {
            try await local?.play(tracks: tracks, startingAt: startIndex, serverURL: serverURL)
            return
        }
        let refs = references(tracks)
        guard !refs.isEmpty else { return }
        let entries = refs.map { ReplacementEntry(id: UUID().uuidString.lowercased(), trackID: $0.trackID, friendID: $0.friendID) }
        // Tracks without a library were dropped, so find the start by ID.
        let startID = tracks.indices.contains(startIndex) ? tracks[startIndex].trackID : nil
        let start = entries.firstIndex { $0.trackID == startID } ?? 0
        send(.queueReplace(QueueReplacement(entries: entries, currentEntryID: .some(entries[start].id), position: 0, play: true)))
    }

    /// A track's play button: pauses or resumes it when it is the current one, else plays it alone.
    func togglePlayback(for track: Track, serverURL: URL) async throws {
        guard isRemote else {
            try await local?.togglePlayback(for: track, serverURL: serverURL)
            return
        }
        if remoteEntry?.trackID == track.trackID {
            togglePlayPause()
        } else {
            try await play(tracks: [track], serverURL: serverURL)
        }
    }

    /// Adds to the end of the queue.
    func append(_ tracks: [Track], serverURL: URL) {
        guard isRemote else {
            local?.appendPendingTracks(tracks, serverURL: serverURL, isAutoplay: false)
            return
        }
        let refs = references(tracks)
        guard !refs.isEmpty else { return }
        send(.queueAdd(tracks: refs))
    }

    /// Plays right after the current track; on a server, at the slot after the current entry
    /// (the web's `enqueueNext`). The index depends on the snapshot, so the command is
    /// conditional on its revision: if the queue moved on, nothing is added out of place.
    func playNext(_ tracks: [Track], serverURL: URL) {
        guard isRemote else {
            local?.playNext(tracks, serverURL: serverURL)
            return
        }
        let refs = references(tracks)
        guard !refs.isEmpty else { return }
        send(.queueAdd(tracks: refs, at: (remoteIndex ?? -1) + 1), expectedRevision: remotePlayer?.revision)
    }

    /// Downloaded copies play here; on a server the same tracks play from its library.
    func playDownloaded(_ tracks: [(Track, URL)], serverURL: URL?) async throws {
        guard isRemote else {
            try local?.playDownloadedTracks(tracks)
            return
        }
        guard let serverURL else { return }
        try await play(tracks: tracks.map(\.0), serverURL: serverURL)
    }

    /// Home's play/pause for a player that may not be the target: through the session when
    /// it is, else one command with no session (the web's `HomeNowPlaying`).
    func send(_ command: ServerPlayerCommand, to id: String, name: String) {
        if id == target, session != nil { return send(command) }
        guard let transport else {
            problem = Self.lockedMessage
            return
        }
        Task {
            do {
                _ = try await transport.command(id, ServerPlayerCommandRequest(command))
            } catch {
                problem = "Couldn't reach \(name): \((error as? LocalizedError)?.errorDescription ?? "Player request failed")"
            }
        }
    }

    // MARK: Queue (either target)

    /// The queue as the sheet draws it, from this iPhone's player or the server's latest snapshot.
    var queueLayout: QueueLayout {
        if isRemote { return remotePlayer.map(QueueLayout.remote) ?? QueueLayout() }
        guard let local, local.currentTrack != nil else { return QueueLayout() }
        return .local(tracks: local.queueTracks, currentIndex: local.currentQueueIndex, autoplayIDs: local.autoplayTrackIDs)
    }

    /// Plays that row now. On a server nothing is guessed: the next snapshot shows the result.
    func playQueueRow(_ row: QueueRow) {
        if isRemote {
            send(.play(entryID: row.id), expectedRevision: remotePlayer?.revision)
        } else {
            local?.skipToIndex(row.index)
        }
    }

    /// Takes an upcoming row out of the queue. Locally only what has not played can go.
    func removeQueueRow(_ row: QueueRow) {
        if isRemote {
            send(.queueRemove(entryID: row.id), expectedRevision: remotePlayer?.revision)
        } else {
            local?.removeFromQueue(at: row.index)
        }
    }

    /// A drag within Up next: `source` and `destination` are offsets in that section, as
    /// SwiftUI's `onMove` reports them.
    func moveUpNext(from source: IndexSet, to destination: Int) {
        let rows = queueLayout.upNext
        guard let from = source.first, rows.indices.contains(from) else { return }
        let slot = min(max(destination > from ? destination - 1 : destination, 0), rows.count - 1)
        guard slot != from else { return }
        let row = rows[from]
        let index = rows[slot].index
        if isRemote {
            send(.queueMove(entryID: row.id, to: index), expectedRevision: remotePlayer?.revision)
        } else {
            local?.moveInQueue(from: row.index, to: index)
        }
    }

    /// Empties the queue: the server's, or this iPhone's.
    func clearQueue() {
        if isRemote {
            send(.queueClear, expectedRevision: remotePlayer?.revision)
        } else {
            local?.stop()
        }
    }

    // MARK: Notices

    /// Carries out a notice's button. `.pair` and the engine takeover's confirmation belong to the UI.
    func perform(_ action: ServerNotice.Action) {
        switch action {
        case .acknowledge:
            if let confirmation { confirm(confirmation) }
        case .chooseSpeaker:
            openPicker()
        case .play:
            send(.play())
        case let .takeOverEngine(revision):
            send(.engineStop(), expectedRevision: revision)
        case .pair:
            break
        }
    }

    /// What a confirm would replay right now, held by the dialog that offers it.
    var confirmation: ServerConfirmation? {
        guard let session, let acknowledgement = session.view.acknowledgement else { return nil }
        return ServerConfirmation(session: session, acknowledgement: acknowledgement)
    }

    /// The person confirmed. Works even if the dialog's dismissal cleared the session's copy
    /// first (#1712); the session still refuses a player that has moved on.
    func confirm(_ confirmation: ServerConfirmation) {
        Task { await confirmation.session.acknowledge(confirmation.acknowledgement) }
    }

    func dismiss(_ dismiss: ServerNotice.Dismiss) {
        switch dismiss {
        case .cancelAcknowledgement: session?.dismissAcknowledgement()
        case .sessionProblem: session?.dismissProblem()
        case .targetProblem: problem = nil
        }
    }

    /// Plays to another of the server's speakers; never done for the person.
    func chooseSpeaker(_ outputID: String) { send(.outputSelect(outputID: outputID)) }

    // MARK: Artwork

    /// A queue entry's cover, looked up once per track.
    func artworkURL(for entry: ServerQueueEntry) async -> URL? {
        let key = "\(entry.trackID)#\(entry.friendID)"
        if let cached = artworkCache[key] { return cached }
        let started = generation
        let url = await artworkLoader?(entry.trackID, entry.friendID)
        // A miss isn't remembered (the server may have been unreachable), and neither is an
        // answer for a server this model has since left.
        if let url, started == generation { artworkCache[key] = url }
        return url
    }
}

/// A refused command awaiting "Play anyway" / "Take over", with the session that was refused.
struct ServerConfirmation {
    let session: ServerPlayerSession
    let acknowledgement: ServerPlayerAcknowledgement
}

// MARK: - Picker text

/// The picker's words, ported from the web's `PlayOnPicker` with the issue's phrasing.
enum PlayOnText {
    static func tracks(_ count: Int) -> String { "\(count) \(count == 1 ? "track" : "tracks")" }

    static func rowDescription(_ player: ServerPlayer, isCurrent: Bool) -> String {
        if isCurrent { return "Connected · shared queue" }
        guard player.isLive else { return "Idle" }
        let current = player.state.queue.first { $0.id == player.state.currentEntryID }
        return current.map { "Live · \($0.title)" } ?? "Live"
    }

    /// What choosing `player` does, from where this iPhone is now.
    static func joinLine(_ player: ServerPlayer, isCurrent: Bool, fromLocal: Bool, upcoming: Int) -> String {
        if isCurrent { return "You're controlling this server's queue." }
        if !fromLocal { return "Switch to control this server's queue." }
        if upcoming > 0 {
            let verb = upcoming == 1 ? "joins" : "join"
            return "Your \(upcoming) upcoming \(upcoming == 1 ? "track" : "tracks") \(verb) the end of \(player.name)'s queue."
        }
        return "Join to control its queue from here."
    }

    static func idleLine(_ player: ServerPlayer, isCurrent: Bool, fromLocal: Bool, upcoming: Int) -> String {
        if fromLocal, upcoming > 0, !isCurrent {
            return "Nothing playing on \(player.name). Joining starts a session with your queue (\(tracks(upcoming)))."
        }
        return "Nothing playing on \(player.name). \(joinLine(player, isCurrent: isCurrent, fromLocal: fromLocal, upcoming: upcoming))"
    }

    static func upNext(_ player: ServerPlayer) -> Int {
        let queue = player.state.queue
        guard let index = queue.firstIndex(where: { $0.id == player.state.currentEntryID }) else { return queue.count }
        return queue.count - index - 1
    }

    static let localPreview = "Playing here never stops a server. It keeps playing its queue."

    /// The bottom button's label, or nil when the selection is unchanged and there is nothing to confirm.
    static func confirmLabel(selected: String, isCurrent: Bool, name: String?) -> String? {
        if isCurrent { return nil }
        if selected == PlaybackTargetModel.local { return "Play here" }
        return "Join \(name ?? "server")"
    }

    static func availability(_ device: ServerPlayerDevice) -> String {
        switch device.observed.availability {
        case .idle: return "Available"
        case .occupied: return device.observed.senderIdentity == "groovenet" ? "In use by Groovenet" : "In use"
        case .unknown: return "Status unknown"
        case let .other(value): return value
        }
    }
}

// MARK: - Queue layout

/// One row of the queue sheet, from a local track or a server entry.
struct QueueRow: Identifiable, Equatable {
    /// The server entry's ID, or the local track's.
    let id: String
    /// Position in the whole queue, played tracks included.
    let index: Int
    let title: String
    let artist: String
    let duration: String?
    /// The local track, for its cover and its page. Nil for a server entry.
    let track: Track?
    let entry: ServerQueueEntry?
    /// What groups rows into one album; nil when unknown (a server entry carries none).
    let albumKey: String?
}

/// The queue in the sections the sheet shows (#1502): what played, what is playing, what
/// was queued (Up next), and what Autoplay picked.
struct QueueLayout: Equatable {
    var played: [QueueRow] = []
    var current: QueueRow?
    var upNext: [QueueRow] = []
    var autoplay: [QueueRow] = []

    var isEmpty: Bool { current == nil && played.isEmpty && upNext.isEmpty && autoplay.isEmpty }
    var count: Int { played.count + (current == nil ? 0 : 1) + upNext.count + autoplay.count }

    /// Every row is one album's, so the sheet drops the repeated covers for numbers.
    var isSingleAlbum: Bool {
        let rows = played + (current.map { [$0] } ?? []) + upNext + autoplay
        guard rows.count > 1, let first = rows.first?.albumKey else { return false }
        return rows.allSatisfy { $0.albumKey == first }
    }

    static func local(tracks: [Track], currentIndex: Int, autoplayIDs: Set<String>) -> QueueLayout {
        var layout = QueueLayout()
        for (index, track) in tracks.enumerated() {
            let row = QueueRow(
                id: track.id, index: index, title: track.displayTitle, artist: track.displayArtist,
                duration: track.displayDuration, track: track, entry: nil,
                albumKey: track.releaseID ?? track.albumName
            )
            if index < currentIndex {
                layout.played.append(row)
            } else if index == currentIndex {
                layout.current = row
            } else if autoplayIDs.contains(track.id) {
                layout.autoplay.append(row)
            } else {
                layout.upNext.append(row)
            }
        }
        return layout
    }

    static func remote(_ player: ServerPlayer) -> QueueLayout {
        var layout = QueueLayout()
        let queue = player.state.queue
        // Nothing current (idle, or the current entry was removed): everything is still to play.
        let currentIndex = queue.firstIndex { $0.id == player.state.currentEntryID }
        for (index, entry) in queue.enumerated() {
            let row = QueueRow(
                id: entry.id, index: index, title: entry.title, artist: entry.artist,
                duration: nil, track: nil, entry: entry, albumKey: nil
            )
            if let currentIndex, index < currentIndex {
                layout.played.append(row)
            } else if index == currentIndex {
                layout.current = row
            } else {
                layout.upNext.append(row)
            }
        }
        return layout
    }
}
