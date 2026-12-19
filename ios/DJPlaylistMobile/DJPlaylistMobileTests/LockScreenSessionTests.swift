import GroovenetAPI
import NowPlaying
import Observation
import XCTest
@testable import DJPlaylistMobile

// The lock screen and Control Center for house players (#1542), against fakes. Nothing here
// starts a system session or reaches a player.

private let server = URL(string: "https://groovenet.example.ts.net")!

private func makePlayer(
    _ id: String = "lounge",
    status: ServerPlayerStatus = .playing,
    revision: Int = 1,
    queue: [String] = ["e1", "e2", "e3"],
    current: String? = "e1",
    position: Double = 30,
    volume: Double = 40
) -> ServerPlayer {
    ServerPlayer(
        id: id, name: id.capitalized, engineID: "primary", availabilityPolicy: "ask", revision: revision,
        assignedOutput: nil,
        state: ServerPlayerState(
            queue: queue.map { ServerQueueEntry(id: $0, trackID: "t-\($0)", friendID: 1, title: "Song \($0)", artist: "Band") },
            currentEntryID: current, status: status, position: position, duration: 200, volume: volume,
            desiredOutput: "speaker", checkpoint: false, error: nil
        )
    )
}

private func attributes(_ player: ServerPlayer = makePlayer(), artwork: URL? = nil) -> PlayerSessionAttributes {
    PlayerSessionAttributes(player: player, serverURL: server, artworkURL: artwork, now: Date(timeIntervalSince1970: 1000))!
}

@MainActor
private func settle() async {
    for _ in 0 ..< 60 { await Task.yield() }
}

// MARK: - Attributes

final class PlayerSessionAttributesTests: XCTestCase {
    func testMapsTheCurrentEntryStatusVolumeAndNeighbours() throws {
        let a = attributes(makePlayer(revision: 7, current: "e2", volume: 65), artwork: URL(string: "https://cdn.test/a.jpg"))
        XCTAssertEqual(a.id, "player-lounge")
        XCTAssertEqual(a.serverURL, server.absoluteString)
        XCTAssertEqual(a.playerName, "Lounge")
        XCTAssertEqual(a.entryID, "e2")
        XCTAssertEqual(a.trackID, "t-e2")
        XCTAssertEqual(a.friendID, 1)
        XCTAssertEqual(a.title, "Song e2")
        XCTAssertEqual(a.artist, "Band")
        XCTAssertEqual(a.artworkURL, "https://cdn.test/a.jpg")
        XCTAssertEqual(a.status, .playing)
        XCTAssertEqual(a.position, 30)
        XCTAssertEqual(a.positionTimestamp, 1000)
        XCTAssertEqual(a.duration, 200)
        XCTAssertEqual(a.volume, 0.65, accuracy: 0.0001)
        XCTAssertTrue(a.hasNext)
        XCTAssertTrue(a.hasPrevious)
        XCTAssertEqual(a.revision, 7)
    }

    func testFirstAndLastEntriesDisableTheirNeighbour() {
        XCTAssertFalse(attributes(makePlayer(current: "e1")).hasPrevious)
        XCTAssertFalse(attributes(makePlayer(current: "e3")).hasNext)
    }

    func testStatusMapping() {
        XCTAssertEqual(attributes(makePlayer(status: .loading)).status, .loading)
        XCTAssertEqual(attributes(makePlayer(status: .paused)).status, .paused)
        XCTAssertEqual(attributes(makePlayer(status: .error)).status, .interrupted, "a lost speaker keeps the card")
    }

    func testNoSessionWhenStoppedEndedOrNothingCurrent() {
        for status in [ServerPlayerStatus.stopped, .ended, .other("weird")] {
            XCTAssertNil(PlayerSessionAttributes(player: makePlayer(status: status), serverURL: server, artworkURL: nil), "\(status)")
        }
        XCTAssertNil(PlayerSessionAttributes(player: makePlayer(current: nil), serverURL: server, artworkURL: nil))
        XCTAssertNil(PlayerSessionAttributes(player: makePlayer(current: "gone"), serverURL: server, artworkURL: nil))
    }

