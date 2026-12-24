import XCTest
@testable import DJPlaylistMobile

final class CoverFlowModelTests: XCTestCase {
    private let ids = ["a", "b", "c", "d"]

    // MARK: List position ↔ centre index

    func testListPositionMapsToCentreIndex() {
        XCTAssertEqual(CoverFlowModel.centreIndex(forListPosition: "c", in: ids), 2)
        XCTAssertEqual(CoverFlowModel.centreIndex(forListPosition: "a", in: ids), 0)
    }

    func testNoPositionOrUnknownPositionStartsAtTheFirstAlbum() {
        XCTAssertEqual(CoverFlowModel.centreIndex(forListPosition: nil, in: ids), 0)
        XCTAssertEqual(CoverFlowModel.centreIndex(forListPosition: "gone", in: ids), 0)
    }

    func testEmptyListHasNoCentre() {
        XCTAssertNil(CoverFlowModel.centreIndex(forListPosition: "a", in: []))
        XCTAssertNil(CoverFlowModel.listPosition(forCentreIndex: 0, in: []))
        XCTAssertNil(CoverFlowModel(albumIDs: [], centreID: nil).listPosition)
    }

    func testCentreIndexMapsBackToListPositionAndClamps() {
        XCTAssertEqual(CoverFlowModel.listPosition(forCentreIndex: 1, in: ids), "b")
        XCTAssertEqual(CoverFlowModel.listPosition(forCentreIndex: 99, in: ids), "d")
        XCTAssertEqual(CoverFlowModel.listPosition(forCentreIndex: -3, in: ids), "a")
    }

    func testOneAlbumIsAlwaysTheCentre() {
        let model = CoverFlowModel(albumIDs: ["only"], centreID: nil)
        XCTAssertEqual(model.centreIndex, 0)
        XCTAssertEqual(model.listPosition, "only")
    }

    func testRoundTripKeepsThePosition() {
        let model = CoverFlowModel(albumIDs: ids, centreID: "c")
        XCTAssertEqual(model.centreIndex, 2)
        XCTAssertEqual(model.listPosition, "c")
    }

    func testAFilterThatDropsTheCentreFallsBackToTheFirstAlbum() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "c")
        model.update(albumIDs: ["x", "y"])
        XCTAssertEqual(model.centreID, "x")
        XCTAssertEqual(model.listPosition, "x")
    }

    func testAFilterThatKeepsTheCentreKeepsIt() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "c")
        model.update(albumIDs: ["c", "d"])
        XCTAssertEqual(model.centreIndex, 0)
        XCTAssertEqual(model.centreID, "c")
    }

    func testFilterToNothingClearsTheCentre() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "c")
        model.update(albumIDs: [])
        XCTAssertNil(model.centreID)
        XCTAssertNil(model.centreIndex)
    }

    func testNearEndAsksForMore() {
        let many = (0..<30).map(String.init)
        XCTAssertFalse(CoverFlowModel(albumIDs: many, centreID: "5").isNearEnd())
        XCTAssertTrue(CoverFlowModel(albumIDs: many, centreID: "25").isNearEnd())
        XCTAssertFalse(CoverFlowModel(albumIDs: [], centreID: nil).isNearEnd())
    }

    // MARK: Flip

    func testTappingTheCentreFlipsAndFlipsBack() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "b")
        XCTAssertEqual(model.tap("b"), .flipped)
        XCTAssertTrue(model.isFlipped("b"))
        XCTAssertEqual(model.tap("b"), .unflipped)
        XCTAssertFalse(model.isFlipped("b"))
    }

    func testTappingASideCoverCentresItWithoutFlipping() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "b")
        XCTAssertEqual(model.tap("d"), .centred)
        XCTAssertEqual(model.centreID, "d")
        XCTAssertFalse(model.isFlipped("d"))
    }

    func testScrollingAwayTurnsTheFlippedCoverBack() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "b")
        _ = model.tap("b")
        model.centreChanged(to: "c")
        XCTAssertFalse(model.isFlipped("b"))
        XCTAssertEqual(model.centreID, "c")
    }

    func testSettlingOnTheSameCoverKeepsItFlipped() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "b")
        _ = model.tap("b")
        model.centreChanged(to: "b")
        XCTAssertTrue(model.isFlipped("b"))
    }

    func testUpdateTurnsBackACoverThatIsNoLongerTheCentre() {
        var model = CoverFlowModel(albumIDs: ids, centreID: "b")
        _ = model.tap("b")
        model.update(albumIDs: ["x"])
        XCTAssertFalse(model.isFlipped("b"))
    }

    // MARK: Owned / wanted styling

    func testOwnedIsPlainAndWantedIsDimmedWithATag() {
        let owned = CoverFlowStyle(ownership: .owned)
        XCTAssertEqual(owned.opacity, 1)
        XCTAssertNil(owned.tagLabel)
        XCTAssertFalse(owned.isDimmed)

        let wanted = CoverFlowStyle(ownership: .wanted)
        XCTAssertTrue(wanted.isDimmed)
        XCTAssertEqual(wanted.tagLabel, "Wanted")
        XCTAssertEqual(wanted.tagSymbol, "heart")
    }

    func testPassedIsDimmedMoreThanWanted() {
        let passed = CoverFlowStyle(ownership: .passed)
        XCTAssertEqual(passed.tagLabel, "Passed")
        XCTAssertLessThan(passed.opacity, CoverFlowStyle(ownership: .wanted).opacity)
    }

    // MARK: Reduce Motion

    func testReduceMotionFlattensTheTiltAndDropsTheFlip() {
        let full = CoverFlowMotion(reduceMotion: false)
        let reduced = CoverFlowMotion(reduceMotion: true)
        XCTAssertTrue(full.flipsInThreeD)
        XCTAssertFalse(reduced.flipsInThreeD)
        XCTAssertLessThan(reduced.tiltDegrees, full.tiltDegrees)
        XCTAssertGreaterThan(reduced.sideScale, full.sideScale)
    }
}
