import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

// Translations of the web's PlaybackTargetProvider, ServerNotice and PlayOnPicker tests,
// against a fake transport. Nothing here reaches a real player.

/// One fake for both the all-players stream and one player's session.
@MainActor
private final class FakePlayers: PlayersFeedTransport {
    var all: (@MainActor (ServerPlayersStreamEvent) -> Void)?
    var allDisconnect: (@MainActor (Error?) -> Void)?
    var streams: [String: @MainActor (ServerPlayerStreamEvent) -> Void] = [:]
    var streamDisconnects: [String: @MainActor (Error?) -> Void] = [:]
    private(set) var unsubscribed: [String] = []
    private(set) var commands: [(id: String, request: ServerPlayerCommandRequest)] = []
    /// Players the fake answers with; commands answer with the player at the next revision.
    var players: [String: ServerPlayer] = [:]
    var failures: [Error] = []
    var listResult: Result<[ServerPlayer], Error> = .success([])
    /// When set, commands wait until `release()`.
    var hold = false
    private var held: [CheckedContinuation<Void, Never>] = []

    nonisolated func list() async throws -> [ServerPlayer] { try await MainActor.run { try listResult.get() } }

    nonisolated func get(_ id: String) async throws -> ServerPlayer {
        try await MainActor.run {
            guard let player = players[id] else { throw ServerPlayerAPIError(status: 404, message: "Not found") }
            return player
        }
    }

    nonisolated func devices(_: String) async throws -> [ServerPlayerDevice] { [] }

    nonisolated func command(_ id: String, _ request: ServerPlayerCommandRequest) async throws -> ServerPlayerCommandResult {
        try await respond(id, request)
    }

    private func respond(_ id: String, _ request: ServerPlayerCommandRequest) async throws -> ServerPlayerCommandResult {
        commands.append((id, request))
        if hold { await withCheckedContinuation { held.append($0) } }
        if !failures.isEmpty { throw failures.removeFirst() }
        var player = players[id] ?? makePlayer(id)
        player.revision += 1
        players[id] = player
        return ServerPlayerCommandResult(player: player)
    }

    func release() {
        hold = false
        let waiting = held
        held = []
        waiting.forEach { $0.resume() }
    }