    func testClampsVolumePositionAndDropsAZeroDuration() {
        var player = makePlayer(position: -3, volume: 140)
        player.state.duration = 0
        let a = attributes(player)
        XCTAssertEqual(a.volume, 1)
        XCTAssertEqual(a.position, 0)
        XCTAssertNil(a.duration)
    }

    /// A push carries the same JSON (#1550), and APNs drops one whose dates are strings.
    func testEncodesTimestampsAsNumbersAndRoundTrips() throws {
        let a = attributes()
        let data = try JSONEncoder().encode(a)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(object["positionTimestamp"] as? Double, 1000)
        XCTAssertEqual(object["id"] as? String, "player-lounge")
        XCTAssertEqual(object["status"] as? String, "playing")
        XCTAssertEqual(try JSONDecoder().decode(PlayerSessionAttributes.self, from: data), a)
    }

    func testOnlyProgressIsNotAChange() {
        let a = attributes()
        var progressed = a
        progressed.position = 90
        progressed.positionTimestamp = 2000
        XCTAssertFalse(progressed.differsFromProgress(of: a))
        var seeked = progressed
        seeked.revision += 1
        XCTAssertTrue(seeked.differsFromProgress(of: a), "a seek bumps the revision")
        var paused = a
        paused.status = .paused
        XCTAssertTrue(paused.differsFromProgress(of: a))
    }
}

// MARK: - Commands

final class PlayerSessionCommandTests: XCTestCase {
    func testMapsEachControlToTheServerCommand() {
        let playing = attributes()
        XCTAssertEqual(PlayerSessionCommand.play.serverCommand(current: playing), .resume())
        XCTAssertEqual(PlayerSessionCommand.pause.serverCommand(current: playing), .pause)
        XCTAssertEqual(PlayerSessionCommand.next.serverCommand(current: playing), .next())
        XCTAssertEqual(PlayerSessionCommand.previous.serverCommand(current: playing), .previous())
        XCTAssertEqual(PlayerSessionCommand.seek(42.5).serverCommand(current: playing), .seek(seconds: 42.5))
        XCTAssertEqual(PlayerSessionCommand.seek(-5).serverCommand(current: playing), .seek(seconds: 0))
    }

    func testToggleFollowsTheCard() {
        XCTAssertEqual(PlayerSessionCommand.togglePlayPause.serverCommand(current: attributes()), .pause)
        XCTAssertEqual(PlayerSessionCommand.togglePlayPause.serverCommand(current: attributes(makePlayer(status: .loading))), .pause)
        XCTAssertEqual(PlayerSessionCommand.togglePlayPause.serverCommand(current: attributes(makePlayer(status: .paused))), .resume())
        XCTAssertEqual(PlayerSessionCommand.togglePlayPause.serverCommand(current: attributes(makePlayer(status: .error))), .resume())
    }

    func testVolumeScalesToTheServersRange() {
        let a = attributes()
        XCTAssertEqual(PlayerSessionCommand.volume(0.374).serverCommand(current: a), .volume(37))
        XCTAssertEqual(PlayerSessionCommand.volume(1.4).serverCommand(current: a), .volume(100))
        XCTAssertEqual(PlayerSessionCommand.volume(-1).serverCommand(current: a), .volume(0))
    }

    func testNotPairedHasAMessage() {
        XCTAssertEqual(PlayerSessionError.notPaired.errorDescription, "This iPhone isn't paired with a music server.")
    }
}

// MARK: - The extension's session

@MainActor
private final class CommandLog: @unchecked Sendable {
    var sent: [(server: URL, player: String, command: ServerPlayerCommand)] = []
    var reply: ServerPlayer = makePlayer(revision: 2)
    var failure: Error?
}

private struct Boom: LocalizedError { var errorDescription: String? { "boom" } }

@MainActor
private final class TokenLog: NowPlayingPushTokenSink, @unchecked Sendable {
    var starts: [Data] = []
    var sessions: [(Data, String, String)] = []
    nonisolated func pushToStartTokenChanged(_ token: Data) async { await MainActor.run { starts.append(token) } }
    var unregistered = 0
    nonisolated func sessionTokenChanged(_ token: Data, sessionID: String, playerID: String) async {
        await MainActor.run { sessions.append((token, sessionID, playerID)) }
    }
    nonisolated func unregisterAll() async { await MainActor.run { unregistered += 1 } }
}

