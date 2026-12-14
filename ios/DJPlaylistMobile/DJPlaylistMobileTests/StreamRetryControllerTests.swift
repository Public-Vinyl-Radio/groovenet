import XCTest
@testable import DJPlaylistMobile

@MainActor
final class StreamRetryControllerTests: XCTestCase {
    private let stream = URL(string: "https://example.test/api/audio?filename=a.flac")!
    private let file = URL(fileURLWithPath: "/tmp/a.flac")
    private let dropped = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost)

    func testRetryPausesThenResumesAfterDelay() async {
        var delays: [TimeInterval] = []
        let controller = StreamRetryController(sleep: { delays.append($0) })
        var paused = false
        let resumed = expectation(description: "resumed")

        let handled = controller.retry(after: dropped, url: stream, pause: { paused = true }, resume: { resumed.fulfill() })

        XCTAssertTrue(handled)
        XCTAssertTrue(paused)
        XCTAssertEqual(controller.attempts, 1)
        await fulfillment(of: [resumed], timeout: 2)
        XCTAssertEqual(delays, [StreamRetryPolicy.delay(forAttempt: 0)])
        XCTAssertFalse(controller.isRetrying)
    }

    func testSecondDropWhileWaitingIsHandledWithoutAnotherAttempt() {
        let controller = StreamRetryController(sleep: { _ in try? await Task.sleep(nanoseconds: 5_000_000_000) })
        XCTAssertTrue(controller.retry(after: dropped, url: stream, pause: {}, resume: {}))
        XCTAssertTrue(controller.retry(after: dropped, url: stream, pause: {}, resume: {}))
        XCTAssertEqual(controller.attempts, 1)
        controller.cancel()
    }

    func testNonRetryableFailureIsNotHandled() {
        let controller = StreamRetryController(sleep: { _ in })
        let decode = NSError(domain: "AVFoundationErrorDomain", code: -11828)
        XCTAssertFalse(controller.retry(after: decode, url: stream, pause: {}, resume: {}))
        XCTAssertFalse(controller.retry(after: dropped, url: file, pause: {}, resume: {}))
        XCTAssertEqual(controller.attempts, 0)
    }

    func testAttemptsAreCapped() async {
        let controller = StreamRetryController(sleep: { _ in })
        for _ in 0..<StreamRetryPolicy.maxAttempts {
            let done = expectation(description: "resume")
            XCTAssertTrue(controller.retry(after: dropped, url: stream, pause: {}, resume: { done.fulfill() }))
            await fulfillment(of: [done], timeout: 2)
        }
        XCTAssertFalse(controller.retry(after: dropped, url: stream, pause: {}, resume: {}))
    }

    func testResetAttemptsRestoresBudget() async {
        let controller = StreamRetryController(sleep: { _ in })
        let done = expectation(description: "resume")
        _ = controller.retry(after: dropped, url: stream, pause: {}, resume: { done.fulfill() })
        await fulfillment(of: [done], timeout: 2)
        controller.resetAttempts()
        XCTAssertEqual(controller.attempts, 0)
    }

    func testCancelDropsPendingResume() async {
        var resumed = false
        let controller = StreamRetryController(sleep: { _ in try? await Task.sleep(nanoseconds: 200_000_000) })
        _ = controller.retry(after: dropped, url: stream, pause: {}, resume: { resumed = true })
        controller.cancel()
        XCTAssertFalse(controller.isRetrying)
        XCTAssertEqual(controller.attempts, 0)
        try? await Task.sleep(nanoseconds: 400_000_000)
        XCTAssertFalse(resumed)
    }
}
