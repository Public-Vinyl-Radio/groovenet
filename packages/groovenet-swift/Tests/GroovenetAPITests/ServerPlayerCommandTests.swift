import Foundation
@testable import GroovenetAPI
import XCTest

/// Every command in the contract's union, with the JSON it must produce.
let commandCases: [(ServerPlayerCommand, [String: Any])] = [
    (.engineStop(), ["type": "engine.stop", "takeover": true]),
    (.engineStop(allowUnknown: true), ["type": "engine.stop", "takeover": true, "allow_unknown": true]),
    (.rename(name: "Kitchen"), ["type": "rename", "name": "Kitchen"]),
    (.availabilitySet(.allowUnknown), ["type": "availability.set", "availability_policy": "allow_unknown"]),
    (
        .sessionJoin(tracks: [PlayerTrackRef(trackID: "t1", friendID: 2)]),
        ["type": "session.join", "tracks": [["track_id": "t1", "friend_id": 2]]]
    ),
    (
        .sessionJoin(tracks: [PlayerTrackRef(trackID: "t1", friendID: 2)], connect: ConnectOptions(allowUnknown: false, takeover: true)),
        ["type": "session.join", "tracks": [["track_id": "t1", "friend_id": 2]], "allow_unknown": false, "takeover": true]
    ),
    (
        .queueAdd(tracks: [PlayerTrackRef(trackID: "t1", friendID: 2)]),
        ["type": "queue.add", "tracks": [["track_id": "t1", "friend_id": 2]]]
    ),
    (
        .queueAdd(tracks: [PlayerTrackRef(trackID: "t1", friendID: 2)], at: 1),
        ["type": "queue.add", "tracks": [["track_id": "t1", "friend_id": 2]], "at": 1]
    ),
    (.queueRemove(entryID: entryA), ["type": "queue.remove", "entry_id": entryA]),
    (.queueMove(entryID: entryA, to: 0), ["type": "queue.move", "entry_id": entryA, "to": 0]),
    (.queueClear, ["type": "queue.clear"]),
    (
        .queueReplace(QueueReplacement(entries: [ReplacementEntry(trackID: "t1", friendID: 2)])),
        ["type": "queue.replace", "entries": [["track_id": "t1", "friend_id": 2]]]
    ),
    (
        .queueReplace(QueueReplacement(
            entries: [ReplacementEntry(id: entryA, trackID: "t1", friendID: 2)],
            currentEntryID: .some(nil),
            position: 0,
            play: true,
            connect: ConnectOptions(allowUnknown: true)
        )),
        [
            "type": "queue.replace",
            "entries": [["id": entryA, "track_id": "t1", "friend_id": 2]],
            "current_entry_id": NSNull(),
            "position": 0,
            "play": true,
            "allow_unknown": true,
        ]
    ),
    (.play(), ["type": "play"]),
    (.play(entryID: entryB, connect: ConnectOptions(takeover: true)), ["type": "play", "entry_id": entryB, "takeover": true]),
    (.pause, ["type": "pause"]),
    (.resume(), ["type": "resume"]),
    (.stop, ["type": "stop"]),
    (.next(), ["type": "next"]),
    (.previous(), ["type": "previous"]),
    (.seek(seconds: 61.5), ["type": "seek", "seconds": 61.5]),
    (.volume(45), ["type": "volume", "volume": 45]),
    (.outputSelect(outputID: "speaker"), ["type": "output.select", "output_id": "speaker"]),
    (
        .outputTransfer(fromPlayerID: "aswitch", fromRevision: 7, outputID: "speaker", play: true),
        ["type": "output.transfer", "from_player_id": "aswitch", "from_revision": 7, "output_id": "speaker", "play": true]
    ),
    (
        .outputTransfer(fromPlayerID: "aswitch", fromRevision: 7, outputID: "speaker"),
        ["type": "output.transfer", "from_player_id": "aswitch", "from_revision": 7, "output_id": "speaker"]
    ),
]

final class ServerPlayerCommandTests: XCTestCase {
    func testEveryCommandEncodesAsTheContractSpellsIt() throws {
        for (command, expected) in commandCases {
            XCTAssertEqual(try jsonObject(ServerPlayerCommandRequest(command)), json(expected), "\(command)")
        }
        XCTAssertEqual(
            Set(commandCases.map(\.0.type)),
            Set(ServerPlayerCommandType.allCases),
            "every command type has a case"
        )
    }

    func testAddsTheExpectedRevisionBesideTheCommand() throws {
        XCTAssertEqual(
            try jsonObject(ServerPlayerCommandRequest(.seek(seconds: 3), expectedRevision: 12)),
            json(["type": "seek", "seconds": 3, "expected_revision": 12])
        )
    }