    func subscribe(
        _ id: String,
        onEvent: @escaping @MainActor (ServerPlayerStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        streams[id] = onEvent
        streamDisconnects[id] = onDisconnect
        return { [weak self] in self?.unsubscribed.append(id) }
    }

    func subscribeAll(
        onEvent: @escaping @MainActor (ServerPlayersStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        all = onEvent
        allDisconnect = onDisconnect
        return {}
    }

    var commandTypes: [ServerPlayerCommandType] { commands.map(\.request.command.type) }
}

@MainActor
private final class FakeLocal: LocalPlayback {
    var currentTrack: Track?
    var isPlaying = false
    var hasNext = false
    var queueTracks: [Track] = []
    var currentQueueIndex = 0
    var autoplayTrackIDs: Set<String> = []
    private(set) var log: [String] = []

    func pause() { log.append("pause") }
    func resume() { log.append("resume") }
    func stop() {
        log.append("stop")
        currentTrack = nil
        queueTracks = []
    }
    func skipToNext() { log.append("next") }
    func skipToPrevious() { log.append("previous") }
    func seek(to seconds: Double) { log.append("seek \(Int(seconds))") }
    func togglePlayback(for track: Track, serverURL _: URL) async throws { log.append("toggle \(track.trackID)") }
    func play(tracks: [Track], startingAt startIndex: Int, serverURL _: URL) async throws {
        log.append("play \(tracks.map(\.trackID).joined(separator: ",")) @\(startIndex)")
    }
    func appendPendingTracks(_ tracks: [Track], serverURL _: URL, isAutoplay _: Bool) {
        log.append("append \(tracks.map(\.trackID).joined(separator: ","))")
    }
    func playNext(_ tracks: [Track], serverURL _: URL) { log.append("next-up \(tracks.map(\.trackID).joined(separator: ","))") }
    func skipToIndex(_ index: Int) { log.append("skip \(index)") }
    func removeFromQueue(at index: Int) { log.append("remove \(index)") }
    func moveInQueue(from: Int, to: Int) { log.append("move \(from)->\(to)") }
    func playDownloadedTracks(_ tracks: [(Track, URL)]) throws { log.append("downloaded \(tracks.count)") }
}

/// Fake timers: `schedule` queues, `advance` fires what falls due.
@MainActor
private final class Clock {
    private var timers: [(id: Int, action: @MainActor () -> Void)] = []
    private var next = 0

    var schedule: ServerPlayerSchedule {
        { [unowned self] _, action in
            next += 1
            let id = next
            timers.append((id, action))
            return { [weak self] in self?.timers.removeAll { $0.id == id } }
        }
    }

    func fire() {
        let due = timers
        timers = []
        due.forEach { $0.action() }
    }
}

private let worker = "w1"
private let server = URL(string: "https://groovenet.test")!

private func track(_ id: String, friend: Int? = 1) -> Track {
    Track(
        trackID: id, friendID: friend, releaseID: nil, position: nil, title: "Title \(id)", artist: "Artist",
        albumName: nil, physicalIdentifier: nil, duration: nil, albumThumbnailURL: nil, localAudioURL: nil,
        bpm: nil, embedding: nil
    )
}

private func makePlayer(
    _ id: String,
    status: ServerPlayerStatus = .playing,
    revision: Int = 1,
    queue: [String] = ["e1", "e2", "e3"],
    current: String? = "e1",
    error: ServerPlayerErrorState? = nil
) -> ServerPlayer {
    ServerPlayer(
        id: id, name: id.capitalized, engineID: "primary", availabilityPolicy: "ask", revision: revision,
        assignedOutput: nil,
        state: ServerPlayerState(
            queue: queue.map { ServerQueueEntry(id: $0, trackID: "t-\($0)", friendID: 1, title: "Song \($0)", artist: "Band") },
            currentEntryID: current, status: status, position: 30, duration: 200, volume: 40,
            desiredOutput: "speaker", checkpoint: false, error: error
        )
    )
}

@MainActor
private func settle() async {
    for _ in 0 ..< 60 { await Task.yield() }
}

@MainActor
final class PlaybackTargetModelTests: XCTestCase {
    private var players = FakePlayers()
    private var local = FakeLocal()
    private var clock = Clock()
    private var defaults: UserDefaults!
    private var suite = ""

    override func setUp() async throws {
        suite = "PlaybackTargetTests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
        players = FakePlayers()
        local = FakeLocal()
        clock = Clock()
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suite)
    }

    private func make(connected: Bool = true, defaultFriend: Int? = nil) -> PlaybackTargetModel {
        let model = PlaybackTargetModel(local: local, defaults: defaults, schedule: clock.schedule, defaultFriendID: { defaultFriend })
        if connected { model.connect(players) }
        return model
    }

    private func list(_ list: [ServerPlayer], sequence: Int = 1) async {
        players.all?(.players(ServerPlayersEvent(players: list, workerInstance: worker, sequence: sequence)))
        await settle()
    }

    private func snapshot(_ player: ServerPlayer, sequence: Int = 1) async {
        players.players[player.id] = player
        players.streams[player.id]?(.snapshot(ServerPlayerSnapshotEvent(player: player, workerInstance: worker, sequence: sequence)))
        await settle()
    }

    /// A local queue of four with the second playing: the first already played.
    private func localQueue() {
        local.queueTracks = [track("a"), track("b"), track("c"), track("d")]
        local.currentQueueIndex = 1
        local.currentTrack = local.queueTracks[1]
        local.isPlaying = true
    }

    // MARK: Join and Play here

    func testJoinAppendsUpcomingTracksPausesThenClearsOnlyOnceAccepted() async throws {
        localQueue()
        let model = make()
        players.hold = true
        model.join("lounge")
        XCTAssertEqual(local.log, ["pause"], "local pauses at once")
        XCTAssertEqual(model.target, "lounge")
        await snapshot(makePlayer("lounge", status: .stopped, current: nil))

        let join = try XCTUnwrap(players.commands.first)
        XCTAssertEqual(join.id, "lounge")
        XCTAssertEqual(
            join.request.command,
            .sessionJoin(tracks: ["b", "c", "d"].map { PlayerTrackRef(trackID: $0, friendID: 1) }),
            "the current track onward, never what already played"
        )
        XCTAssertEqual(local.log, ["pause"], "the local queue stays until the server accepted it")

        players.release()
        await settle()
        XCTAssertEqual(local.log, ["pause", "stop"])
    }

    func testRefusedJoinKeepsTheLocalQueueUntilTakeOver() async throws {
        localQueue()
        let model = make()
        players.failures = [ServerPlayerAPIError(status: 409, code: ServerPlayerErrorCode.speakerOccupied, message: "SPEAKER_OCCUPIED")]
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        await settle()

        XCTAssertEqual(local.log, ["pause"])
        let notice = try XCTUnwrap(model.notice)
        XCTAssertEqual(notice.tone, .confirm)
        XCTAssertEqual(notice.text, "Speaker in use by another sender.")
        XCTAssertEqual(notice.actionLabel, "Take over")
        XCTAssertEqual(notice.dismissLabel, "Cancel")

        model.perform(.acknowledge)
        await settle()
        guard case let .sessionJoin(_, connect) = players.commands.last?.request.command else {
            return XCTFail("expected the join replayed")
        }
        XCTAssertEqual(connect.takeover, true)
        XCTAssertEqual(local.log, ["pause", "stop"])
    }

    func testCancellingTheConfirmSendsNothingMore() async {
        localQueue()
        let model = make()
        players.failures = [ServerPlayerAPIError(status: 409, code: ServerPlayerErrorCode.availabilityUnknown, message: "AVAILABILITY_UNKNOWN")]
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        await settle()
        XCTAssertEqual(model.notice?.actionLabel, "Play anyway")
        XCTAssertEqual(model.notice?.text, "Speaker status unknown. Playing may interrupt another sender.")

        model.dismiss(.cancelAcknowledgement)
        await settle()
        XCTAssertNil(model.notice)
        XCTAssertEqual(players.commands.count, 1)
        XCTAssertEqual(local.log, ["pause"])
    }

    /// SwiftUI closes the dialog on a confirm tap too, through the same setter as Cancel
    /// (#1712). Its order against the button's action is not documented.
    func testConfirmThenCloseStillReplaysOnce() async throws {
        let model = await refusedPlay()
        model.perform(.acknowledge)
        model.dismiss(.cancelAcknowledgement)
        await settle()
        XCTAssertEqual(players.commands.count, 2, "the refused command, replayed once")
        XCTAssertEqual(players.commands.last?.request.command, .resume(connect: ConnectOptions(allowUnknown: true)))
        XCTAssertNil(model.notice)
    }

    func testCloseThenConfirmStillReplaysOnce() async throws {
        let model = await refusedPlay()
        let shown = try XCTUnwrap(model.confirmation)
        model.dismiss(.cancelAcknowledgement)
        model.confirm(shown)
        await settle()
        XCTAssertEqual(players.commands.count, 2)
        XCTAssertEqual(players.commands.last?.request.command, .resume(connect: ConnectOptions(allowUnknown: true)))
        XCTAssertNil(model.notice)
    }

    func testCancelSendsNothingAndClearsTheConfirmation() async {
        let model = await refusedPlay()
        // Cancel's action and the dialog's setter both dismiss.
        model.dismiss(.cancelAcknowledgement)
        model.dismiss(.cancelAcknowledgement)
        await settle()
        XCTAssertNil(model.confirmation)
        XCTAssertNil(model.notice)
        XCTAssertEqual(players.commands.count, 1)
    }

    func testAShownConfirmationNeverReplaysAgainstAMovedOnPlayer() async throws {
        let model = await refusedPlay()
        let shown = try XCTUnwrap(model.confirmation)
        await snapshot(makePlayer("lounge", status: .paused, revision: 4), sequence: 2)
        model.confirm(shown)
        await settle()
        XCTAssertEqual(players.commands.count, 1)
        XCTAssertNotNil(model.session?.view.problem)
    }

    private func refusedPlay() async -> PlaybackTargetModel {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge", status: .paused))
        players.failures = [ServerPlayerAPIError(status: 409, code: ServerPlayerErrorCode.availabilityUnknown, message: "AVAILABILITY_UNKNOWN")]
        model.togglePlayPause()
        await settle()
        return model
    }

    func testJoinWithNothingQueuedSendsNoJoin() async {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        XCTAssertTrue(players.commands.isEmpty)
        XCTAssertEqual(local.log, ["pause"])
    }

    func testSwitchingServersCarriesNothing() async {
        localQueue()
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        let sent = players.commands.count
        local.currentTrack = track("z")
        local.queueTracks = [track("z")]
        local.currentQueueIndex = 0

        model.join("studio")
        await snapshot(makePlayer("studio"))
        XCTAssertEqual(players.commands.count, sent, "nothing is joined onto the second server")
        XCTAssertEqual(players.unsubscribed, ["lounge"])
        XCTAssertEqual(model.target, "studio")
        XCTAssertEqual(local.log.filter { $0 == "pause" }.count, 1)
    }

    func testPlayHereSendsTheServerNothing() async {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        model.playHere()
        await settle()

        XCTAssertTrue(players.commands.isEmpty)
        XCTAssertEqual(model.target, PlaybackTargetModel.local)
        XCTAssertNil(model.session)
        XCTAssertEqual(players.unsubscribed, ["lounge"])
        XCTAssertFalse(local.log.contains("resume"), "local playback is not started for the person")
        XCTAssertEqual(defaults.string(forKey: PlaybackTargetModel.storageKey), "")
    }

    func testJoiningTheCurrentTargetOrLocalIsIgnored() {
        let model = make()
        model.join(PlaybackTargetModel.local)
        XCTAssertFalse(model.isRemote)
        model.select("lounge")
        model.select("lounge")
        XCTAssertEqual(local.log, ["pause"])
        model.select(PlaybackTargetModel.local)
        XCTAssertFalse(model.isRemote)
    }

    func testTracksWithoutALibraryUseTheDefaultOrAreDropped() async throws {
        local.queueTracks = [track("a", friend: nil), track("b", friend: 3)]
        local.currentTrack = local.queueTracks[0]
        let model = make(defaultFriend: 7)
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        XCTAssertEqual(
            players.commands.first?.request.command,
            .sessionJoin(tracks: [PlayerTrackRef(trackID: "a", friendID: 7), PlayerTrackRef(trackID: "b", friendID: 3)])
        )

        let other = FakeLocal()
        other.queueTracks = [track("x", friend: nil)]
        other.currentTrack = other.queueTracks[0]
        let unpaired = PlaybackTargetModel(local: other, defaults: defaults, schedule: clock.schedule)
        unpaired.connect(players)
        unpaired.join("studio")
        await snapshot(makePlayer("studio"))
        XCTAssertFalse(players.commands.contains { $0.id == "studio" }, "nothing to join without a library")
    }

    func testJoinBeforePairingWaitsForTheSession() async {
        localQueue()
        let model = make(connected: false)
        model.join("lounge")
        XCTAssertNil(model.session)
        XCTAssertEqual(model.notice?.action, .pair)
        XCTAssertEqual(model.notice?.text, "Pair this iPhone to control lounge. It keeps playing meanwhile.", "no list yet: the ID")

        model.connect(players)
        await snapshot(makePlayer("lounge"))
        XCTAssertEqual(players.commands.first?.request.command.type, .sessionJoin)
    }

    // MARK: Remembered target

    func testTheChoiceIsRememberedAcrossLaunches() async {
        let model = make()
        model.join("lounge")
        let relaunched = PlaybackTargetModel(local: local, defaults: defaults, schedule: clock.schedule)
        XCTAssertEqual(relaunched.target, "lounge")
        relaunched.connect(players)
        XCTAssertNotNil(relaunched.session, "the remembered player is observed, never joined")
        await snapshot(makePlayer("lounge"))
        XCTAssertTrue(players.commands.isEmpty)
    }

    func testARememberedPlayerThatIsGoneFallsBackToThisIPhone() async {
        defaults.set("attic", forKey: PlaybackTargetModel.storageKey)
        let model = make()
        XCTAssertTrue(model.isRemote, "kept until a fresh list says otherwise")
        await list([makePlayer("lounge")])
        XCTAssertFalse(model.isRemote)
        XCTAssertEqual(defaults.string(forKey: PlaybackTargetModel.storageKey), "")
        XCTAssertTrue(players.commands.isEmpty)
    }

    func testARememberedPlayerStillListedIsKept() async {
        defaults.set("lounge", forKey: PlaybackTargetModel.storageKey)
        let model = make()
        await list([makePlayer("lounge"), makePlayer("studio")])
        XCTAssertEqual(model.target, "lounge")
        XCTAssertEqual(model.players.map(\.id), ["lounge", "studio"])
    }

    func testTheSessionsNewerSnapshotWinsInTheList() async {
        defaults.set("lounge", forKey: PlaybackTargetModel.storageKey)
        let model = make()
        await list([makePlayer("lounge", revision: 1)])
        await snapshot(makePlayer("lounge", status: .paused, revision: 5))
        XCTAssertEqual(model.players.first?.revision, 5)

        defaults.set("ghost", forKey: PlaybackTargetModel.storageKey)
        let other = make()
        await snapshot(makePlayer("ghost", revision: 2))
        XCTAssertTrue(other.players.contains { $0.id == "ghost" }, "the session's player shows before the list has it")
    }

    func testRefusedAccessStopsTheListWithAProblem() async {
        let model = make()
        players.allDisconnect?(ServerPlayerAPIError(status: 401, message: "Unauthorized"))
        await settle()
        XCTAssertEqual(model.playersProblem, PlaybackTargetModel.accessRefused)
        clock.fire()
    }

    func testLoadPlayersReportsAFailure() async {
        let model = make()
        players.listResult = .failure(ServerPlayerAPIError(status: 500, message: "Down"))
        await model.loadPlayers()
        XCTAssertEqual(model.playersProblem, "Down")
        players.listResult = .success([makePlayer("lounge")])
        await model.loadPlayers()
        XCTAssertNil(model.playersProblem)
        XCTAssertEqual(model.players.map(\.id), ["lounge"])

        let unpaired = make(connected: false)
        await unpaired.loadPlayers()
        XCTAssertNil(unpaired.playersProblem)
    }

    // MARK: Remote mode

    func testRemoteStateReadsTheServer() async {
        let model = make()
        model.join("lounge")
        XCTAssertEqual(model.connectionStatus, "Connecting…")
        XCTAssertFalse(model.controlsEnabled)
        XCTAssertTrue(model.hasPlayback)
        XCTAssertEqual(model.title, "Nothing playing")
        await snapshot(makePlayer("lounge", current: "e2"))

        XCTAssertNil(model.connectionStatus)
        XCTAssertTrue(model.controlsEnabled)
        XCTAssertEqual(model.remoteName, "Lounge")
        XCTAssertEqual(model.title, "Song e2")
        XCTAssertEqual(model.artist, "Band")
        XCTAssertTrue(model.isPlaying)
        XCTAssertTrue(model.hasNext)
        XCTAssertTrue(model.hasPrevious)
        XCTAssertEqual(model.remotePosition, 30)
        XCTAssertEqual(model.remoteDuration, 200)
        XCTAssertEqual(model.remoteVolume, 40)

        await snapshot(makePlayer("lounge", revision: 2, current: "e3"), sequence: 2)
        XCTAssertFalse(model.hasNext)
    }

    func testDroppedStreamGreysControlsAndNeverPlaysHere() async {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        players.streamDisconnects["lounge"]?(ServerPlayerStreamError.ended)
        await settle()

        XCTAssertFalse(model.controlsEnabled)
        XCTAssertEqual(model.connectionStatus, "Reconnecting…")
        XCTAssertTrue(model.isRemote)
        XCTAssertEqual(local.log, ["pause"], "nothing starts on the phone")
        XCTAssertEqual(model.notice?.text, ServerPlayerSession.connectionLost)

        clock.fire()
        await snapshot(makePlayer("lounge", revision: 2), sequence: 1)
        XCTAssertTrue(model.controlsEnabled)
        XCTAssertNil(model.notice)
    }

    func testTransportSendsServerCommands() async {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge", status: .playing))

        model.togglePlayPause()
        await settle()
        await snapshot(makePlayer("lounge", status: .paused, revision: 3), sequence: 2)
        model.togglePlayPause()
        await settle()
        await snapshot(makePlayer("lounge", status: .stopped, revision: 5), sequence: 3)
        model.togglePlayPause()
        await settle()
        model.next()
        await settle()
        model.previous()
        await settle()
        model.seek(to: 42)
        await settle()
        model.setVolume(64.4)
        await settle()

        XCTAssertEqual(players.commands.map(\.request.command), [
            .pause, .resume(), .play(), .next(), .previous(), .seek(seconds: 42), .volume(64),
        ])
        XCTAssertTrue(local.log == ["pause"], "the phone's player is never touched")
    }

    func testPlayActionsGoToTheServer() async throws {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge"))

        try await model.play(tracks: [track("a"), track("b", friend: nil), track("c")], startingAt: 2, serverURL: server)
        await settle()
        guard case let .queueReplace(replacement) = players.commands.last?.request.command else {
            return XCTFail("expected a queue replacement")
        }
        XCTAssertEqual(replacement.entries.map(\.trackID), ["a", "c"])
        XCTAssertEqual(replacement.currentEntryID, .some(replacement.entries[1].id))
        XCTAssertEqual(replacement.play, true)
        XCTAssertEqual(replacement.position, 0)

        model.append([track("d")], serverURL: server)
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .queueAdd(tracks: [PlayerTrackRef(trackID: "d", friendID: 1)]))

        // The current entry's track toggles; another plays alone.
        await snapshot(makePlayer("lounge", status: .playing, revision: 10), sequence: 2)
        try await model.togglePlayback(for: track("t-e1"), serverURL: server)
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .pause)
        try await model.togglePlayback(for: track("solo"), serverURL: server)
        await settle()
        guard case let .queueReplace(single) = players.commands.last?.request.command else {
            return XCTFail("expected a single-track replacement")
        }
        XCTAssertEqual(single.entries.map(\.trackID), ["solo"])

