import Foundation
@testable import GroovenetAPI
import Observation
import XCTest

// A translation of `packages/groovenet-client/src/serverPlayerSession.test.ts`.

@available(macOS 14, iOS 17, *)
@MainActor
final class Harness {
    let api = FakePlayerTransport()
    let clock = ManualClock()
    var session: ServerPlayerSession

    init(
        id: String = "lounge",
        reconnectDelay: TimeInterval = 1.5,
        onJoined: (@MainActor () -> Void)? = nil,
        disconnectMessage: (@MainActor (Error?) -> String)? = nil,
        onDisconnect: (@MainActor (Error?) -> Void)? = nil,
        devices: Bool = true
    ) {
        session = Self.build(
            api: api,
            clock: clock,
            id: id,
            reconnectDelay: reconnectDelay,
            onJoined: onJoined,
            disconnectMessage: disconnectMessage,
            onDisconnect: onDisconnect,
            devices: devices
        )
        session.start()
    }

    func makeSession(id: String = "lounge") -> ServerPlayerSession {
        Self.build(api: api, clock: clock, id: id)
    }

    static func build(
        api: FakePlayerTransport,
        clock: ManualClock,
        id: String = "lounge",
        reconnectDelay: TimeInterval = 1.5,
        onJoined: (@MainActor () -> Void)? = nil,
        disconnectMessage: (@MainActor (Error?) -> String)? = nil,
        onDisconnect: (@MainActor (Error?) -> Void)? = nil,
        devices: Bool = true
    ) -> ServerPlayerSession {
        ServerPlayerSession(
            id: id,
            transport: api,
            options: ServerPlayerSessionOptions(
                reconnectDelay: reconnectDelay,
                onJoined: onJoined,
                disconnectMessage: disconnectMessage,
                onDisconnect: onDisconnect,
                devices: devices,
                schedule: clock.schedule,
                now: { clock.now }
            )
        )
    }

    var view: ServerPlayerSessionView { session.view }

    func receive(_ event: ServerPlayerStreamEvent) { api.receive?(event) }

    func snapshot(_ revision: Int = 3, _ sequence: Int = 1, _ worker: String = workerA, _ id: String = "lounge") {
        receive(.snapshot(.init(player: player(id, revision), workerInstance: worker, sequence: sequence)))
    }

    func snapshot(of player: ServerPlayer, _ sequence: Int = 1) {
        receive(.snapshot(.init(player: player, workerInstance: workerA, sequence: sequence)))
    }
}

@available(macOS 14, iOS 17, *)
@MainActor
final class ServerPlayerSessionTests: XCTestCase {
    private func position(sequence: Int = 2) -> ServerPlayerPositionEvent {
        ServerPlayerPositionEvent(
            playerID: "lounge",
            revision: 3,
            currentEntryID: entryA,
            position: 20,
            duration: nil,
            observedAt: "now",
            workerInstance: workerA,
            sequence: sequence
        )
    }

    // MARK: Remote player observations

    func testRequiresAFirstMatchingSnapshotAndFencesIdentityWorkerRevisionEntryAndSequence() async {
        let h = Harness()
        h.receive(.position(position()))
        h.snapshot(3, 1, workerA, "aswitch")
        XCTAssertNil(h.view.player)
        h.snapshot()
        await until { h.view.devices == [device] }
        var other = position()
        other.workerInstance = workerB
        h.receive(.position(other))
        h.snapshot(2, 2)
        h.snapshot(10, 1)
        XCTAssertEqual(h.view.player?.revision, 3)
        var event = position(sequence: 3)
        event.playerID = "aswitch"
        h.receive(.position(event))
        event = position(sequence: 4)
        event.revision = 2
        h.receive(.position(event))
        event = position(sequence: 5)
        event.currentEntryID = entryB
        h.receive(.position(event))
        XCTAssertEqual(h.view.player?.state.position, 12)
        h.receive(.position(position(sequence: 6)))
        XCTAssertEqual(h.view.player?.state.position, 20)
        XCTAssertNil(h.view.player?.state.duration)
        h.snapshot(3, 7, workerA, "aswitch")
        XCTAssertEqual(h.view.player?.id, "lounge")
    }