    func testOnlyCommandsThatReachForASpeakerConnect() {
        let connecting: Set<ServerPlayerCommandType> = [
            .engineStop, .sessionJoin, .play, .resume, .next, .previous, .outputSelect, .outputTransfer,
        ]
        for (command, _) in commandCases where command.type != .queueReplace {
            XCTAssertEqual(command.connects, connecting.contains(command.type), "\(command)")
        }
        XCTAssertTrue(ServerPlayerCommand.queueReplace(QueueReplacement(entries: [], play: true)).connects)
        XCTAssertFalse(ServerPlayerCommand.queueReplace(QueueReplacement(entries: [], play: false)).connects)
        XCTAssertFalse(ServerPlayerCommand.queueReplace(QueueReplacement(entries: [])).connects)
    }

    func testAcknowledgingAddsAllowUnknownOrTakeoverToConnectingCommands() throws {
        for (command, expected) in commandCases {
            for code in [ServerPlayerErrorCode.availabilityUnknown, ServerPlayerErrorCode.speakerOccupied] {
                var want = expected
                if command.type == .engineStop {
                    if code == ServerPlayerErrorCode.availabilityUnknown { want["allow_unknown"] = true }
                } else if command.connects || command.type == .queueReplace {
                    want[code == ServerPlayerErrorCode.availabilityUnknown ? "allow_unknown" : "takeover"] = true
                }
                XCTAssertEqual(
                    try jsonObject(ServerPlayerCommandRequest(command.acknowledged(code: code))),
                    json(want),
                    "\(command) \(code)"
                )
            }
        }
    }

    func testDecodesUnknownEnumValuesWithoutFailing() throws {
        let decoder = JSONDecoder()
        for status in ["stopped", "loading", "playing", "paused", "ended", "error", "buffering"] {
            let decoded = try decoder.decode(ServerPlayerStatus.self, from: Data("\"\(status)\"".utf8))
            XCTAssertEqual(decoded.rawValue, status)
            XCTAssertEqual(try jsonObject(decoded), json(status))
        }
        XCTAssertEqual(ServerPlayerStatus(rawValue: "buffering"), .other("buffering"))
        for availability in ["idle", "occupied", "unknown", "sleeping"] {
            let decoded = try decoder.decode(SpeakerAvailability.self, from: Data("\"\(availability)\"".utf8))
            XCTAssertEqual(decoded.rawValue, availability)
            XCTAssertEqual(try jsonObject(decoded), json(availability))
        }
        XCTAssertEqual(SpeakerAvailability(rawValue: "sleeping"), .other("sleeping"))
    }

    func testModelsRoundTripThroughJSON() throws {
        var lounge = player()
        lounge.state.engineSession = EngineSession(engineID: "primary", itemID: 1, queueVersion: 2, instance: "abc", sequence: 3)
        lounge.state.error = ServerPlayerErrorState(
            code: "X",
            message: "m",
            output: LostOutput(id: "spk", name: "Speaker", lostAt: "t", reason: "output_lost", detail: "d", backAt: "u", retried: true)
        )
        let data = try JSONEncoder().encode(lounge)
        XCTAssertEqual(try JSONDecoder().decode(ServerPlayer.self, from: data), lounge)
        let devices = try JSONDecoder().decode([ServerPlayerDevice].self, from: JSONEncoder().encode([device]))
        XCTAssertEqual(devices, [device])
    }
}

final class ServerSentEventParserTests: XCTestCase {
    private func parse(_ text: String) -> [ServerSentEvent] {
        var parser = ServerSentEventParser()
        return parser.consume(Array(text.utf8))
    }

    func testDispatchesOnABlankLineWithTheNamedEvent() {
        XCTAssertEqual(parse("event: snapshot\ndata: {}\n\n"), [ServerSentEvent(name: "snapshot", data: "{}")])
    }

    func testJoinsDataLinesAndDefaultsTheNameToMessage() {
        XCTAssertEqual(parse("data: a\ndata:b\n\n"), [ServerSentEvent(name: "message", data: "a\nb")])
    }

    func testIgnoresCommentsUnknownFieldsAndEventsWithoutData() {
        XCTAssertEqual(parse(": heartbeat\n\nid: 7\nretry: 100\nevent: lonely\n\ndata\n\n"), [ServerSentEvent(data: "")])
    }

    func testAcceptsCarriageReturnsAndResetsTheNameBetweenEvents() {
        XCTAssertEqual(
            parse("event: one\r\ndata: 1\r\n\r\ndata: 2\r\r"),
            [ServerSentEvent(name: "one", data: "1"), ServerSentEvent(name: "message", data: "2")]
        )
    }