@MainActor
final class PlayerRemoteSessionTests: XCTestCase {
    private var log = CommandLog()

    private func make(_ a: PlayerSessionAttributes = attributes(artwork: URL(string: "https://cdn.test/a.jpg"))) -> PlayerRemoteSession {
        let log = log
        return PlayerRemoteSession(
            attributes: a,
            commander: PlayerSessionCommander { server, player, command in
                try await MainActor.run {
                    log.sent.append((server, player, command))
                    if let failure = log.failure { throw failure }
                    return log.reply
                }
            },
            artwork: PlayerSessionArtwork(resolve: { _, _, _ in nil }, load: { _ in Data() }),
            tokens: NoopPushTokenSink()
        )
    }

    func testContentShowsTheTrackAndThePlayer() throws {
        let session = make()
        XCTAssertEqual(session.id, "player-lounge")
        let content = try XCTUnwrap(session.content as? MusicContent)
        XCTAssertEqual(content.id, "e1")
        XCTAssertEqual(content.songTitle, "Song e1")
        XCTAssertEqual(content.artistName, "Band")
        XCTAssertEqual(content.albumName, "Lounge")
        XCTAssertEqual(content.artwork?.id, "https://groovenet.example.ts.net|t-e1#1")
        guard case let .finite(duration)? = content.duration else { return XCTFail("expected a finite duration") }
        XCTAssertEqual(duration, 200)
    }

    func testNoDurationIsNoDuration() throws {
        var a = attributes()
        a.duration = nil
        XCTAssertNil(try XCTUnwrap(make(a).content as? MusicContent).duration)
    }

    func testPlaybackSnapshotCarriesThePositionAndItsTime() {
        let session = make()
        XCTAssertEqual(
            session.playbackSnapshot,
            MediaPlaybackSnapshot(state: .playing(), elapsedTime: 30, timestamp: Date(timeIntervalSince1970: 1000))
        )
        XCTAssertEqual(PlayerRemoteSession.playbackState(.loading), .buffering)
        XCTAssertEqual(PlayerRemoteSession.playbackState(.paused), .paused)
        XCTAssertEqual(PlayerRemoteSession.playbackState(.interrupted), .interrupted)
    }

    func testOneSpeakerDeviceWithVolumeAndTheCommands() {
        let session = make()
        XCTAssertEqual(session.devices.map(\.id), ["lounge"])
        XCTAssertEqual(session.devices.first?.name, "Lounge")
        XCTAssertEqual(session.devices.first?.type, .speaker)
        XCTAssertEqual(session.devices.first?.capabilities.count, 1)
        XCTAssertEqual(session.commands.count, 6)
    }

    func testControlsGoToTheSessionsServerAndTheReplyRefreshesTheCard() async throws {
        let session = make()
        log.reply = makePlayer(revision: 2, current: "e2")
        try await session.perform(.next)
        XCTAssertEqual(log.sent.count, 1)
        XCTAssertEqual(log.sent.first?.server, server)
        XCTAssertEqual(log.sent.first?.player, "lounge")
        XCTAssertEqual(log.sent.first?.command, .next())
        XCTAssertEqual(session.attributes.entryID, "e2")
        XCTAssertEqual(session.attributes.revision, 2)
        XCTAssertNil(session.attributes.artworkURL, "another track: the extension looks its cover up")
    }

    func testAReplyForTheSameTrackKeepsItsCover() async throws {
        let session = make()
        log.reply = makePlayer(status: .paused, revision: 2)
        try await session.perform(.pause)
        XCTAssertEqual(session.attributes.status, .paused)
        XCTAssertEqual(session.attributes.artworkURL, "https://cdn.test/a.jpg")
    }

    func testAStoppedReplyLeavesTheCardForTheAppToEnd() async throws {
        let session = make()
        log.reply = makePlayer(status: .stopped, revision: 2)
        try await session.perform(.pause)
        XCTAssertEqual(session.attributes.revision, 1)
    }

    func testVolumeFromTheSlider() async throws {
        let session = make()
        log.reply = makePlayer(revision: 2, volume: 55)
        try await session.perform(.volume(0.55))
        XCTAssertEqual(log.sent.first?.command, .volume(55))
        XCTAssertEqual(session.attributes.volume, 0.55, accuracy: 0.0001)
    }

