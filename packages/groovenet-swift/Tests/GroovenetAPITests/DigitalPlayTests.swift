import Foundation
import GroovenetAPI
import XCTest

final class DigitalPlayTests: XCTestCase {
    private let play = DigitalPlay(
        trackID: "t1",
        friendID: 7,
        releaseID: "42",
        playedAt: Date(timeIntervalSince1970: 1_797_000_000.25),
        outputName: "  AirPods  "
    )

    private static func jsonBody(of request: URLRequest) throws -> [String: Any] {
        let data: Data
        if let body = request.httpBody {
            data = body
        } else {
            let stream = try XCTUnwrap(request.httpBodyStream)
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 4096)
            var collected = Data()
            while stream.hasBytesAvailable {
                let read = stream.read(&buffer, maxLength: buffer.count)
                if read <= 0 { break }
                collected.append(buffer, count: read)
            }
            data = collected
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testPostsOneTrackAsAnIOSDigitalSpinAndDecodesTheSession() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.url?.path, "/api/spins")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
            let body = try Self.jsonBody(of: request)
            XCTAssertEqual(body["friend_id"] as? Int, 7)
            XCTAssertEqual(body["release_id"] as? String, "42")
            XCTAssertEqual(body["medium"] as? String, "digital")
            XCTAssertEqual(body["context_type"] as? String, "ios")
            XCTAssertEqual(body["output_name"] as? String, "AirPods")
            XCTAssertEqual(body["played_at"] as? String, "2026-12-11T14:40:00.250Z")
            let refs = try XCTUnwrap(body["track_refs"] as? [[String: Any]])
            XCTAssertEqual(refs.count, 1)
            XCTAssertEqual(refs.first?["track_id"] as? String, "t1")
            XCTAssertEqual(refs.first?["friend_id"] as? Int, 7)
            return (200, #"{"session":{"id":91,"medium":"digital"},"selections":[],"expanded_tracks":[]}"#)
        }

        let result = try await client.logDigitalPlay(play)
        XCTAssertEqual(result, .logged(sessionID: 91))
    }

    func testOmitsAnEmptyOutputAndTruncatesALongOne() async throws {
        var outputs: [String?] = []
        let client = makeClient { request in
            let body = try Self.jsonBody(of: request)
            outputs.append(body["output_name"] as? String)
            return (200, #"{"session":{"id":1}}"#)
        }
        for name in ["   ", String(repeating: "x", count: 300)] {
            _ = try await client.logDigitalPlay(DigitalPlay(
                trackID: "t1", friendID: 7, releaseID: "42", playedAt: Date(), outputName: name
            ))
        }
        XCTAssertNil(outputs[0])
        XCTAssertEqual(outputs[1]?.count, spinOutputNameMaxLength)
    }

    func testTreatsTheDuplicatePlay409AsAlreadyLogged() async throws {
        let client = makeClient { _ in (409, #"{"error":"Digital play already logged"}"#) }
        let result = try await client.logDigitalPlay(play)
        XCTAssertEqual(result, .alreadyLogged)
    }

    func testSurfacesOtherServerErrors() async {
        let client = makeClient { _ in (404, #"{"error":"Album not found"}"#) }
        do {
            _ = try await client.logDigitalPlay(play)
            XCTFail("expected a server error")
        } catch let APIError.serverError(status, message) {
            XCTAssertEqual(status, 404)
            XCTAssertTrue(message.contains("Album not found"))
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testReportsAMalformedBodyAsADecodingError() async {
        let client = makeClient { _ in (200, #"{"spin":null}"#) }
        do {
            _ = try await client.logDigitalPlay(play)
            XCTFail("expected a decoding error")
        } catch APIError.decodingError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}