    func testViewChangesAreObservable() {
        let h = Harness()
        final class Flag: @unchecked Sendable { var raised = false }
        let changed = Flag()
        withObservationTracking { _ = h.session.view } onChange: { changed.raised = true }
        h.snapshot()
        XCTAssertTrue(changed.raised)
    }

    func testReconnectsForANewSnapshotAndAcceptsRestartCheckpointsWithLowerRevisions() async {
        let h = Harness()
        h.snapshot()
        let oldReceive = h.api.receive!
        let oldDisconnect = h.api.disconnect!
        h.api.disconnect?(nil)
        XCTAssertFalse(h.view.connected)
        XCTAssertEqual(h.view.problem, ServerPlayerSession.connectionLost)
        await h.session.command(.play())
        XCTAssertTrue(h.api.commands.isEmpty)
        h.clock.advance(ms: 1500)
        XCTAssertEqual(h.api.subscribeCount, 2)
        oldReceive(.snapshot(.init(player: player("lounge", 99), workerInstance: workerA, sequence: 99)))
        oldDisconnect(nil)
        h.snapshot(0, 0, workerB)
        XCTAssertEqual(h.view.player?.revision, 0)
        XCTAssertNil(h.view.problem)
        XCTAssertTrue(h.api.commands.isEmpty)
        XCTAssertTrue(h.view.connected)
        h.session.close()
        h.snapshot(5, 8)
        h.api.disconnect?(nil)
        h.clock.advance(ms: 2000)
        XCTAssertEqual(h.api.subscribeCount, 2)
    }

    func testRetainsANewerCommandRevisionAcrossReconnectsToTheSameWorker() async {
        let h = Harness()
        h.snapshot()
        await h.session.command(.pause)
        h.api.disconnect?(nil)
        h.clock.advance(ms: 1500)
        h.snapshot(3)
        XCTAssertFalse(h.view.connected)
        h.snapshot(4, 2)
        XCTAssertTrue(h.view.connected)
    }

    func testFencesOutstandingDeviceAndRefreshResponsesAfterClosing() async {
        let h = Harness()
        let devices = Deferred<[ServerPlayerDevice]>()
        h.api.deviceReplies.once(.deferred(devices))
        h.snapshot()
        await until { h.api.deviceReplies.calls == 1 }
        h.session.close()
        devices.resolve([device])
        await drain()
        XCTAssertEqual(h.view.devices, [])
        h.api.gets.fallback = .value(player("lounge", 99))
        await h.session.refresh()
        XCTAssertEqual(h.view.player?.revision, 3)
        h.api.gets.fallback = .failure(TestError("offline"))
        await h.session.refresh()
        XCTAssertNil(h.view.problem)
    }

    func testSurfacesOutputAndRefreshFailuresAndNeverLowersRevisions() async {
        let h = Harness()
        h.api.deviceReplies.once(.failure(TestError("devices offline")))
        h.snapshot()
        await until { h.view.problem != nil }
        XCTAssertEqual(h.view.problem, "Outputs unavailable: devices offline")
        h.api.gets.fallback = .value(player("lounge", 1))
        await h.session.refresh()
        XCTAssertEqual(h.view.player?.revision, 3)
        h.api.gets.once(.failure(OpaqueError()))
        await h.session.refresh()
        XCTAssertEqual(h.view.problem, "Refresh failed: Player request failed")
    }

    func testRunsOnTheDefaultOptions() async {
        let api = FakePlayerTransport()
        let session = ServerPlayerSession(id: "lounge", transport: api)
        session.start()
        api.receive?(.snapshot(.init(player: player(), workerInstance: workerA, sequence: 1)))
        let updated = await session.command(.pause)
        XCTAssertEqual(updated?.revision, 4)
        session.close()
    }

    func testRefreshBeforeAnySnapshotTakesTheFetchedPlayer() async {
        let h = Harness()
        await h.session.refresh()
        XCTAssertEqual(h.view.player?.revision, 3)
        XCTAssertFalse(h.view.connected)
    }

    func testExecuteWithoutAHeldPlayerAppliesTheResult() async throws {
        let h = Harness()
        let outcome = try await h.session.execute(.pause, expectedRevision: 0)
        XCTAssertEqual(outcome.player.revision, 4)
        XCTAssertEqual(h.view.player?.revision, 4)
    }

    // MARK: Shared player commands

