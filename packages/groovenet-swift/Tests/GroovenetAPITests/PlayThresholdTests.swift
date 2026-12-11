import Foundation
import GroovenetAPI
import XCTest

/// Replays packages/groovenet-contracts/fixtures/play-threshold.json, the same
/// cases the TypeScript rule's tests run, so the two cannot drift apart.
final class PlayThresholdTests: XCTestCase {
    private struct Fixture: Decodable {
        struct Segment: Decodable {
            let from: Double
            let to: Double
            let step: Double
            let playing: Bool
        }

        struct Case: Decodable {
            let name: String
            let duration: Double?
            let segments: [Segment]
            let listened: Double
            let isPlay: Bool
        }

        let cases: [Case]
    }

    static let fixtureURL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // GroovenetAPITests
        .deletingLastPathComponent() // Tests
        .deletingLastPathComponent() // groovenet-swift
        .deletingLastPathComponent() // packages
        .appendingPathComponent("groovenet-contracts/fixtures/play-threshold.json")

    func testSharedFixtureMatchesTheTypeScriptRule() throws {
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: Self.fixtureURL))
        XCTAssertGreaterThan(fixture.cases.count, 10)
        for testCase in fixture.cases {
            var progress = ListenProgress.initial
            for segment in testCase.segments {
                let count = Int(((segment.to - segment.from) / segment.step).rounded())
                for i in 0 ... count {
                    progress = PlayThreshold.advance(
                        progress, position: segment.from + Double(i) * segment.step, playing: segment.playing
                    )
                }
            }
            XCTAssertEqual(progress.listened, testCase.listened, accuracy: 1e-9, testCase.name)
            XCTAssertEqual(
                PlayThreshold.isPlay(listened: progress.listened, duration: testCase.duration),
                testCase.isPlay,
                testCase.name
            )
        }
    }

    func testThresholdEdges() {
        XCTAssertEqual(PlayThreshold.threshold(duration: 200), 100)
        XCTAssertEqual(PlayThreshold.threshold(duration: 3600), 240)
        XCTAssertEqual(PlayThreshold.threshold(duration: 30), 15)
        XCTAssertNil(PlayThreshold.threshold(duration: 29.9))
        XCTAssertNil(PlayThreshold.threshold(duration: .nan))
        XCTAssertEqual(PlayThreshold.threshold(duration: nil), 240)
    }

    func testAdvanceIgnoresNonFinitePositionsAndHonoursACustomStep() {
        let progress = ListenProgress(listened: 3, lastPosition: 3)
        XCTAssertEqual(PlayThreshold.advance(progress, position: .nan, playing: true), progress)
        XCTAssertEqual(PlayThreshold.advance(ListenProgress(lastPosition: nil), position: 4, playing: true),
                       ListenProgress(listened: 0, lastPosition: 4))
        XCTAssertEqual(PlayThreshold.advance(.initial, position: 8, playing: true, maxStep: 10).listened, 8)
    }
}