    func testAFailedControlReachesTheSystem() async {
        let session = make()
        log.failure = Boom()
        do {
            try await session.perform(.play)
            XCTFail("expected the failure")
        } catch {
            XCTAssertTrue(error is Boom)
        }
        XCTAssertEqual(session.attributes.revision, 1)
    }

    func testABadServerURLIsNotPaired() async {
        var a = attributes()
        a.serverURL = ""
        do {
            try await make(a).perform(.play)
            XCTFail("expected notPaired")
        } catch {
            XCTAssertEqual(error as? PlayerSessionError, .notPaired)
        }
        XCTAssertTrue(log.sent.isEmpty)
    }

    func testUpdatesIgnoreOlderRevisionsAndOtherSessions() {
        let session = make()
        var newer = attributes(makePlayer(revision: 5, current: "e3"))
        session.update(newer)
        XCTAssertEqual(session.attributes.entryID, "e3")
        session.update(attributes(makePlayer(revision: 4, current: "e1")))
        XCTAssertEqual(session.attributes.entryID, "e3", "overtaken by a newer state")
        newer.id = "player-other"
        newer.revision = 9
        session.update(newer)
        XCTAssertEqual(session.attributes.revision, 5)
    }

    func testObservingPushTokensStartsOnce() async {
        let session = make()
        session.observePushTokens()
        session.observePushTokens()
        await settle()
        XCTAssertEqual(session.attributes.revision, 1)
    }
}

// MARK: - The app's model

@MainActor
@Observable
private final class FakeSource: RemoteNowPlayingSource {
    var isRemote = true
    var paired = true
    var remotePlayer: ServerPlayer?
    @ObservationIgnored var artwork: [String: URL] = [:]
    @ObservationIgnored private(set) var artworkLookups: [String] = []

    func artworkURL(for entry: ServerQueueEntry) async -> URL? {
        artworkLookups.append(entry.trackID)
        return artwork[entry.trackID]
    }
}

@MainActor
private final class FakeSession: PublishedNowPlayingSession {
    let id: String
    weak var publisher: FakePublisher?
    init(id: String, publisher: FakePublisher) {
        self.id = id
        self.publisher = publisher
    }

    func update(_ attributes: PlayerSessionAttributes) async throws {
        if let failure = publisher?.failure { throw failure }
        publisher?.log.append("update \(attributes.id) \(attributes.title) r\(attributes.revision)")
        publisher?.lastAttributes = attributes
    }

    func end() async throws {
        publisher?.log.append("end \(id)")
        publisher?.live.removeAll { $0 === self }
    }

    func requestToBecomeSystemPrimary() async throws {
        publisher?.log.append("primary \(id)")
        if let failure = publisher?.primaryFailure { throw failure }
    }
}

@MainActor
private final class FakePublisher: NowPlayingSessionPublishing {
    var log: [String] = []
    var live: [FakeSession] = []
    var lastAttributes: PlayerSessionAttributes?
    var failure: Error?
    var primaryFailure: Error?
    var sessionsFailure: Error?
    var tokens: AsyncStream<Data>.Continuation?

    func sessions() async throws -> [any PublishedNowPlayingSession] {
        if let sessionsFailure { throw sessionsFailure }
        return live
    }

    func start(_ attributes: PlayerSessionAttributes) async throws -> any PublishedNowPlayingSession {
        if let failure { throw failure }
        log.append("start \(attributes.id) \(attributes.title) r\(attributes.revision)")
        lastAttributes = attributes
        let session = FakeSession(id: attributes.id, publisher: self)
        live.append(session)
        return session
    }

    func pushToStartTokens() -> AsyncStream<Data> {
        AsyncStream { tokens = $0 }
    }
}

private final class PreparedLog: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [String] = []
    func add(_ url: URL) { lock.withLock { all.append(url.absoluteString) } }
    var urls: [String] { lock.withLock { all } }
}

@MainActor
final class RemoteNowPlayingModelTests: XCTestCase {
    private var source = FakeSource()
    private var publisher = FakePublisher()
    private var serverURL: URL? = server
    private var foreground = true
    private var tokens = TokenLog()
    /// The app keeps its model in `@State`; the tests keep theirs here.
    private var model: RemoteNowPlayingModel?

