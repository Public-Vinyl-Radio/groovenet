import Foundation
import GroovenetAPI
import XCTest

final class PendingPlayQueueTests: XCTestCase {
    private var fileURL: URL!

    override func setUp() {
        super.setUp()
        fileURL = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathComponent("pending-plays.json")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
        super.tearDown()
    }

    private func play(_ n: Int, output: String? = "iPhone speaker") -> DigitalPlay {
        DigitalPlay(
            trackID: "t\(n)", friendID: 7, releaseID: "r\(n)",
            playedAt: Date(timeIntervalSince1970: 1_797_000_000 + Double(n) * 60 + 0.123),
            outputName: output
        )
    }

    private final class Recorder: @unchecked Sendable {
        var sent: [DigitalPlay] = []
        var results: [Result<DigitalPlayResult, Error>] = []

        func send(_ play: DigitalPlay) throws -> DigitalPlayResult {
            sent.append(play)
            return try (results.isEmpty ? .success(.logged(sessionID: 1)) : results.removeFirst()).get()
        }
    }

    func testOfflinePlaysAreKeptThenSentWithTheirOriginalPlayedAt() async throws {
        let queue = PendingPlayQueue(fileURL: fileURL)
        await queue.enqueue(play(1))
        await queue.enqueue(play(2))

        let offline = Recorder()
        offline.results = [.failure(APIError.networkError("No internet connection."))]
        let first = await queue.flush { try offline.send($0) }
        XCTAssertEqual(first, .init(sent: 0, dropped: 0, remaining: 2))
        XCTAssertEqual(offline.sent.count, 1)

        // A new queue over the same file: the app was relaunched.
        let reopened = PendingPlayQueue(fileURL: fileURL)
        let online = Recorder()
        let second = await reopened.flush { try online.send($0) }
        XCTAssertEqual(second, .init(sent: 2, dropped: 0, remaining: 0))
        XCTAssertEqual(online.sent.map(\.trackID), ["t1", "t2"])
        XCTAssertEqual(online.sent[0].playedAt.timeIntervalSince1970, play(1).playedAt.timeIntervalSince1970, accuracy: 0.001)
        let remaining = await reopened.pending()
        XCTAssertTrue(remaining.isEmpty)
    }

    func testA409DuplicateIsDoneAndARefusedPlayIsDropped() async {
        let queue = PendingPlayQueue(fileURL: fileURL)
        for n in 1 ... 3 { await queue.enqueue(play(n)) }
        let recorder = Recorder()
        recorder.results = [
            .success(.alreadyLogged),
            .failure(APIError.serverError(statusCode: 404, message: "Album not found")),
            .success(.logged(sessionID: 3)),
        ]
        let result = await queue.flush { try recorder.send($0) }
        XCTAssertEqual(result, .init(sent: 2, dropped: 1, remaining: 0))
    }

    func testServerFailuresTimeoutsAndRateLimitsAreRetried() async {
        let queue = PendingPlayQueue(fileURL: fileURL)
        await queue.enqueue(play(1))
        for status in [500, 408, 429] {
            let recorder = Recorder()
            recorder.results = [.failure(APIError.serverError(statusCode: status, message: "x"))]
            let result = await queue.flush { try recorder.send($0) }
            XCTAssertEqual(result.remaining, 1, "status \(status)")
        }
    }

    func testEnqueueKeepsOnePlayPerEntryAndCapsTheQueue() async {
        let queue = PendingPlayQueue(fileURL: fileURL)
        await queue.enqueue(play(1, output: "iPhone speaker"))
        await queue.enqueue(play(1, output: "AirPods"))
        var pending = await queue.pending()
        XCTAssertEqual(pending.map(\.outputName), ["AirPods"])

        for n in 0 ..< PendingPlayQueue.maxPending + 5 {
            await queue.enqueue(DigitalPlay(
                trackID: "c\(n)", friendID: 7, releaseID: "r", playedAt: Date(timeIntervalSince1970: Double(n)),
                outputName: nil
            ))
        }
        pending = await queue.pending()
        XCTAssertEqual(pending.count, PendingPlayQueue.maxPending)
        XCTAssertEqual(pending.last?.trackID, "c\(PendingPlayQueue.maxPending + 4)")
    }

    func testAnUnwritableLocationKeepsWorkingWithoutAQueue() async throws {
        // The queue's folder is a file, so nothing can be saved there.
        let blocker = fileURL.deletingLastPathComponent()
        try Data().write(to: blocker)
        let queue = PendingPlayQueue(fileURL: blocker.appendingPathComponent("pending-plays.json"))
        await queue.enqueue(play(1))
        let pending = await queue.pending()
        XCTAssertTrue(pending.isEmpty)
    }

    func testAnUnreadableFileIsAnEmptyQueue() async throws {
        try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("not json".utf8).write(to: fileURL)
        let queue = PendingPlayQueue(fileURL: fileURL)
        let pending = await queue.pending()
        XCTAssertTrue(pending.isEmpty)
    }
}