        try await model.playDownloaded([(track("off"), URL(fileURLWithPath: "/tmp/off.m4a"))], serverURL: server)
        await settle()
        guard case let .queueReplace(offline) = players.commands.last?.request.command else {
            return XCTFail("expected downloaded tracks played from the server's library")
        }
        XCTAssertEqual(offline.entries.map(\.trackID), ["off"])
        let count = players.commands.count
        try await model.playDownloaded([(track("off"), URL(fileURLWithPath: "/tmp/off.m4a"))], serverURL: nil)
        try await model.play(tracks: [track("x", friend: nil)], serverURL: server)
        model.append([track("x", friend: nil)], serverURL: server)
        await settle()
        XCTAssertEqual(players.commands.count, count, "nothing to send")
        XCTAssertEqual(local.log, ["pause"])
    }

    func testLocalTargetDrivesThePhone() async throws {
        localQueue()
        local.hasNext = true
        let model = make()
        XCTAssertEqual(model.title, "Title b")
        XCTAssertEqual(model.artist, "Artist")
        XCTAssertTrue(model.isPlaying)
        XCTAssertTrue(model.hasNext)
        XCTAssertTrue(model.hasPrevious)
        XCTAssertTrue(model.controlsEnabled)
        XCTAssertNil(model.notice)
        XCTAssertNil(model.connectionStatus)

        model.togglePlayPause()
        local.isPlaying = false
        model.togglePlayPause()
        model.next()
        model.previous()
        model.seek(to: 12)
        model.setVolume(10)
        try await model.play(tracks: [track("a")], startingAt: 0, serverURL: server)
        try await model.togglePlayback(for: track("a"), serverURL: server)
        model.append([track("b")], serverURL: server)
        try await model.playDownloaded([(track("c"), URL(fileURLWithPath: "/tmp/c.m4a"))], serverURL: nil)
        XCTAssertEqual(local.log, ["pause", "resume", "next", "previous", "seek 12", "play a @0", "toggle a", "append b", "downloaded 1"])
        XCTAssertTrue(players.commands.isEmpty)
    }

    func testUpcomingLocalTracks() {
        let model = make()
        XCTAssertTrue(model.upcomingLocalTracks.isEmpty)
        localQueue()
        XCTAssertEqual(model.upcomingLocalTracks.map(\.trackID), ["b", "c", "d"])
        local.currentTrack = nil
        XCTAssertTrue(model.upcomingLocalTracks.isEmpty, "nothing current: nothing joins")
    }

    func testCommandsWhileUnpairedReportLocked() async throws {
        defaults.set("lounge", forKey: PlaybackTargetModel.storageKey)
        let model = make(connected: false)
        model.togglePlayPause()
        XCTAssertEqual(model.problem, PlaybackTargetModel.lockedMessage)
        model.problem = nil
        model.setVolume(20)
        XCTAssertEqual(model.problem, PlaybackTargetModel.lockedMessage)
        model.problem = nil
        model.send(.pause, to: "studio", name: "Studio")
        XCTAssertEqual(model.problem, PlaybackTargetModel.lockedMessage)
        XCTAssertEqual(model.notice?.action, .pair, "pairing outranks the problem")
    }

    // MARK: Notices and Home

    func testNoticeActionsReachTheSession() async {
        let model = make()
        model.join("lounge")
        let lost = ServerPlayerErrorState(
            code: "OUTPUT_LOST", message: "Lost the speaker.",
            output: LostOutput(id: "kitchen", name: "Kitchen", lostAt: "2026-12-16T10:00:00Z", reason: "output_lost", detail: nil)
        )
        await snapshot(makePlayer("lounge", error: lost))
        XCTAssertEqual(model.notice?.action, .chooseSpeaker)
        model.perform(.chooseSpeaker)
        XCTAssertTrue(model.isPickerPresented)
        XCTAssertTrue(players.commands.isEmpty, "choosing never switches for the person")

        model.chooseSpeaker("den")
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .outputSelect(outputID: "den"))

        model.perform(.play)
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .play())

        model.perform(.takeOverEngine(revision: 9))
        await settle()
        XCTAssertEqual(players.commands.last?.request, ServerPlayerCommandRequest(.engineStop(), expectedRevision: 9))

        model.perform(.pair)
        model.perform(.acknowledge)
        await settle()

        players.failures = [ServerPlayerAPIError(status: 500, message: "Boom")]
        model.next()
        await settle()
        XCTAssertEqual(model.session?.view.problem, "Boom")
        model.dismiss(.sessionProblem)
        XCTAssertNil(model.session?.view.problem)
        model.problem = "List failed"
        model.dismiss(.targetProblem)
        XCTAssertNil(model.problem)
    }

    func testHomeCommandsGoThroughTheSessionOrOnce() async {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge"))
        model.send(.pause, to: "lounge", name: "Lounge")
        await settle()
        XCTAssertEqual(players.commands.last?.id, "lounge")

        model.send(.resume(), to: "studio", name: "Studio")
        await settle()
        XCTAssertEqual(players.commands.last?.id, "studio")
        XCTAssertEqual(model.session?.id, "lounge", "the target is unchanged")

        players.failures = [ServerPlayerAPIError(status: 503, message: "Worker down")]
        model.send(.pause, to: "studio", name: "Studio")
        await settle()
        XCTAssertEqual(model.problem, "Couldn't reach Studio: Worker down")
    }

    func testOpenPickerPreselects() {
        let model = make()
        model.openPicker(preselecting: "lounge")
        XCTAssertTrue(model.isPickerPresented)
        XCTAssertEqual(model.pickerPreselection, "lounge")
    }

    func testArtworkIsLookedUpOncePerTrack() async {
        let model = make()
        var lookups = 0
        model.artworkLoader = { trackID, _ in
            lookups += 1
            return URL(string: "https://x.test/\(trackID).jpg")
        }
        let entry = ServerQueueEntry(id: "e1", trackID: "t1", friendID: 1, title: "T", artist: "A")
        let first = await model.artworkURL(for: entry)
        let second = await model.artworkURL(for: entry)
        XCTAssertEqual(first, URL(string: "https://x.test/t1.jpg"))
        XCTAssertEqual(second, first)
        XCTAssertEqual(lookups, 1)
    }
}