    func testSerializesCommandsSendsStableIDsWithoutARevisionAndRejectsStaleResponses() async {
        let h = Harness()
        h.snapshot()
        let reply = Deferred<ServerPlayerCommandResult>()
        h.api.commandReplies.once(.deferred(reply))
        let pending = Task { await h.session.command(.queueRemove(entryID: entryB)) }
        await until { h.api.commands.count == 1 }
        await h.session.command(.next())
        XCTAssertEqual(h.view.problem, "Still waiting for The last command (0 s). Try again when it finishes.")
        h.snapshot(8, 4)
        reply.resolve(result(4))
        _ = await pending.value
        XCTAssertEqual(h.view.player?.revision, 8)
        XCTAssertEqual(h.api.commands.map(\.id), ["lounge"])
        XCTAssertEqual(h.api.commandBodies, [json(["type": "queue.remove", "entry_id": entryB])])
        await h.session.command(.pause)
        XCTAssertEqual(h.api.commandBodies.last, json(["type": "pause"]))
    }

    func testTwoSessionsActFromTheSameSnapshotAndConvergeOnTheNewerState() async {
        let h = Harness()
        h.snapshot()
        let other = h.makeSession()
        other.start()
        let receiveOther = h.api.receive!
        receiveOther(.snapshot(.init(player: player(), workerInstance: workerA, sequence: 1)))
        h.api.commandReplies.once(.value(result(4)))
        h.api.commandReplies.once(.value(result(5)))
        await h.session.command(.pause)
        await other.command(.queueRemove(entryID: entryB))
        XCTAssertEqual(h.api.commandBodies, [
            json(["type": "pause"]),
            json(["type": "queue.remove", "entry_id": entryB]),
        ])
        receiveOther(.snapshot(.init(player: player("lounge", 5), workerInstance: workerA, sequence: 2)))
        XCTAssertEqual(other.view.player?.revision, 5)
        XCTAssertNil(other.view.problem)
        other.close()
    }

    func testRequiresAnExplicitAcknowledgementForUnknownOrOccupiedSpeakers() async {
        for code in [ServerPlayerErrorCode.availabilityUnknown, ServerPlayerErrorCode.speakerOccupied] {
            let h = Harness()
            h.snapshot()
            h.api.commandReplies.once(.failure(failure(code)))
            await h.session.command(.play())
            XCTAssertEqual(h.view.acknowledgement, ServerPlayerAcknowledgement(command: .play(), code: code, revision: 3))
            await h.session.acknowledge()
            let flag = code == ServerPlayerErrorCode.availabilityUnknown ? "allow_unknown" : "takeover"
            XCTAssertEqual(h.api.commandBodies.last, json(["type": "play", flag: true]))
            h.session.dismissAcknowledgement()
            XCTAssertNil(h.view.acknowledgement)
        }
    }

    func testExposesPartialTransfers() async {
        for error in [nil, ServerPlayerTransfer.Failure(code: "ENGINE_FAILURE", message: "Failed attachment")] {
            let h = Harness()
            h.snapshot()
            h.api.commandReplies.once(.value(ServerPlayerCommandResult(
                player: player("lounge", 4),
                transfer: ServerPlayerTransfer(fromPlayer: player("aswitch"), detached: true, attached: false, error: error)
            )))
            await h.session.command(.outputTransfer(
                fromPlayerID: "aswitch",
                fromRevision: 3,
                outputID: "speaker",
                play: true
            ))
            let reason = error?.message ?? "Playback did not attach."
            XCTAssertEqual(
                h.view.problem,
                "Transfer partially completed: source detached=true, destination attached=false. \(reason) Review both players before another action."
            )
        }
    }

    func testTreatsDeliberateNonPlayingTransfersAsCompleteAndKeepsPlaybackFailures() async {
        let h = Harness()
        var failed = player("lounge", 4)
        failed.state.error = ServerPlayerErrorState(code: "FAIL", message: "Receiver lost")
        failed.state.status = .error
        h.snapshot()
        h.api.commandReplies.once(.value(ServerPlayerCommandResult(
            player: failed,
            transfer: ServerPlayerTransfer(fromPlayer: player("aswitch"), detached: true, attached: false, error: nil)
        )))
        await h.session.command(.outputTransfer(fromPlayerID: "aswitch", fromRevision: 3, outputID: "speaker", play: false))
        XCTAssertNil(h.view.problem)
        XCTAssertEqual(h.view.player?.state.error?.code, "FAIL")
    }

