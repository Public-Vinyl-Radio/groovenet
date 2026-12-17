import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

@MainActor
private final class FakeFeed: PlayersFeedTransport {
    var receiveAll: (@MainActor (ServerPlayersStreamEvent) -> Void)?
    var disconnectAll: (@MainActor (Error?) -> Void)?
    var positionHandlers: [String: @MainActor (ServerPlayerStreamEvent) -> Void] = [:]
    var positionDisconnects: [String: @MainActor (Error?) -> Void] = [:]
    private(set) var allSubscriptions = 0
    private(set) var allClosed = 0
    private(set) var positionClosed: [String] = []
    private(set) var positionSubscribed: [String] = []

    nonisolated func list() async throws -> [ServerPlayer] { [] }
    nonisolated func get(_: String) async throws -> ServerPlayer { throw CancellationError() }
    nonisolated func devices(_: String) async throws -> [ServerPlayerDevice] { [] }
    nonisolated func command(_: String, _: ServerPlayerCommandRequest) async throws -> ServerPlayerCommandResult {
        throw CancellationError()
    }

    func subscribeAll(
        onEvent: @escaping @MainActor (ServerPlayersStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        allSubscriptions += 1
        receiveAll = onEvent
        disconnectAll = onDisconnect
        return { [weak self] in self?.allClosed += 1 }
    }

    func subscribe(
        _ id: String,
        onEvent: @escaping @MainActor (ServerPlayerStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        positionSubscribed.append(id)
        positionHandlers[id] = onEvent
        positionDisconnects[id] = onDisconnect
        return { [weak self] in self?.positionClosed.append(id) }
    }
}

private let worker = "w1"

/// Fake timers: `schedule` queues, `advance` fires what falls due.
@MainActor
private final class PlayerClock {
    private var elapsedMs = 0
    private var timers: [(due: Int, id: Int, action: @MainActor () -> Void)] = []
    private var nextID = 0

    var schedule: ServerPlayerSchedule {
        { [unowned self] delay, action in
            nextID += 1
            let id = nextID
            timers.append((elapsedMs + Int((delay * 1000).rounded()), id, action))
            return { [weak self] in self?.timers.removeAll { $0.id == id } }
        }
    }

    func advance(ms: Int) {
        elapsedMs += ms
        while let index = timers.indices.first(where: { timers[$0].due <= elapsedMs }) {
            timers.remove(at: index).action()
        }
    }
}

/// Lets the model's queued main-actor work (observation hops, artwork) run.
@MainActor
private func settle() async {
    for _ in 0 ..< 50 { await Task.yield() }
}

@MainActor
private func settleUntil(_ condition: () -> Bool) async {
    for _ in 0 ..< 1000 where !condition() { await Task.yield() }
}

private func entry(_ id: String, track: String = "t1", title: String = "Track") -> ServerQueueEntry {
    ServerQueueEntry(id: id, trackID: track, friendID: 1, title: title, artist: "Artist")
}

private func player(
    _ id: String, _ status: ServerPlayerStatus, revision: Int = 1, current: String? = "e1",
    position: Double = 12, duration: Double? = 100
) -> ServerPlayer {
    ServerPlayer(
        id: id, name: id.capitalized, engineID: "primary", availabilityPolicy: "ask", revision: revision,
        assignedOutput: nil,
        state: ServerPlayerState(
            queue: [entry("e1"), entry("e2", track: "t2", title: "Second")], currentEntryID: current,
            status: status, position: position, duration: duration, volume: 30, desiredOutput: nil,
            checkpoint: false, error: nil
        )
    )
}

@MainActor
final class PlayingElsewhereModelTests: XCTestCase {
    private var feed = FakeFeed()
    private var clock = PlayerClock()
    private var loaded: [String] = []

    private func make() -> PlayingElsewhereModel {
        let model = PlayingElsewhereModel(transport: feed, schedule: clock.schedule) { [unowned self] track, _ in
            loaded.append(track)
            return URL(string: "https://x.test/\(track).jpg")
        }
        model.isEligible = true
        model.isVisible = true
        return model
    }

    private func send(_ players: [ServerPlayer], sequence: Int = 1) async {
        feed.receiveAll?(.players(ServerPlayersEvent(players: players, workerInstance: worker, sequence: sequence)))
        await settle()
    }

    private func snapshot(_ p: ServerPlayer, sequence: Int) async {
        feed.receiveAll?(.snapshot(ServerPlayerSnapshotEvent(player: p, workerInstance: worker, sequence: sequence)))
        await settle()
    }

    // MARK: Choosing and ordering (nowPlaying.test.ts)

    func testShowsLivePlayersOnly() async {
        let model = make()
        await send([player("lounge", .playing), player("idle", .stopped), player("done", .ended),
                    player("empty", .playing, current: nil), player("held", .paused), player("busy", .loading)])
        XCTAssertEqual(Set(model.cards.map(\.id)), ["lounge", "held", "busy"])
    }

    func testUsesTheCurrentEntryForTheTexts() async {
        let model = make()
        await send([player("lounge", .playing, current: "e2")])
        XCTAssertEqual(model.cards.first?.title, "Second")
        XCTAssertEqual(model.cards.first?.artist, "Artist")
        XCTAssertEqual(model.cards.first?.playerName, "Lounge")
    }

    func testMostRecentlyChangedPlayerFirstThenServerOrder() async {
        let model = make()
        await send([player("a", .playing), player("b", .playing), player("c", .playing)])
        XCTAssertEqual(model.cards.map(\.id), ["a", "b", "c"])
        await snapshot(player("c", .playing, revision: 2), sequence: 2)
        XCTAssertEqual(model.cards.map(\.id), ["c", "a", "b"])
        await snapshot(player("b", .playing, revision: 2), sequence: 3)
        XCTAssertEqual(model.cards.map(\.id), ["b", "c", "a"])
        // The same revision again is not a change.
        await snapshot(player("a", .playing, revision: 1), sequence: 4)
        XCTAssertEqual(model.cards.map(\.id), ["b", "c", "a"])
    }

    func testPausedPlayerStaysAndAPlayerLeavesWhenItStops() async {
        let model = make()
        await send([player("lounge", .playing)])
        await snapshot(player("lounge", .paused, revision: 2), sequence: 2)
        XCTAssertEqual(model.cards.first?.status, .paused)
        await snapshot(player("lounge", .stopped, revision: 3), sequence: 3)
        XCTAssertTrue(model.cards.isEmpty)
        XCTAssertEqual(feed.positionClosed, ["lounge"])
    }

    func testIgnoresStaleSnapshots() async {
        let model = make()
        await send([player("lounge", .playing, revision: 5)])
        await snapshot(player("lounge", .stopped, revision: 4), sequence: 2)
        XCTAssertEqual(model.cards.count, 1)
    }

    // MARK: Hiding rules

    func testNoStreamWhenNotEligible() {
        let model = PlayingElsewhereModel(transport: feed, schedule: clock.schedule) { _, _ in nil }
        model.isVisible = true
        XCTAssertFalse(model.isStreaming)
        XCTAssertEqual(feed.allSubscriptions, 0)
        model.isEligible = true
        XCTAssertTrue(model.isStreaming)
    }

    func testPlayersDisabledHidesTheCardsWithoutRetrying() async {
        let model = make()
        await send([player("lounge", .playing)])
        feed.disconnectAll?(ServerPlayerAPIError(status: 503, code: "PLAYERS_DISABLED", message: "off"))
        XCTAssertTrue(model.cards.isEmpty)
        XCTAssertTrue(model.unavailable)
        XCTAssertFalse(model.isStreaming)
        clock.advance(ms: 60_000)
        XCTAssertEqual(feed.allSubscriptions, 1)
    }

    func testUnauthorizedHides() async {
        let model = make()
        feed.disconnectAll?(ServerPlayerAPIError(status: 401, message: "no"))
        XCTAssertTrue(model.unavailable)
        XCTAssertTrue(model.cards.isEmpty)
        let forbidden = make()
        feed.disconnectAll?(ServerPlayerAPIError(status: 403, message: "no"))
        XCTAssertTrue(forbidden.unavailable)
    }

    func testOtherFailuresKeepRetryingAndKeepCards() async {
        let model = make()
        await send([player("lounge", .playing)])
        feed.disconnectAll?(URLError(.networkConnectionLost))
        XCTAssertFalse(model.unavailable)
        XCTAssertEqual(model.cards.count, 1)
        clock.advance(ms: 1500)
        XCTAssertEqual(feed.allSubscriptions, 2)
    }

    func testRefusalIsForgottenAfterLeavingHome() async {
        let model = make()
        feed.disconnectAll?(ServerPlayerAPIError(status: 401, message: "no"))
        model.isVisible = false
        XCTAssertFalse(model.unavailable)
        model.isVisible = true
        XCTAssertTrue(model.isStreaming)
    }

    func testNoPlayersLiveShowsNothing() async {
        let model = make()
        await send([player("lounge", .stopped)])
        XCTAssertTrue(model.cards.isEmpty)
        XCTAssertNil(model.cards.first)
    }

    // MARK: Foreground and visibility

    func testStreamsOnlyWhileVisibleAndForeground() async {
        let model = make()
        XCTAssertTrue(model.isStreaming)
        await send([player("lounge", .playing)])
        model.isForeground = false
        XCTAssertFalse(model.isStreaming)
        XCTAssertEqual(feed.allClosed, 1)
        XCTAssertEqual(feed.positionClosed, ["lounge"])
        XCTAssertTrue(model.cards.isEmpty)
        model.isVisible = false
        model.isForeground = true
        XCTAssertFalse(model.isStreaming)
        model.isVisible = true
        XCTAssertTrue(model.isStreaming)
        XCTAssertEqual(feed.allSubscriptions, 2)
        // A fresh stream starts its sequence over.
        await send([player("lounge", .playing)], sequence: 1)
        XCTAssertEqual(model.cards.count, 1)
    }

    func testIneligibleStopsTheStream() {
        let model = make()
        model.isEligible = false
        XCTAssertFalse(model.isStreaming)
        XCTAssertEqual(feed.allClosed, 1)
    }

    // MARK: Progress and artwork

    private func tick(_ id: String, position: Double, sequence: Int, entry: String? = "e1", duration: Double? = 100, revision: Int = 1) async {
        feed.positionHandlers[id]?(.position(ServerPlayerPositionEvent(
            playerID: id, revision: revision, currentEntryID: entry, position: position, duration: duration,
            observedAt: "2026-12-16T12:00:00Z", workerInstance: worker, sequence: sequence
        )))
        await settle()
    }

    func testProgressStartsFromSnapshotAndFollowsPositionEvents() async {
        let model = make()
        await send([player("lounge", .playing, position: 25)])
        XCTAssertEqual(model.cards.first?.progress, .init(position: 25, duration: 100))
        XCTAssertEqual(model.cards.first?.progress?.fraction, 0.25)
        // The per-player stream opens with a snapshot, which sets the worker.
        feed.positionHandlers["lounge"]?(.snapshot(ServerPlayerSnapshotEvent(
            player: player("lounge", .playing, position: 30), workerInstance: worker, sequence: 10
        )))
        await tick("lounge", position: 31, sequence: 11)
        XCTAssertEqual(model.cards.first?.progress?.position, 31)
        // Stale or out-of-order ticks, another track's ticks and a stale revision are dropped.
        await tick("lounge", position: 90, sequence: 11)
        await tick("lounge", position: 90, sequence: 12, entry: "e2")
        await tick("lounge", position: 90, sequence: 13, revision: 0)
        XCTAssertEqual(model.cards.first?.progress?.position, 31)
        await tick("lounge", position: 40, sequence: 14, duration: nil)
        XCTAssertEqual(model.cards.first?.progress, .init(position: 40, duration: 100))
    }

    func testTicksBeforeTheStreamSnapshotAreIgnored() async {
        let model = make()
        await send([player("lounge", .playing, position: 25)])
        await tick("lounge", position: 50, sequence: 1)
        XCTAssertEqual(model.cards.first?.progress?.position, 25)
    }

    func testStreamSnapshotChecks() async {
        let model = make()
        await send([player("lounge", .playing, revision: 5, position: 25)])
        let stale = ServerPlayerSnapshotEvent(player: player("lounge", .playing, revision: 4, position: 99), workerInstance: worker, sequence: 3)
        feed.positionHandlers["lounge"]?(.snapshot(stale))
        await settle()
        XCTAssertEqual(model.cards.first?.progress?.position, 25)
        feed.positionHandlers["lounge"]?(.snapshot(ServerPlayerSnapshotEvent(player: player("other", .playing), workerInstance: worker, sequence: 4)))
        // Another worker, or an older sequence, is not taken.
        feed.positionHandlers["lounge"]?(.snapshot(ServerPlayerSnapshotEvent(player: player("lounge", .playing, revision: 5, position: 60), workerInstance: "w2", sequence: 5)))
        feed.positionHandlers["lounge"]?(.snapshot(ServerPlayerSnapshotEvent(player: player("lounge", .playing, revision: 5, position: 60), workerInstance: worker, sequence: 2)))
        await settle()
        XCTAssertEqual(model.cards.first?.progress?.position, 25)
    }

    func testNewTrackResetsProgressFromTheSnapshot() async {
        let model = make()
        await send([player("lounge", .playing, position: 80)])
        await snapshot(player("lounge", .playing, revision: 2, current: "e2", position: 3), sequence: 2)
        XCTAssertEqual(model.cards.first?.progress?.position, 3)
        XCTAssertEqual(model.cards.first?.title, "Second")
    }

    func testUnknownDurationHasNoFraction() async {
        let model = make()
        await send([player("lounge", .playing, duration: nil)])
        XCTAssertNil(model.cards.first?.progress?.fraction)
        XCTAssertEqual(PlayingElsewhereModel.Progress(position: 500, duration: 100).fraction, 1)
    }

    func testPositionStreamDropIsNotFatalAndReopens() async {
        let model = make()
        await send([player("lounge", .playing)])
        feed.positionDisconnects["lounge"]?(URLError(.networkConnectionLost))
        XCTAssertEqual(model.cards.count, 1)
        await snapshot(player("lounge", .playing, revision: 2), sequence: 2)
        XCTAssertEqual(feed.positionSubscribed, ["lounge", "lounge"])
    }

    func testArtworkLoadsOncePerTrackAndFillsTheCard() async {
        let model = make()
        await send([player("lounge", .playing)])
        await settleUntil { model.cards.first?.artworkURL != nil }
        XCTAssertEqual(model.cards.first?.artworkURL, URL(string: "https://x.test/t1.jpg"))
        await snapshot(player("lounge", .playing, revision: 2), sequence: 2)
        XCTAssertEqual(loaded, ["t1"])
    }

    func testMissingArtworkIsNotRetried() async {
        let model = PlayingElsewhereModel(transport: feed, schedule: clock.schedule) { [unowned self] track, _ in
            loaded.append(track)
            return nil
        }
        model.isEligible = true
        model.isVisible = true
        await send([player("lounge", .playing)])
        await snapshot(player("lounge", .playing, revision: 2), sequence: 2)
        XCTAssertNil(model.cards.first?.artworkURL)
        XCTAssertEqual(loaded, ["t1"])
    }

    // MARK: Words

    func testHeadingAndSpokenLabel() {
        var card = PlayingElsewhereModel.Card(
            id: "lounge", playerName: "Lounge", status: .playing, title: "Track", artist: "Artist", progress: .init(position: 25, duration: 100)
        )
        XCTAssertEqual(PlayingElsewhereText.heading(card), "PLAYING IN LOUNGE")
        XCTAssertEqual(PlayingElsewhereText.spoken(card), "Playing in Lounge: Track by Artist, 25 percent through")
        card.status = .paused
        card.progress = nil
        XCTAssertEqual(PlayingElsewhereText.spoken(card), "Paused in Lounge: Track by Artist")
    }
}