// MARK: - Notice precedence (ServerNotice.test.tsx)

@MainActor
final class ServerNoticeTests: XCTestCase {
    private func view(
        player: ServerPlayer? = makePlayer("lounge"),
        ack: String? = nil,
        problem: String? = nil,
        busy: Bool = false,
        connected: Bool = true
    ) -> ServerPlayerSessionView {
        var view = ServerPlayerSessionView()
        view.player = player
        view.connected = connected
        view.busy = busy
        view.problem = problem
        if let ack {
            view.acknowledgement = ServerPlayerAcknowledgement(command: .play(), code: ack, revision: 1)
        }
        return view
    }

    private let lost = ServerPlayerErrorState(
        code: "OUTPUT_LOST", message: "Lost the speaker.",
        output: LostOutput(id: "kitchen", name: "Kitchen", lostAt: "2026-12-16T10:00:00Z", reason: "output_lost", detail: "gone")
    )

    func testAConfirmOutranksEverything() {
        let notice = ServerNotice.current(
            session: view(player: makePlayer("lounge", error: lost), ack: ServerPlayerErrorCode.speakerOccupied, problem: "x", busy: true),
            paired: false, name: "Lounge", targetProblem: "y"
        )
        XCTAssertEqual(notice?.tone, .confirm)
        XCTAssertEqual(notice?.actionLabel, "Take over")
        XCTAssertEqual(notice?.actionDisabled, true)
        XCTAssertEqual(notice?.dismiss, .cancelAcknowledgement)
    }