    func testFencesCommandSuccessAndFailureAfterTheSubscriptionCloses() async {
        let h = Harness()
        h.snapshot()
        let failing = Deferred<ServerPlayerCommandResult>()
        h.api.commandReplies.once(.deferred(failing))
        let pending = Task { await h.session.command(.stop) }
        await until { h.api.commands.count == 1 }
        h.session.close()
        failing.reject(TestError("offline"))
        let stopped = await pending.value
        XCTAssertNil(stopped)
        h.session.start()
        h.snapshot()
        let succeeding = Deferred<ServerPlayerCommandResult>()
        h.api.commandReplies.once(.deferred(succeeding))
        let next = Task { await h.session.command(.play()) }
        await until { h.api.commands.count == 2 }
        h.session.close()
        succeeding.resolve(result(10))
        let played = await next.value
        XCTAssertNil(played)
        XCTAssertEqual(h.view.player?.revision, 3)
    }

    func testIgnoresDeviceErrorsAfterCloseAndOffersNoAcknowledgementForQueueEdits() async {
        let h = Harness()
        let devices = Deferred<[ServerPlayerDevice]>()
        h.api.deviceReplies.once(.deferred(devices))
        h.snapshot()
        await until { h.api.deviceReplies.calls == 1 }
        h.session.close()
        devices.reject(TestError("Late error"))
        await drain()
        XCTAssertNil(h.view.problem)
        h.session.start()
        h.snapshot()
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        await h.session.command(.queueClear)
        XCTAssertNil(h.view.acknowledgement)
    }

    func testReplaysTheShownConfirmEvenAfterTheDialogClearedIt() async throws {
        let h = Harness()
        h.snapshot()
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        await h.session.command(.play())
        let shown = try XCTUnwrap(h.view.acknowledgement)
        h.session.dismissAcknowledgement()
        await h.session.acknowledge(shown)
        XCTAssertEqual(h.api.commands.count, 2)
        XCTAssertEqual(h.api.commandBodies.last, json(["type": "play", "allow_unknown": true]))
    }