    override func setUp() async throws {
        model = nil
        source = FakeSource()
        publisher = FakePublisher()
        serverURL = server
        foreground = true
        tokens = TokenLog()
    }

    private func make(prepare: @escaping @Sendable (URL) async -> Void = { _ in }) -> RemoteNowPlayingModel {
        let model = RemoteNowPlayingModel(
            source: source,
            publisher: publisher,
            serverURL: { [unowned self] in serverURL },
            isForeground: { [unowned self] in foreground },
            tokens: tokens,
            prepareCover: prepare
        )
        model.start()
        self.model = model
        return model
    }

    func testStartsOnTheFirstSnapshotAndAsksForTheLockScreen() async {
        let model = make()
        await settle()
        XCTAssertEqual(publisher.log, [], "nothing until a snapshot arrives")

        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(publisher.log, ["start player-lounge Song e1 r1", "primary player-lounge"])
        XCTAssertEqual(model.published?.entryID, "e1")
    }

    func testDoesNotAskForTheLockScreenInTheBackground() async {
        foreground = false
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(publisher.log, ["start player-lounge Song e1 r1"])
    }

    func testUpdatesOnTrackChangeButNotOnProgress() async {
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        publisher.log = []

        source.remotePlayer = makePlayer(position: 95)
        await settle()
        XCTAssertEqual(publisher.log, [], "position events alone send nothing")

        source.remotePlayer = makePlayer(revision: 2, current: "e2", position: 0)
        await settle()
        XCTAssertEqual(publisher.log, ["update player-lounge Song e2 r2"])
    }

    func testCoverIsLookedUpOnceAndSentInAnUpdate() async {
        source.artwork["t-e1"] = URL(string: "https://cdn.test/e1.jpg")
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(publisher.lastAttributes?.artworkURL, "https://cdn.test/e1.jpg")
        XCTAssertEqual(publisher.log.last, "update player-lounge Song e1 r1")

        source.remotePlayer = makePlayer(status: .paused, revision: 2)
        await settle()
        XCTAssertEqual(source.artworkLookups, ["t-e1", "t-e2", "t-e3"], "once each: the current track and the next ones")
        XCTAssertEqual(publisher.lastAttributes?.artworkURL, "https://cdn.test/e1.jpg")
    }

    func testTheCurrentAndNextCoversArePreparedForTheExtension() async {
        source.artwork["t-e1"] = URL(string: "https://cdn.test/e1.jpg")
        source.artwork["t-e2"] = URL(string: "https://cdn.test/e2.jpg")
        let prepared = PreparedLog()
        _ = make(prepare: { prepared.add($0) })
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(Set(prepared.urls), ["https://cdn.test/e1.jpg", "https://cdn.test/e2.jpg"])
        XCTAssertEqual(publisher.lastAttributes?.artworkURL, "https://cdn.test/e1.jpg", "the card shows the current one")
    }

    func testAMissingCoverIsNotLookedUpAgain() async {
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        source.remotePlayer = makePlayer(status: .paused, revision: 2)
        await settle()
        XCTAssertEqual(source.artworkLookups, ["t-e1", "t-e2", "t-e3"])
        XCTAssertNil(publisher.lastAttributes?.artworkURL)
    }

    func testPlayHereEndsTheSession() async {
        let model = make()
        source.remotePlayer = makePlayer()
        await settle()
        source.isRemote = false
        source.remotePlayer = nil
        await settle()
        XCTAssertEqual(publisher.log.last, "end player-lounge")
        XCTAssertNil(model.published)
        XCTAssertTrue(publisher.live.isEmpty)
    }

    func testThePlayerStoppingEndsTheSession() async {
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        source.remotePlayer = makePlayer(status: .stopped, revision: 2)
        await settle()
        XCTAssertEqual(publisher.log.last, "end player-lounge")
    }

    func testUnpairingEndsTheSession() async {
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        source.paired = false
        await settle()
        XCTAssertEqual(publisher.log.last, "end player-lounge")
    }

    func testSwitchingPlayersEndsOneAndStartsTheOther() async {
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        source.remotePlayer = makePlayer("study")
        await settle()
        XCTAssertEqual(publisher.log.suffix(3), ["end player-lounge", "start player-study Song e1 r1", "primary player-study"])
    }