    func testUnpairedComesNext() {
        let notice = ServerNotice.current(session: view(player: makePlayer("lounge", error: lost)), paired: false, name: "Lounge", targetProblem: nil)
        XCTAssertEqual(notice?.text, "Pair this iPhone to control Lounge. It keeps playing meanwhile.")
        XCTAssertEqual(notice?.action, .pair)
        XCTAssertEqual(ServerNotice.current(session: nil, paired: false, name: "Lounge", targetProblem: nil)?.action, .pair)
    }

    func testLostSpeakerOffersChooseSpeakerNeverSwitches() throws {
        let notice = try XCTUnwrap(ServerNotice.current(
            session: view(player: makePlayer("lounge", error: lost), problem: "later"),
            paired: true, name: "Lounge", targetProblem: nil
        ))
        XCTAssertEqual(notice.tone, .error)
        XCTAssertEqual(notice.text, "Playback error: Lost the speaker.")
        XCTAssertEqual(notice.action, .chooseSpeaker)
        XCTAssertEqual(notice.actionLabel, "Choose speaker")
        XCTAssertTrue(notice.detail?.hasPrefix("Kitchen · lost ") == true)
        XCTAssertTrue(notice.detail?.hasSuffix(" · gone") == true)
        XCTAssertNil(notice.dismiss, "a state the server holds can't be dismissed")
    }