    func testOffersTheConfirmOnlyOnceItCanBeActedOn() async {
        let h = Harness()
        h.snapshot()
        let refresh = Deferred<ServerPlayer>()
        h.api.gets.once(.deferred(refresh))
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.speakerOccupied)))
        let sending = Task { await h.session.command(.play()) }
        await until { h.api.gets.calls == 1 }
        XCTAssertTrue(h.view.busy)
        XCTAssertNil(h.view.acknowledgement, "a confirm now would be refused as busy")
        refresh.resolve(player())
        _ = await sending.value
        XCTAssertFalse(h.view.busy)
        XCTAssertEqual(h.view.acknowledgement?.code, ServerPlayerErrorCode.speakerOccupied)
        await h.session.acknowledge()
        XCTAssertEqual(h.api.commands.count, 2)
    }

    func testOffersNoConfirmWhenTheStreamDropsDuringTheRefresh() async {
        let h = Harness()
        h.snapshot()
        let refresh = Deferred<ServerPlayer>()
        h.api.gets.once(.deferred(refresh))
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        let sending = Task { await h.session.command(.play()) }
        await until { h.api.gets.calls == 1 }
        h.api.disconnect?(nil)
        refresh.resolve(player())
        _ = await sending.value
        XCTAssertNil(h.view.acknowledgement)
    }

    func testFencesAnAcknowledgementWhenAnotherSessionChangesThePlayer() async {
        let h = Harness()
        await h.session.acknowledge()
        XCTAssertTrue(h.api.commands.isEmpty)
        h.snapshot()
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        await h.session.command(.play())
        h.snapshot(4, 2)
        await h.session.acknowledge()
        XCTAssertEqual(h.api.commands.count, 1)
        XCTAssertNil(h.view.acknowledgement)
        XCTAssertEqual(
            h.view.problem,
            "Player changed while awaiting acknowledgement. Review its output and repeat the action."
        )
    }

    func testAcknowledgesByReplayingTheCompleteAtomicReplacement() async {
        for code in [ServerPlayerErrorCode.availabilityUnknown, ServerPlayerErrorCode.speakerOccupied] {
            let h = Harness()
            h.snapshot()
            h.api.commandReplies.once(.failure(failure(code)))
            let replacement = ServerPlayerCommand.queueReplace(QueueReplacement(
                entries: [ReplacementEntry(id: entryB, trackID: "track", friendID: 1)],
                currentEntryID: entryB,
                position: 42,
                play: true
            ))
            await h.session.command(replacement)
            XCTAssertEqual(h.view.acknowledgement?.command, replacement)
            XCTAssertNil(h.view.acknowledgement?.expectedRevision)
            await h.session.acknowledge()
            let flag = code == ServerPlayerErrorCode.availabilityUnknown ? "allow_unknown" : "takeover"
            XCTAssertEqual(h.api.commandBodies.last, json([
                "type": "queue.replace",
                "entries": [["id": entryB, "track_id": "track", "friend_id": 1]],
                "current_entry_id": entryB,
                "position": 42,
                "play": true,
                flag: true,
            ]))
        }
    }

    func testPreservesAnExplicitRevisionWhenAcknowledgingAConditionalReplacement() async {
        let h = Harness()
        h.snapshot()
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        await h.session.command(.queueReplace(QueueReplacement(entries: [], play: true)), expectedRevision: 3)
        XCTAssertEqual(h.view.acknowledgement?.expectedRevision, 3)
        await h.session.acknowledge()
        XCTAssertEqual(h.api.commandBodies.last, json([
            "type": "queue.replace",
            "entries": [Any](),
            "play": true,
            "allow_unknown": true,
            "expected_revision": 3,
        ]))
    }

    func testNeverTreatsAnEnqueueOnlyReplacementAsAConnectionRequest() async {
        let h = Harness()
        h.snapshot()
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        await h.session.command(.queueReplace(QueueReplacement(entries: [], play: false)))
        XCTAssertNil(h.view.acknowledgement)
    }

    // MARK: Joining a server (#793)

    private let tracks = [PlayerTrackRef(trackID: "t0", friendID: 1)]
    private var joinBody: NSObject { json(["type": "session.join", "tracks": [["track_id": "t0", "friend_id": 1]]]) }

    private func added(_ status: ServerPlayerStatus, _ extra: String...) -> ServerPlayerCommandResult {
        var p = player("lounge", 4)
        p.state.status = status
        for (n, id) in extra.enumerated() {
            p.state.queue.append(ServerQueueEntry(id: id, trackID: "t\(n)", friendID: 1, title: "New", artist: "New"))
        }
        return ServerPlayerCommandResult(player: p)
    }

    func testJoinWaitsForAFreshSnapshotThenAppendsOnce() async {
        let h = Harness()
        var live = player()
        live.state.status = .playing
        h.api.commandReplies.once(.value(added(.playing, newEntry)))
        let joining = Task { await h.session.join(tracks) }
        await drain()
        XCTAssertTrue(h.api.commands.isEmpty)
        h.snapshot(of: live)
        let joined = await joining.value
        XCTAssertTrue(joined)
        XCTAssertEqual(h.api.commandBodies, [joinBody])
    }

    func testJoinPlaysTheFirstAppendedEntryWhenTheServerWasIdle() async {
        let h = Harness()
        var idle = player()
        idle.state.status = .stopped
        h.snapshot(of: idle)
        h.api.commandReplies.once(.value(added(.playing, newEntry)))
        let joined = await h.session.join(tracks)
        XCTAssertTrue(joined)
        XCTAssertEqual(h.api.commandBodies, [joinBody])
        XCTAssertEqual(h.view.player?.state.queue.last?.id, newEntry)
    }

    func testJoinIsRetainedForAcknowledgementAndReportsSuccessOnlyAfterItCommits() async {
        var joins = 0
        let h = Harness(onJoined: { joins += 1 })
        var idle = player()
        idle.state.currentEntryID = nil
        h.snapshot(of: idle)
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        let joined = await h.session.join(tracks)
        XCTAssertFalse(joined)
        XCTAssertEqual(joins, 0)
        XCTAssertEqual(h.view.acknowledgement?.command, .sessionJoin(tracks: tracks))
        h.api.commandReplies.once(.value(added(.playing, newEntry)))
        await h.session.acknowledge()
        XCTAssertEqual(h.api.commandBodies.last, json([
            "type": "session.join",
            "tracks": [["track_id": "t0", "friend_id": 1]],
            "allow_unknown": true,
            "expected_revision": idle.revision,
        ]))
        XCTAssertEqual(joins, 1)
    }

    func testJoinFailsWithoutSendingForNoTracksAFailedAppendOrAClosedSession() async {
        let h = Harness()
        let empty = await h.session.join([])
        XCTAssertFalse(empty)
        h.snapshot()
        h.api.commandReplies.once(.failure(TestError("offline")))
        let failed = await h.session.join(tracks)
        XCTAssertFalse(failed)
        XCTAssertEqual(h.api.commands.count, 1)
        let waiting = h.makeSession(id: "aswitch")
        waiting.start()
        let pending = Task { await waiting.join(tracks) }
        await drain()
        waiting.close()
        let closed = await pending.value
        XCTAssertFalse(closed)
        let ready = await waiting.ready()
        XCTAssertFalse(ready)
    }

    func testReadyIsImmediateOnceASnapshotIsHeld() async {
        let h = Harness()
        h.snapshot()
        let ready = await h.session.ready()
        XCTAssertTrue(ready)
    }

    func testClassifiesIdleAndLiveSessions() {
        var p = player()
        XCTAssertEqual([p.isIdle, p.isLive], [false, true])
        p.state.status = .ended
        XCTAssertEqual([p.isIdle, p.isLive], [true, false])
        p.state.status = .stopped
        XCTAssertTrue(p.isIdle)
        p.state.status = .playing
        p.state.currentEntryID = nil
        XCTAssertTrue(p.isIdle)
        p.state.status = .loading
        XCTAssertTrue(p.isLive)
    }

    // MARK: Server volume

    func testSendsTheLatestVolumeOnceAnInFlightCommandFinishesAndSkipsAnUnchangedOne() async {
        let h = Harness()
        h.snapshot()
        let reply = Deferred<ServerPlayerCommandResult>()
        h.api.commandReplies.once(.deferred(reply))
        let pending = Task { await h.session.command(.pause) }
        await until { h.api.commands.count == 1 }
        h.session.setVolume(40)
        h.session.setVolume(45)
        XCTAssertEqual(h.api.commands.count, 1)
        reply.resolve(result(4))
        _ = await pending.value
        await until { h.api.commands.count == 2 }
        XCTAssertEqual(h.api.commandBodies, [
            json(["type": "pause"]),
            json(["type": "volume", "volume": 45]),
        ])
        await until { !h.view.busy }
        h.session.setVolume(30)
        await drain()
        XCTAssertEqual(h.api.commands.count, 2)
    }

    func testHoldsAVolumeChangeUntilConnected() async {
        let h = Harness()
        h.session.setVolume(50)
        await drain()
        XCTAssertTrue(h.api.commands.isEmpty)
    }

    func testClearsAPassingProblemAndADismissedConfirmTakesItsRejectionWithIt() async {
        let h = Harness()
        h.snapshot()
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        await h.session.command(.play())
        XCTAssertEqual(h.view.problem, "AVAILABILITY_UNKNOWN")
        h.session.dismissAcknowledgement()
        XCTAssertNil(h.view.problem)
        await h.session.command(.pause)
        h.session.close()
        h.session.start()
        await h.session.command(.pause)
        XCTAssertEqual(h.view.problem, "Wait for a fresh server snapshot before trying the action again.")
        h.session.dismissProblem()
        XCTAssertNil(h.view.problem)
    }

    // MARK: Play here and joining rules

    func testUpcomingTracksSendsTheCurrentTrackOnwardAndNothingAfterAFinishedQueue() {
        XCTAssertEqual(upcomingTracks(playlist: ["a", "b", "c"], currentTrackIndex: 1, hasFinishedTrack: false), ["b", "c"])
        XCTAssertEqual(upcomingTracks(playlist: ["a", "b"], currentTrackIndex: nil, hasFinishedTrack: false), ["a", "b"])
        XCTAssertEqual(upcomingTracks(playlist: ["a", "b"], currentTrackIndex: nil, hasFinishedTrack: true), [])
        XCTAssertEqual(upcomingTracks(playlist: ["a"], currentTrackIndex: 5, hasFinishedTrack: false), [])
    }

    func testPlaysHereWithoutSendingTheServerACommand() async {
        let h = Harness()
        h.snapshot()
        h.session.playHere()
        XCTAssertTrue(h.api.commands.isEmpty)
        XCTAssertEqual(h.api.closeCount, 1)
        let ready = await h.session.ready()
        XCTAssertFalse(ready)
        await h.session.command(.pause)
        XCTAssertTrue(h.api.commands.isEmpty)
    }

    // MARK: Session options

    func testReconnectsOnTheConfiguredDelayAndWordsTheProblemFromWhatEndedTheStream() async {
        var lost: [String] = []
        let h = Harness(
            reconnectDelay: 1,
            disconnectMessage: { "lost: \(($0 as? TestError)?.message ?? "?")" },
            onDisconnect: { lost.append(($0 as? TestError)?.message ?? "?") }
        )
        h.snapshot()
        h.api.disconnect?(TestError("offline"))
        XCTAssertEqual(h.view.problem, "lost: offline")
        XCTAssertEqual(lost, ["offline"])
        h.clock.advance(ms: 999)
        XCTAssertEqual(h.api.subscribeCount, 1)
        h.clock.advance(ms: 1)
        XCTAssertEqual(h.api.subscribeCount, 2)
        h.snapshot(3, 1, workerB)
        XCTAssertNil(h.view.problem)
    }

    func testLeavesTheOutputsAloneWhenAskedNotToFetchThem() async {
        let h = Harness(devices: false)
        h.snapshot()
        await h.session.refresh()
        await h.session.command(.pause)
        await drain()
        XCTAssertEqual(h.api.deviceReplies.calls, 0)
        XCTAssertEqual(h.view.devices, [])
    }

    func testObservesWithoutMarkingAHeldViewDisconnected() async {
        let h = Harness()
        h.snapshot()
        h.session.close()
        h.session.observe()
        XCTAssertTrue(h.view.connected)
        XCTAssertEqual(h.api.subscribeCount, 2)
        h.session.close()
        h.api.disconnect?(nil)
        h.clock.advance(ms: 2000)
        XCTAssertEqual(h.api.subscribeCount, 2)
    }

    func testClosingCancelsAPendingReconnect() async {
        let h = Harness()
        h.snapshot()
        h.api.disconnect?(nil)
        XCTAssertEqual(h.clock.pending, 1)
        h.session.close()
        XCTAssertEqual(h.clock.pending, 0)
    }

    func testTheDefaultScheduleRunsAfterTheDelayUnlessCancelled() async throws {
        var fired: [String] = []
        _ = sleepingSchedule(0) { fired.append("ran") }
        let cancel = sleepingSchedule(0.05) { fired.append("cancelled") }
        cancel()
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertEqual(fired, ["ran"])
    }

    // MARK: One-shot load and strict execution

    func testLoadsOnceAsProofOfConnectionNeverReplacingANewerPlayerAndRefusesOnceClosed() async throws {
        let h = Harness()
        h.api.gets.once(.value(player("lounge", 5)))
        let first = try await h.session.load()
        XCTAssertEqual(first.revision, 5)
        XCTAssertTrue(h.view.connected)
        h.api.gets.once(.value(player("lounge", 2)))
        let second = try await h.session.load()
        XCTAssertEqual(second.revision, 5)
        h.session.close()
        do {
            try await h.session.load()
            XCTFail("expected closed")
        } catch {
            XCTAssertEqual(error as? ServerPlayerSessionError, .closed)
            XCTAssertEqual(error.localizedDescription, "Server player session is closed.")
        }
    }

    func testExecuteReturnsTheWholeResultWithTheRevisionItWasGivenAndTracksPending() async throws {
        let h = Harness()
        try await h.session.load()
        let transfer = ServerPlayerTransfer(fromPlayer: player("aswitch"), detached: true, attached: true, error: nil)
        let reply = Deferred<ServerPlayerCommandResult>()
        h.api.commandReplies.once(.deferred(reply))
        let running = Task { try await h.session.execute(.pause, expectedRevision: 3) }
        await until { h.api.commands.count == 1 }
        XCTAssertTrue(h.view.busy)
        XCTAssertEqual(h.view.pending?.type, .pause)
        reply.resolve(ServerPlayerCommandResult(player: player("lounge", 4), transfer: transfer))
        let outcome = try await running.value
        XCTAssertEqual(outcome.transfer, transfer)
        XCTAssertEqual(h.api.commandBodies, [json(["type": "pause", "expected_revision": 3])])
        XCTAssertFalse(h.view.busy)
        XCTAssertNil(h.view.pending)
        XCTAssertEqual(h.view.player?.revision, 4)
    }

    func testExecuteThrowsWhatTheTransportThrewAfterAFreshLoadAndNeverReplays() async throws {
        let h = Harness()
        try await h.session.load()
        h.api.commandReplies.once(.failure(TestError("REVISION_CONFLICT")))
        h.api.gets.once(.value(player("lounge", 9)))
        do {
            _ = try await h.session.execute(.next(), expectedRevision: 3)
            XCTFail("expected a failure")
        } catch {
            XCTAssertEqual(error as? TestError, TestError("REVISION_CONFLICT"))
        }
        XCTAssertEqual(h.api.commands.count, 1)
        XCTAssertTrue(h.view.connected)
        XCTAssertFalse(h.view.busy)
        XCTAssertEqual(h.view.player?.revision, 9)
    }

    func testExecuteMarksTheSessionDisconnectedWhenTheFreshLoadFailsToo() async throws {
        let h = Harness()
        try await h.session.load()
        h.api.commandReplies.once(.failure(TestError("timeout")))
        h.api.gets.once(.failure(TestError("unreachable")))
        do {
            _ = try await h.session.execute(.next(), expectedRevision: 3)
            XCTFail("expected a failure")
        } catch {
            XCTAssertEqual(error as? TestError, TestError("timeout"))
        }
        XCTAssertFalse(h.view.connected)
    }

    func testExecuteThrowsClosedWhenTheSessionEndsMidCommandLeavingBusyAlone() async throws {
        let h = Harness()
        try await h.session.load()
        let reply = Deferred<ServerPlayerCommandResult>()
        h.api.commandReplies.once(.deferred(reply))
        let pending = Task { try await h.session.execute(.pause, expectedRevision: 3) }
        await until { h.api.commands.count == 1 }
        h.session.close()
        reply.resolve(result(4))
        do {
            _ = try await pending.value
            XCTFail("expected closed")
        } catch {
            XCTAssertEqual(error as? ServerPlayerSessionError, .closed)
        }
        XCTAssertTrue(h.view.busy)
    }

    func testSendsAnExplicitEngineTakeoverWithTheConfirmedRevisionAndRetainsTheAcknowledgement() async {
        let h = Harness()
        h.snapshot()
        h.api.commandReplies.once(.failure(failure(ServerPlayerErrorCode.availabilityUnknown)))
        await h.session.command(.engineStop(), expectedRevision: 3)
        XCTAssertEqual(h.api.commandBodies, [json(["type": "engine.stop", "takeover": true, "expected_revision": 3])])
        XCTAssertEqual(h.view.acknowledgement?.command.type, .engineStop)
        await h.session.acknowledge()
        XCTAssertEqual(h.api.commandBodies.last, json([
            "type": "engine.stop",
            "takeover": true,
            "allow_unknown": true,
            "expected_revision": 3,
        ]))
    }

    // MARK: What the busy lock waits on (#1241)

    func testNamesTheInFlightCommandAndHowLongItHasWaited() async {
        let h = Harness()
        let start = ISO8601DateFormatter().date(from: "2026-11-21T01:47:41Z")!
        h.clock.now = start
        h.snapshot()
        let reply = Deferred<ServerPlayerCommandResult>()
        h.api.commandReplies.once(.deferred(reply))
        let first = Task { await h.session.command(.play()) }
        await until { h.api.commands.count == 1 }
        XCTAssertTrue(h.view.busy)
        XCTAssertEqual(h.view.pending, PendingPlayerCommand(type: .play, since: start))
        h.clock.now = start.addingTimeInterval(22)
        let second = await h.session.command(.outputSelect(outputID: "speaker"))
        XCTAssertNil(second)
        XCTAssertEqual(h.api.commands.count, 1)
        XCTAssertEqual(
            h.view.problem,
            "Still waiting for Play (22 s) while the server reaches the speaker. Try again when it finishes."
        )
        reply.resolve(result(4))
        _ = await first.value
        XCTAssertFalse(h.view.busy)
        XCTAssertNil(h.view.pending)
    }
}