    func testAdoptsASessionAnEarlierRunLeftAndEndsOthers() async {
        let kept = FakeSession(id: "player-lounge", publisher: publisher)
        let stale = FakeSession(id: "player-study", publisher: publisher)
        publisher.live = [kept, stale]
        source.remotePlayer = makePlayer()
        _ = make()
        await settle()
        XCTAssertEqual(publisher.log, ["end player-study", "update player-lounge Song e1 r1"])
        XCTAssertEqual(publisher.live.map(\.id), ["player-lounge"])
    }

    func testEndsLeftoverSessionsWhenNothingShouldShow() async {
        publisher.live = [FakeSession(id: "player-lounge", publisher: publisher)]
        source.isRemote = false
        _ = make()
        await settle()
        XCTAssertEqual(publisher.log, ["end player-lounge"])
    }

    func testNoSessionWithoutAServer() async {
        serverURL = nil
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(publisher.log, [])
    }

    func testFailuresAreRecordedAndRetriedOnTheNextChange() async {
        publisher.failure = Boom()
        let model = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertNotNil(model.lastError)
        XCTAssertNil(model.published)

        publisher.failure = nil
        source.remotePlayer = makePlayer(revision: 2)
        await settle()
        XCTAssertEqual(publisher.log.first, "start player-lounge Song e1 r2")
    }

    func testAFailedUpdateIsRetried() async {
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        publisher.failure = Boom()
        source.remotePlayer = makePlayer(revision: 2)
        await settle()
        publisher.failure = nil
        publisher.log = []
        source.remotePlayer = makePlayer(revision: 2, position: 60)
        await settle()
        XCTAssertEqual(publisher.log, ["update player-lounge Song e1 r2"], "the missed update goes on the next change")
    }

    func testARefusedPrimaryRequestIsOnlyRecorded() async {
        publisher.primaryFailure = Boom()
        let model = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertNotNil(model.lastError)
        XCTAssertEqual(model.published?.entryID, "e1")
    }

    func testListingFailureStillStarts() async {
        publisher.sessionsFailure = Boom()
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(publisher.log.first, "start player-lounge Song e1 r1")
    }

    func testBackInTheForegroundAsksForTheLockScreenAgain() async {
        let model = make()
        source.remotePlayer = makePlayer()
        await settle()
        publisher.log = []
        model.appBecameActive()
        await settle()
        XCTAssertEqual(publisher.log, ["primary player-lounge"])
    }

    func testReportsThePushToStartToken() async {
        let model = make()
        await settle()
        publisher.tokens?.yield(Data([0xAB, 0x01]))
        await settle()
        XCTAssertEqual(tokens.starts, [Data([0xAB, 0x01])])
        XCTAssertEqual(tokens.starts.first?.pushTokenHex, "ab01")
        model.stop()
    }

    func testReportsTheStartTokenOnlyWhileFollowingAHousePlayer() async {
        source.isRemote = false
        let model = make()
        await settle()
        publisher.tokens?.yield(Data([0xCD]))
        await settle()
        XCTAssertEqual(tokens.starts, [], "a local iPhone gets no pushes")
        XCTAssertEqual(tokens.unregistered, 0, "nothing to delete before it ever followed one")

        source.isRemote = true
        await settle()
        XCTAssertEqual(tokens.starts, [Data([0xCD])])

        // Play here: the server forgets this iPhone's tokens, once.
        source.isRemote = false
        await settle()
        source.remotePlayer = makePlayer(revision: 3)
        await settle()
        XCTAssertEqual(tokens.unregistered, 1)

        // Following again sends the start token again.
        source.isRemote = true
        await settle()
        XCTAssertEqual(tokens.starts, [Data([0xCD]), Data([0xCD])])
        model.stop()
    }

    func testFollowingWithoutAStartTokenSendsNothing() async {
        let model = make()
        await settle()
        XCTAssertEqual(tokens.starts, [])
        source.paired = false
        await settle()
        XCTAssertEqual(tokens.unregistered, 1, "unpaired counts as no longer following")
        model.stop()
    }

    func testStoppedModelIgnoresChanges() async {
        let model = make()
        await settle()
        model.stop()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(publisher.log, [])
    }