    func testABackSpeakerOffersPlay() {
        var back = lost
        back.output?.backAt = "2026-12-16T10:05:00Z"
        let notice = ServerNotice.current(session: view(player: makePlayer("lounge", error: back), connected: false), paired: true, name: "Lounge", targetProblem: nil)
        XCTAssertEqual(notice?.tone, .info)
        XCTAssertEqual(notice?.text, "Lost the speaker.")
        XCTAssertEqual(notice?.actionLabel, "Play")
        XCTAssertEqual(notice?.action, .play)
        XCTAssertEqual(notice?.actionDisabled, true, "disabled while reconnecting")
    }

    func testDeviceBusyOffersAConfirmedEngineTakeover() {
        let busy = ServerPlayerErrorState(code: "DEVICE_BUSY", message: "Engine busy")
        let notice = ServerNotice.current(session: view(player: makePlayer("lounge", revision: 4, error: busy)), paired: true, name: "Lounge", targetProblem: nil)
        XCTAssertEqual(notice?.text, "Playback error: Engine busy")
        XCTAssertEqual(notice?.actionLabel, "Stop engine and take over")
        XCTAssertEqual(notice?.action, .takeOverEngine(revision: 4))
        XCTAssertEqual(notice?.actionDisabled, false)
        XCTAssertEqual(
            ServerNotice.takeOverMessage(player: "Lounge", engine: "primary"),
            "Something else is playing or paused on Lounge / primary. Stop it and play this queue?"
        )
    }

    func testOtherPlayerErrorsHaveNoAction() {
        let other = ServerPlayerErrorState(code: "DECODE", message: "Bad file")
        let notice = ServerNotice.current(session: view(player: makePlayer("lounge", error: other)), paired: true, name: "Lounge", targetProblem: nil)
        XCTAssertEqual(notice?.text, "Playback error: Bad file")
        XCTAssertNil(notice?.action)
    }

    func testThenTheFailedRequestThenThePickersProblem() {
        let request = ServerNotice.current(session: view(problem: "Seek failed"), paired: true, name: "Lounge", targetProblem: "List failed")
        XCTAssertEqual(request?.text, "Seek failed")
        XCTAssertEqual(request?.dismiss, .sessionProblem)
        let picker = ServerNotice.current(session: view(), paired: true, name: "Lounge", targetProblem: "List failed")
        XCTAssertEqual(picker?.text, "List failed")
        XCTAssertEqual(picker?.dismiss, .targetProblem)
        XCTAssertNil(ServerNotice.current(session: view(), paired: true, name: "Lounge", targetProblem: nil))
    }
}

// MARK: - Picker text (PlayOnPicker.test.tsx)

final class PlayOnTextTests: XCTestCase {
    func testRowDescriptions() {
        XCTAssertEqual(PlayOnText.rowDescription(makePlayer("lounge"), isCurrent: true), "Connected · shared queue")
        XCTAssertEqual(PlayOnText.rowDescription(makePlayer("lounge"), isCurrent: false), "Live · Song e1")
        XCTAssertEqual(PlayOnText.rowDescription(makePlayer("lounge", status: .paused, current: "gone"), isCurrent: false), "Live")
        XCTAssertEqual(PlayOnText.rowDescription(makePlayer("studio", status: .stopped), isCurrent: false), "Idle")
    }

    func testJoinLines() {
        let lounge = makePlayer("lounge")
        XCTAssertEqual(PlayOnText.joinLine(lounge, isCurrent: true, fromLocal: true, upcoming: 6), "You're controlling this server's queue.")
        XCTAssertEqual(PlayOnText.joinLine(lounge, isCurrent: false, fromLocal: false, upcoming: 6), "Switch to control this server's queue.")
        XCTAssertEqual(PlayOnText.joinLine(lounge, isCurrent: false, fromLocal: true, upcoming: 6), "Your 6 upcoming tracks join the end of Lounge's queue.")
        XCTAssertEqual(PlayOnText.joinLine(lounge, isCurrent: false, fromLocal: true, upcoming: 1), "Your 1 upcoming track joins the end of Lounge's queue.")
        XCTAssertEqual(PlayOnText.joinLine(lounge, isCurrent: false, fromLocal: true, upcoming: 0), "Join to control its queue from here.")
    }

