import Foundation
@testable import GroovenetAPI
import XCTest

// The all-players stream as `PlaybackTargetProvider.tsx` orders it.

@available(macOS 14, iOS 17, *)
@MainActor
final class ServerPlayersObserverTests: XCTestCase {
    private func make() -> (FakePlayerTransport, ManualClock, ServerPlayersObserver) {
        let api = FakePlayerTransport()
        let clock = ManualClock()
        let observer = ServerPlayersObserver(transport: api, schedule: clock.schedule)
        return (api, clock, observer)
    }

    private func players(_ list: [ServerPlayer], _ sequence: Int, _ worker: String = workerA) -> ServerPlayersStreamEvent {
        .players(.init(players: list, workerInstance: worker, sequence: sequence))
    }

    private func snapshot(_ player: ServerPlayer, _ sequence: Int, _ worker: String = workerA) -> ServerPlayersStreamEvent {
        .snapshot(.init(player: player, workerInstance: worker, sequence: sequence))
    }

    func testKeepsTheFirstPlayersEventsWorkerAndSequenceAndFencesStaleSnapshots() {
        let (api, _, observer) = make()
        observer.start()
        XCTAssertFalse(observer.connected)
        api.receiveAll?(snapshot(player("lounge", 9), 5))
        XCTAssertEqual(observer.players, [])
        api.receiveAll?(players([player("lounge", 3)], 4))
        XCTAssertTrue(observer.connected)
        XCTAssertEqual(observer.players.map(\.revision), [3])
        api.receiveAll?(players([], 9))
        XCTAssertEqual(observer.players.count, 1, "only the first players event counts")
        api.receiveAll?(snapshot(player("lounge", 5), 4))
        api.receiveAll?(snapshot(player("lounge", 5), 6, workerB))
        XCTAssertEqual(observer.players.map(\.revision), [3], "stale sequence and other worker are dropped")
        api.receiveAll?(snapshot(player("lounge", 5), 5))
        XCTAssertEqual(observer.players.map(\.revision), [5])
        api.receiveAll?(snapshot(player("lounge", 4), 6))
        XCTAssertEqual(observer.players.map(\.revision), [5], "an older revision never replaces a newer one")
        api.receiveAll?(snapshot(player("aswitch", 1), 7))
        XCTAssertEqual(observer.players.map(\.id), ["lounge", "aswitch"])
    }

    func testReportsADisconnectAndReconnectsForAFreshPlayersEventFromARestartedWorker() {
        let (api, clock, observer) = make()
        observer.start()
        api.receiveAll?(players([player("lounge", 8)], 1))
        let oldReceive = api.receiveAll!
        api.disconnectAll?(TestError("gone"))
        XCTAssertFalse(observer.connected)
        XCTAssertEqual(observer.problem, ServerPlayersObserver.disconnectedMessage)
        XCTAssertEqual(api.closeCount, 1)
        api.disconnectAll?(nil)
        XCTAssertEqual(clock.pending, 1, "a second report of the same loss is ignored")
        clock.advance(ms: 1499)
        XCTAssertEqual(api.subscribeCount, 1)
        clock.advance(ms: 1)
        XCTAssertEqual(api.subscribeCount, 2)
        oldReceive(players([], 50))
        XCTAssertEqual(observer.players.map(\.revision), [8], "the old stream is fenced")
        api.receiveAll?(players([player("lounge", 0)], 0, workerB))
        XCTAssertTrue(observer.connected)
        XCTAssertNil(observer.problem)
        XCTAssertEqual(observer.players.map(\.revision), [0])
    }

    func testClosingStopsEventsAndAPendingReconnect() {
        let (api, clock, observer) = make()
        let stop = observer.start()
        api.receiveAll?(players([player()], 1))
        api.disconnectAll?(nil)
        stop()
        XCTAssertEqual(clock.pending, 0)
        clock.advance(ms: 5000)
        XCTAssertEqual(api.subscribeCount, 1)
        api.receiveAll?(players([], 2, workerB))
        XCTAssertEqual(observer.players.count, 1)
        XCTAssertFalse(observer.connected)
    }

    func testLoadsTheListOnceAndWordsAFailure() async {
        let (api, _, observer) = make()
        await observer.loadPlayers()
        XCTAssertEqual(observer.players.map(\.id), ["lounge"])
        XCTAssertNil(observer.problem)
        api.lists.once(.failure(TestError("offline")))
        await observer.loadPlayers()
        XCTAssertEqual(observer.problem, "offline")
        api.lists.once(.failure(OpaqueError()))
        await observer.loadPlayers()
        XCTAssertEqual(observer.problem, "Server players unavailable")
        await observer.loadPlayers()
        XCTAssertNil(observer.problem)
    }
}