    func testWarnsWhenTheServerIsOnTheLocalNetwork() async {
        serverURL = URL(string: "http://192.168.1.20:3000")
        let model = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(model.reachabilityProblem, LockScreenReachability.message)

        source.isRemote = false
        await settle()
        XCTAssertNil(model.reachabilityProblem, "only in remote mode")
    }

    func testTheCoverIsLookedUpAgainForAnotherServer() async {
        source.artwork["t-e1"] = URL(string: "https://cdn.test/e1.jpg")
        _ = make()
        source.remotePlayer = makePlayer()
        await settle()
        XCTAssertEqual(publisher.lastAttributes?.artworkURL, "https://cdn.test/e1.jpg")

        // Re-paired with another server: the cover resolved for the first one doesn't carry over.
        serverURL = URL(string: "https://other.example.test")
        source.artwork["t-e1"] = URL(string: "https://other.example.test/e1.jpg")
        source.remotePlayer = makePlayer(revision: 2)
        await settle()
        XCTAssertEqual(source.artworkLookups, ["t-e1", "t-e2", "t-e3", "t-e1", "t-e2", "t-e3"])
        XCTAssertEqual(publisher.lastAttributes?.serverURL, "https://other.example.test")
        XCTAssertEqual(publisher.lastAttributes?.artworkURL, "https://other.example.test/e1.jpg")
    }

    func testThePlaybackTargetIsASource() async {
        let target = PlaybackTargetModel(local: nil, defaults: UserDefaults(suiteName: UUID().uuidString)!)
        let source: any RemoteNowPlayingSource = target
        XCTAssertFalse(source.isRemote)
        XCTAssertFalse(source.paired)
        XCTAssertNil(source.remotePlayer)
    }
}

// MARK: - Reachability, credentials, build check, Keychain

final class LockScreenReachabilityTests: XCTestCase {
    func testLocalAddressesAreFlagged() {
        for raw in [
            "http://192.168.1.20:3000", "http://10.0.0.5", "http://172.16.0.1", "http://172.31.255.255",
            "http://169.254.1.1", "http://127.0.0.1:3000", "http://localhost:3000", "https://groovenet.home.arpa",
            "http://beelink.local", "http://beelink", "http://nas.lan", "http://[fd00::1]:3000", "http://[fe80::1]",
            "http://[::1]", "https://groovenet.home.arpa.",
        ] {
            XCTAssertTrue(LockScreenReachability.isLocalNetwork(URL(string: raw)!), raw)
            XCTAssertNotNil(LockScreenReachability.problem(for: URL(string: raw)!), raw)
        }
    }

    func testTailscaleAndPublicAddressesAreFine() {
        for raw in [
            "http://100.101.102.103:3000", "https://groovenet.tail1234.ts.net", "https://music.example.com",
            "http://172.32.0.1", "http://8.8.8.8", "http://[2001:db8::1]", "http://300.1.1.1.5",
        ] {
            XCTAssertFalse(LockScreenReachability.isLocalNetwork(URL(string: raw)!), raw)
        }
        XCTAssertNil(LockScreenReachability.problem(for: URL(string: "https://groovenet.tail1234.ts.net")!))
        XCTAssertFalse(LockScreenReachability.isLocalNetwork(URL(string: "file:///tmp")!))
    }
}

final class PairedCredentialsTests: XCTestCase {
    func testTheTokenGoesOnlyToThePairedServer() throws {
        let suite = "PairedCredentials.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let credentials = PairedCredentials(defaults: defaults, store: InMemoryTokenStore(token: "secret"))
        XCTAssertNil(credentials.token(for: server), "not paired yet")

        defaults.set("https://groovenet.example.ts.net:443", forKey: PairedCredentials.pairedServerURLKey)
        XCTAssertEqual(credentials.token(for: server), "secret")
        XCTAssertNil(credentials.token(for: URL(string: "https://elsewhere.example")!))
    }

    func testSharesTheAppsSuiteAndKey() {
        XCTAssertEqual(PairedCredentials.appGroupID, SharedSettings.appGroupID)
        XCTAssertEqual(PairedCredentials.pairedServerURLKey, AppState.pairedServerURLKey)
    }