    func testIdleLines() {
        let studio = makePlayer("studio", status: .stopped)
        XCTAssertEqual(
            PlayOnText.idleLine(studio, isCurrent: false, fromLocal: true, upcoming: 2),
            "Nothing playing on Studio. Joining starts a session with your queue (2 tracks)."
        )
        XCTAssertEqual(
            PlayOnText.idleLine(studio, isCurrent: false, fromLocal: true, upcoming: 0),
            "Nothing playing on Studio. Join to control its queue from here."
        )
        XCTAssertEqual(
            PlayOnText.idleLine(studio, isCurrent: true, fromLocal: false, upcoming: 0),
            "Nothing playing on Studio. You're controlling this server's queue."
        )
    }

    func testUpNextAndConfirm() {
        XCTAssertEqual(PlayOnText.upNext(makePlayer("lounge", current: "e1")), 2)
        XCTAssertEqual(PlayOnText.upNext(makePlayer("lounge", current: nil)), 3)
        XCTAssertNil(PlayOnText.confirmLabel(selected: "lounge", isCurrent: true, name: "Lounge"))
        XCTAssertEqual(PlayOnText.confirmLabel(selected: "", isCurrent: false, name: nil), "Play here")
        XCTAssertEqual(PlayOnText.confirmLabel(selected: "lounge", isCurrent: false, name: "Lounge"), "Join Lounge")
        XCTAssertEqual(PlayOnText.confirmLabel(selected: "lounge", isCurrent: false, name: nil), "Join server")
        XCTAssertEqual(PlayOnText.tracks(1), "1 track")
    }

    func testSpeakerAvailability() {
        func device(_ availability: SpeakerAvailability, sender: String = "unknown") -> ServerPlayerDevice {
            ServerPlayerDevice(
                id: "s", name: "S", assignedPlayerID: nil, desiredBy: [],
                observed: SpeakerObservation(availability: availability, observedAt: nil, source: "home_assistant", senderIdentity: sender)
            )
        }
        XCTAssertEqual(PlayOnText.availability(device(.idle)), "Available")
        XCTAssertEqual(PlayOnText.availability(device(.occupied)), "In use")
        XCTAssertEqual(PlayOnText.availability(device(.occupied, sender: "groovenet")), "In use by Groovenet")
        XCTAssertEqual(PlayOnText.availability(device(.unknown)), "Status unknown")
        XCTAssertEqual(PlayOnText.availability(device(.other("standby"))), "standby")
    }

    func testAccessGateTreatsRefusalsAsFatal() {
        XCTAssertTrue(PlayersAccessGate.isFatal(ServerPlayerAPIError(status: 403, message: "")))
        XCTAssertTrue(PlayersAccessGate.isFatal(ServerPlayerAPIError(status: 409, code: "PLAYERS_DISABLED", message: "")))
        XCTAssertFalse(PlayersAccessGate.isFatal(ServerPlayerAPIError(status: 500, message: "")))
        XCTAssertFalse(PlayersAccessGate.isFatal(nil))
    }
}

// MARK: - Editing the queue (#1543)

extension PlaybackTargetModelTests {
    private func lounge(revision: Int = 5, current: String? = "e2") async -> PlaybackTargetModel {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge", revision: revision, queue: ["e1", "e2", "e3", "e4"], current: current))
        return model
    }

    func testQueueEditsSendTheirCommandWithTheRevisionTheyWereMadeAt() async throws {
        let model = await lounge()
        let layout = model.queueLayout
        XCTAssertEqual(layout.played.map(\.id), ["e1"])
        XCTAssertEqual(layout.current?.id, "e2")
        XCTAssertEqual(layout.upNext.map(\.id), ["e3", "e4"])

        model.removeQueueRow(layout.upNext[1])
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .queueRemove(entryID: "e4"))
        XCTAssertEqual(players.commands.last?.request.expectedRevision, 5)

        // The snapshot after each edit is the new truth; nothing was applied by guess.
        XCTAssertEqual(model.queueLayout.upNext.map(\.id), ["e3", "e4"])
        await snapshot(makePlayer("lounge", revision: 6, queue: ["e1", "e2", "e3", "e4"], current: "e2"), sequence: 2)

