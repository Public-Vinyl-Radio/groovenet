import AVFoundation
import XCTest
@testable import DJPlaylistMobile

final class StreamRetryPolicyTests: XCTestCase {
    private let stream = URL(string: "https://example.test/api/audio?filename=a.flac")!

    func testNetworkErrorOnStreamIsRetryable() {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost)
        XCTAssertTrue(StreamRetryPolicy.isRetryable(error, url: stream))
    }

    func testWrappedNetworkErrorIsRetryable() {
        let inner = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
        let outer = NSError(domain: AVFoundationErrorDomain, code: -11800, userInfo: [NSUnderlyingErrorKey: inner])
        XCTAssertTrue(StreamRetryPolicy.isRetryable(outer, url: stream))
    }

    func testDecodeErrorFailsImmediately() {
        let error = NSError(domain: AVFoundationErrorDomain, code: -11828)
        XCTAssertFalse(StreamRetryPolicy.isRetryable(error, url: stream))
    }

    func testFileURLAndMissingErrorAreNotRetryable() {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost)
        XCTAssertFalse(StreamRetryPolicy.isRetryable(error, url: URL(fileURLWithPath: "/tmp/a.flac")))
        XCTAssertFalse(StreamRetryPolicy.isRetryable(nil, url: stream))
        XCTAssertFalse(StreamRetryPolicy.isRetryable(error, url: nil))
    }

    func testBackoffDoubles() {
        XCTAssertEqual(StreamRetryPolicy.delay(forAttempt: 0), 1)
        XCTAssertEqual(StreamRetryPolicy.delay(forAttempt: 1), 2)
    }
}