    func testLiveCommanderRefusesAnUnpairedServer() async throws {
        let suite = "PairedCredentials.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let commander = PlayerSessionCommander.live(credentials: PairedCredentials(defaults: defaults, store: InMemoryTokenStore(token: "t")))
        do {
            _ = try await commander.send(server, "lounge", .pause)
            XCTFail("expected notPaired")
        } catch {
            XCTAssertEqual(error as? PlayerSessionError, .notPaired)
        }
        let artwork = PlayerSessionArtwork.live(credentials: PairedCredentials(defaults: defaults, store: InMemoryTokenStore(token: "t")))
        let url = try await artwork.resolve(server, "t1", 1)
        XCTAssertNil(url, "no lookup for a server it wasn't paired with")
    }
}

final class ExtensionBuildCheckTests: XCTestCase {
    func testReplacedWhenTheExecutableChangedOrWentAway() {
        let launched = Date(timeIntervalSince1970: 100)
        XCTAssertFalse(ExtensionBuildCheck(launchedBuild: launched, currentBuild: { launched }).isReplaced)
        XCTAssertTrue(ExtensionBuildCheck(launchedBuild: launched, currentBuild: { Date(timeIntervalSince1970: 200) }).isReplaced)
        XCTAssertTrue(ExtensionBuildCheck(launchedBuild: launched, currentBuild: { nil }).isReplaced)
        XCTAssertFalse(ExtensionBuildCheck(launchedBuild: nil, currentBuild: { nil }).isReplaced, "unknown at launch: keep running")
    }

    func testReadsTheExecutablesDate() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("x".utf8).write(to: file)
        let check = ExtensionBuildCheck(executable: file)
        XCTAssertNotNil(check.launchedBuild)
        XCTAssertFalse(check.isReplaced)
        try FileManager.default.removeItem(at: file)
        XCTAssertTrue(check.isReplaced)
        XCTAssertFalse(ExtensionBuildCheck(executable: nil).isReplaced)
    }
}

final class SharedKeychainTests: XCTestCase {
    func testTheAppKnowsItsSharedGroup() throws {
        let prefix = try XCTUnwrap(KeychainTokenStore.appIdentifierPrefix(), "Info.plist carries $(AppIdentifierPrefix)")
        XCTAssertEqual(KeychainTokenStore.sharedAccessGroup, prefix + "groovenet.DJPlaylist-Mobile.shared")
        XCTAssertEqual(KeychainTokenStore().accessGroup, KeychainTokenStore.sharedAccessGroup)
    }

    func testSavesReadsAndDeletesInTheSharedGroup() throws {
        let store = KeychainTokenStore(service: "test.\(UUID().uuidString)")
        defer { store.delete() }
        try store.save("shared-token")
        XCTAssertEqual(store.read(), "shared-token")
        store.delete()
        XCTAssertNil(store.read())
    }

    func testMovesAnOlderBuildsItemIntoTheSharedGroup() throws {
        let prefix = try XCTUnwrap(KeychainTokenStore.appIdentifierPrefix())
        let service = "test.\(UUID().uuidString)"
        let legacy = KeychainTokenStore(service: service, accessGroup: prefix + "groovenet.DJPlaylist-Mobile")
        let shared = KeychainTokenStore(service: service)
        defer { shared.delete() }
        try legacy.save("old-token")
        XCTAssertEqual(shared.read(), "old-token", "readable before the move")

        XCTAssertTrue(shared.migrateIntoSharedGroup())
        XCTAssertEqual(shared.read(), "old-token")
        XCTAssertNil(KeychainTokenStore(service: service, accessGroup: prefix + "groovenet.DJPlaylist-Mobile").readOwnGroupOnly())
        XCTAssertFalse(shared.migrateIntoSharedGroup(), "once")
    }

    func testNothingToMove() {
        let store = KeychainTokenStore(service: "test.\(UUID().uuidString)")
        XCTAssertFalse(store.migrateIntoSharedGroup())
        XCTAssertFalse(KeychainTokenStore(service: "test.\(UUID().uuidString)", accessGroup: nil).migrateIntoSharedGroup())
    }

    func testWithoutAPrefixThereIsNoGroup() {
        XCTAssertNil(KeychainTokenStore.appIdentifierPrefix(Bundle(for: SharedKeychainTests.self)))
    }
}

private extension KeychainTokenStore {
    /// Reads only this store's group, without the fallback `read()` has.
    func readOwnGroupOnly() -> String? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "household-token",
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