        // Dragging e3 below e4: SwiftUI reports destination 2 (before removal).
        model.moveUpNext(from: IndexSet(integer: 0), to: 2)
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .queueMove(entryID: "e3", to: 3))
        XCTAssertEqual(players.commands.last?.request.expectedRevision, 6)
        await snapshot(makePlayer("lounge", revision: 7, queue: ["e1", "e2", "e4", "e3"], current: "e2"), sequence: 3)

        // Dragging e3 above e4 again: destination 0.
        model.moveUpNext(from: IndexSet(integer: 1), to: 0)
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .queueMove(entryID: "e3", to: 2))
        await snapshot(makePlayer("lounge", revision: 8, queue: ["e1", "e2", "e3", "e4"], current: "e2"), sequence: 4)

        model.playQueueRow(model.queueLayout.played[0])
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .play(entryID: "e1"))
        XCTAssertEqual(players.commands.last?.request.expectedRevision, 8)
        await snapshot(makePlayer("lounge", revision: 9, queue: ["e1", "e2", "e3", "e4"], current: "e1"), sequence: 5)

        model.clearQueue()
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .queueClear)
        XCTAssertEqual(players.commands.last?.request.expectedRevision, 9)
        XCTAssertEqual(players.commands.count, 5)
    }

    func testMoveToTheSameSlotOrOutOfRangeSendsNothing() async {
        let model = await lounge()
        model.moveUpNext(from: IndexSet(integer: 0), to: 0)
        model.moveUpNext(from: IndexSet(integer: 0), to: 1)
        model.moveUpNext(from: IndexSet(integer: 7), to: 0)
        model.moveUpNext(from: IndexSet(), to: 0)
        await settle()
        XCTAssertTrue(players.commands.isEmpty)
    }

    func testAStaleEditRefreshesAndIsNeverReplayed() async throws {
        let model = await lounge()
        let stale = model.queueLayout.upNext[0]
        // Another controller changed the queue first: e3 is gone, the server is at 9.
        players.players["lounge"] = makePlayer("lounge", revision: 9, queue: ["e1", "e2", "e4"], current: "e2")
        players.failures = [ServerPlayerAPIError(status: 409, code: "REVISION_CONFLICT", message: "Player changed")]

        model.removeQueueRow(stale)
        await settle()

        XCTAssertEqual(players.commands.count, 1, "the stale edit is not retried")
        XCTAssertEqual(players.commands[0].request.expectedRevision, 5)
        XCTAssertEqual(model.queueLayout.upNext.map(\.id), ["e4"], "redrawn from the fresh player")
        XCTAssertEqual(model.remotePlayer?.revision, 9)
        XCTAssertNotNil(model.session?.view.problem)
    }

    func testEditsWaitForASnapshot() async {
        let model = make()
        model.join("lounge")
        model.clearQueue()
        model.playQueueRow(QueueRow(id: "e1", index: 0, title: "", artist: "", duration: nil, track: nil, entry: nil, albumKey: nil))
        await settle()
        XCTAssertTrue(players.commands.isEmpty, "no snapshot yet: nothing is sent")
        XCTAssertTrue(model.queueLayout.isEmpty)
    }

    func testEditsWithoutASessionReportLocked() {
        defaults.set("lounge", forKey: PlaybackTargetModel.storageKey)
        let model = make(connected: false)
        model.clearQueue()
        XCTAssertEqual(model.problem, PlaybackTargetModel.lockedMessage)
    }

    func testPlayNextGoesAfterTheCurrentEntryOnAServer() async throws {
        let model = await lounge()
        model.playNext([track("a"), track("b", friend: nil), track("c")], serverURL: server)
        await settle()
        XCTAssertEqual(
            players.commands.last?.request.command,
            .queueAdd(tracks: [PlayerTrackRef(trackID: "a", friendID: 1), PlayerTrackRef(trackID: "c", friendID: 1)], at: 2)
        )
        XCTAssertEqual(players.commands.last?.request.expectedRevision, 5, "the slot is only right at this revision")

        // Add to queue stays unconditional, at the end.
        model.append([track("z")], serverURL: server)
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .queueAdd(tracks: [PlayerTrackRef(trackID: "z", friendID: 1)]))
        XCTAssertNil(players.commands.last?.request.expectedRevision)

        let count = players.commands.count
        model.playNext([track("x", friend: nil)], serverURL: server)
        await settle()
        XCTAssertEqual(players.commands.count, count, "no library, nothing to send")
    }

    func testPlayNextOnAnIdleServerGoesFirst() async throws {
        let model = make()
        model.join("lounge")
        await snapshot(makePlayer("lounge", status: .stopped, queue: ["e1"], current: nil))
        model.playNext([track("a")], serverURL: server)
        await settle()
        XCTAssertEqual(players.commands.last?.request.command, .queueAdd(tracks: [PlayerTrackRef(trackID: "a", friendID: 1)], at: 0))
    }

    func testLocalQueueEditsGoToThePhone() async {
        localQueue()
        let model = make()
        let layout = model.queueLayout
        XCTAssertEqual(layout.played.map(\.id), ["a"])
        XCTAssertEqual(layout.current?.id, "b")
        XCTAssertEqual(layout.upNext.map(\.id), ["c", "d"])

        model.playNext([track("n")], serverURL: server)
        model.playQueueRow(layout.upNext[1])
        model.removeQueueRow(layout.upNext[0])
        model.moveUpNext(from: IndexSet(integer: 0), to: 2)
        model.clearQueue()
        XCTAssertEqual(local.log, ["next-up n", "skip 3", "remove 2", "move 2->3", "stop"])
        XCTAssertTrue(players.commands.isEmpty)
    }

    func testLayoutSeparatesAutoplayAndFindsASingleAlbum() {
        func album(_ id: String, _ name: String) -> Track {
            Track(
                trackID: id, friendID: 1, releaseID: nil, position: nil, title: id, artist: "Band", albumName: name,
                physicalIdentifier: nil, duration: "3:00", albumThumbnailURL: nil, localAudioURL: nil, bpm: nil, embedding: nil
            )
        }
        let one = QueueLayout.local(tracks: [album("a", "LP"), album("b", "LP"), album("c", "LP")], currentIndex: 0, autoplayIDs: [])
        XCTAssertTrue(one.isSingleAlbum)
        XCTAssertEqual(one.count, 3)
        XCTAssertEqual(one.upNext[0].duration, "3:00")

        let mixed = QueueLayout.local(
            tracks: [album("a", "LP"), album("b", "LP"), album("c", "Other"), album("d", "Other")],
            currentIndex: 1, autoplayIDs: ["c", "d"]
        )
        XCTAssertFalse(mixed.isSingleAlbum)
        XCTAssertEqual(mixed.autoplay.map(\.id), ["c", "d"])
        XCTAssertTrue(mixed.upNext.isEmpty)
        XCTAssertEqual(mixed.played.map(\.id), ["a"])

        XCTAssertFalse(QueueLayout().isSingleAlbum)
        XCTAssertTrue(QueueLayout().isEmpty)
        XCTAssertFalse(QueueLayout.local(tracks: [album("a", "LP")], currentIndex: 0, autoplayIDs: []).isSingleAlbum, "one track is not an album")
        // A server entry carries no album, so its queue is never compact.
        XCTAssertFalse(QueueLayout.remote(makePlayer("lounge")).isSingleAlbum)
    }

    func testAnIdleServerQueueIsAllUpNext() {
        let layout = QueueLayout.remote(makePlayer("lounge", status: .stopped, queue: ["e1", "e2"], current: nil))
        XCTAssertNil(layout.current)
        XCTAssertEqual(layout.upNext.map(\.id), ["e1", "e2"])
        XCTAssertTrue(layout.played.isEmpty)
    }
}