    func testHoldsAnIncompleteEventUntilItEnds() {
        var parser = ServerSentEventParser()
        XCTAssertEqual(parser.consume(Array("event: x\ndata: partial".utf8)), [])
        XCTAssertEqual(parser.consume(Array("\n\n".utf8)), [ServerSentEvent(name: "x", data: "partial")])
    }
}

final class PlayerErrorTests: XCTestCase {
    private let utc = (locale: Locale(identifier: "en_GB"), timeZone: TimeZone(identifier: "UTC")!)
    private let output = LostOutput(
        id: "202481586338774",
        name: "Lounge Room Audio",
        lostAt: "2026-11-21T01:47:41.000Z",
        reason: "output_lost",
        detail: "OwnTone reported the output lost during playback",
        backAt: nil
    )

    func testIsNilWithoutAnErrorAndPassesThroughErrorsThatAreNotAboutASpeaker() {
        XCTAssertNil(describePlayerError(nil))
        XCTAssertEqual(
            describePlayerError(ServerPlayerErrorState(code: "NO_AUDIO", message: "No audio")),
            PlayerErrorView(headline: "No audio", detail: nil, back: false, lostOutputID: nil)
        )
    }

    func testNamesTheLostSpeakerWhenAndTheEnginesLastWord() {
        XCTAssertEqual(
            describePlayerError(
                ServerPlayerErrorState(code: "PLAYBACK_INTERRUPTED", message: "went away", output: output),
                locale: utc.locale,
                timeZone: utc.timeZone
            ),
            PlayerErrorView(
                headline: "went away",
                detail: "Lounge Room Audio · lost 01:47:41 · OwnTone reported the output lost during playback",
                back: false,
                lostOutputID: output.id
            )
        )
    }

    func testSaysWhenItIsBackAndThatARetryAlreadyRan() {
        var back = output
        back.backAt = "2026-11-21T01:48:05Z"
        back.retried = true
        XCTAssertEqual(
            describePlayerError(
                ServerPlayerErrorState(
                    code: "PLAYBACK_INTERRUPTED",
                    message: "Lounge Room Audio is back — press play to resume.",
                    output: back
                ),
                locale: utc.locale,
                timeZone: utc.timeZone
            ),
            PlayerErrorView(
                headline: "Lounge Room Audio is back — press play to resume.",
                detail: "Lounge Room Audio · lost 01:47:41 · back 01:48:05 · retried once",
                back: true,
                lostOutputID: nil
            )
        )
    }

    func testFallsBackToTheOutputIDAndSkipsUnreadableTimesAndMissingDetails() {
        var bare = output
        bare.name = nil
        bare.lostAt = "not a time"
        bare.detail = nil
        XCTAssertEqual(
            describePlayerError(ServerPlayerErrorState(code: "DEVICE_UNAVAILABLE", message: "m", output: bare))?.detail,
            "202481586338774"
        )
        // The default format uses the reader's own locale and zone.
        XCTAssertTrue(
            describePlayerError(ServerPlayerErrorState(code: "X", message: "m", output: output))?.detail?
                .hasPrefix("Lounge Room Audio · lost ") == true
        )
    }

    func testPendingMessageKeepsTheOldWordingWhenItDoesNotKnowTheCommand() {
        XCTAssertEqual(pendingMessage(nil), "A command is in progress. Try again when it finishes.")
    }

    func testPendingMessageSaysWhatItWaitsOnAndOnlyBlamesTheSpeakerForConnectingCommands() {
        let zero = Date(timeIntervalSince1970: 0)
        XCTAssertEqual(
            pendingMessage(PendingPlayerCommand(type: .volume, since: zero), now: zero.addingTimeInterval(1.4)),
            "Still waiting for Volume (1 s). Try again when it finishes."
        )
        XCTAssertEqual(
            pendingMessage(PendingPlayerCommand(type: .queueAdd, since: zero.addingTimeInterval(5)), now: zero),
            "Still waiting for The last command (0 s). Try again when it finishes."
        )
        XCTAssertEqual(
            pendingMessage(PendingPlayerCommand(type: .resume, since: zero), now: zero.addingTimeInterval(9)),
            "Still waiting for Resume (9 s) while the server reaches the speaker. Try again when it finishes."
        )
        XCTAssertTrue(pendingMessage(PendingPlayerCommand(type: .queueReplace, since: zero), now: zero).hasPrefix(
            "Still waiting for Replace queue (0 s). Try"
        ))
    }
}
