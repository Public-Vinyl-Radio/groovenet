import XCTest
@testable import DJPlaylistMobile

final class AlbumSidesTests: XCTestCase {
    private func group(_ positions: [String?]) -> [AlbumSide<String?>] {
        AlbumSides.group(positions, position: { $0 })
    }

    func testMultiSideRecordGroupsByLetterInOrder() {
        let sides = group(["B1", "A2", "A1", "B2", "B3"])
        XCTAssertEqual(sides.map(\.key), ["A", "B"])
        XCTAssertEqual(sides.map(\.label), ["Side A", "Side B"])
        XCTAssertEqual(sides[0].items, ["A1", "A2"])
        XCTAssertEqual(sides[1].items, ["B1", "B2", "B3"])
        XCTAssertTrue(AlbumSides.hasSides(sides))
    }

    func testTracksSortNumericallyNotAlphabetically() {
        let sides = group(["A10", "A2", "A1", "A1B", "A1A"])
        XCTAssertEqual(sides[0].items, ["A1", "A1A", "A1B", "A2", "A10"])
    }

    func testSingleSideStillGetsAHeader() {
        let sides = group(["A1", "A2"])
        XCTAssertEqual(sides.map(\.label), ["Side A"])
        XCTAssertTrue(AlbumSides.hasSides(sides))
    }

    func testMultiLetterSidesStayDistinct() {
        let sides = group(["BB1", "AA1", "AA2"])
        XCTAssertEqual(sides.map(\.key), ["AA", "BB"])
        XCTAssertEqual(sides.map(\.label), ["Side AA", "Side BB"])
    }

    func testDiscTrackPositionsGroupByDisc() {
        let sides = group(["2-1", "1-2", "1-1", "2.2"])
        XCTAssertEqual(sides.map(\.key), ["DISC-1", "DISC-2"])
        XCTAssertEqual(sides.map(\.label), ["Disc 1", "Disc 2"])
        XCTAssertEqual(sides[0].items, ["1-1", "1-2"])
        XCTAssertEqual(sides[1].items, ["2-1", "2.2"])
    }

    func testNumberedReleaseFallsBackToOnePlainTracklist() {
        let sides = group(["3", "1", "2"])
        XCTAssertEqual(sides.count, 1)
        XCTAssertTrue(sides[0].isTracklist)
        XCTAssertEqual(sides[0].label, "Tracklist")
        XCTAssertEqual(sides[0].items, ["1", "2", "3"])
        XCTAssertFalse(AlbumSides.hasSides(sides))
    }

    func testMissingPositionsFallBackToTracklistAfterPositioned() {
        let sides = group([nil, "", "  "])
        XCTAssertEqual(sides.count, 1)
        XCTAssertTrue(sides[0].isTracklist)
        XCTAssertEqual(sides[0].items.count, 3)
        XCTAssertFalse(AlbumSides.hasSides(sides))
    }

    func testMissingPositionsKeepTheirOrder() {
        let tracks: [(String, String?)] = [("x", nil), ("y", nil), ("z", nil)]
        let sides = AlbumSides.group(tracks, position: { $0.1 })
        XCTAssertEqual(sides[0].items.map(\.0), ["x", "y", "z"])
    }

    func testFreeformPositionsGroupByLeadingWordOrOwnKey() {
        let sides = group(["BONUS", "A1", "VIDEO 1", "Intro"])
        XCTAssertEqual(sides.map(\.key), ["A", "VIDEO", "BONUS", "INTRO"])
        XCTAssertEqual(sides.map(\.label), ["Side A", "Side VIDEO", "Side BONUS", "Side INTRO"])
        XCTAssertTrue(AlbumSides.hasSides(sides))
    }

    func testSidelessFreeformUsesItsOwnKeyAndLabel() {
        let sides = group(["~", "!"])
        XCTAssertEqual(sides.map(\.key), ["!", "~"])
        XCTAssertEqual(sides.map(\.label), ["!", "~"])
    }

    func testMixedSidesAndNumbersPutSidesFirst() {
        let sides = group(["1", "A1"])
        XCTAssertEqual(sides.map(\.key), ["A", "TRACKLIST"])
        XCTAssertTrue(AlbumSides.hasSides(sides))
    }

    func testRuntimeFormatting() {
        XCTAssertNil(AlbumSides.runtime(seconds: 0))
        XCTAssertEqual(AlbumSides.runtime(seconds: 2370), "39:30")
        XCTAssertEqual(AlbumSides.runtime(seconds: 3910), "1:05:10")
    }
}
