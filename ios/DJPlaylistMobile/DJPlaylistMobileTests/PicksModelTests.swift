import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class PicksScreenTests: XCTestCase {
    private func pick(
        _ slot: Int, _ title: String, sides: [String] = [], id: String? = nil, hit: String? = nil,
        engine: String = "Random"
    ) -> AlbumOfTheDayPick {
        AlbumOfTheDayPick(
            slot: slot, engineLabel: engine, releaseID: "r\(slot)", friendID: 6, title: title, artist: "Artist \(slot)",
            sides: sides, reason: "Reason \(slot)", hitAt: hit, libraryIdentifier: id, coverURL: "/api/covers/\(slot).jpg"
        )
    }

    private func day(_ date: String, _ picks: [AlbumOfTheDayPick]) -> AlbumOfTheDayDay {
        AlbumOfTheDayDay(date: date, picks: picks)
    }

    private func response(
        today: String = "2026-12-23", enabled: Bool = true, showEngine: Bool = false, hasLibrary: Bool = true,
        days: [AlbumOfTheDayDay]
    ) -> AlbumOfTheDayResponse {
        AlbumOfTheDayResponse(pushTime: "07:00", today: today, enabled: enabled, showEngine: showEngine, hasLibrary: hasLibrary, days: days)
    }

    // MARK: Cards

    func testCardsComeInSlotOrderHeadlineFirst() throws {
        // The API sends them in slot order, but the screen never depends on it.
        let screen = PicksScreen.make(
            from: response(days: [day("2026-12-23", [pick(3, "C"), pick(1, "A"), pick(2, "B")])]),
            requestedDate: nil
        )
        XCTAssertEqual(try XCTUnwrap(screen.focus).cards.map(\.title), ["A", "B", "C"])
        XCTAssertTrue(screen.showsToday)
        XCTAssertNil(screen.notice)
    }

    func testIdentifierOrNoID() throws {
        let screen = PicksScreen.make(
            from: response(days: [day("2026-12-23", [pick(1, "A", id: " LP-0142 "), pick(2, "B", id: nil), pick(3, "C", id: "  ")])]),
            requestedDate: nil
        )
        let cards = try XCTUnwrap(screen.focus).cards
        XCTAssertEqual(cards.map(\.identifierText), ["LP-0142", "No ID", "No ID"])
        XCTAssertEqual(cards.map(\.identifier), ["LP-0142", nil, nil])
    }

    func testSideChipReasonAndCover() throws {
        let screen = PicksScreen.make(
            from: response(days: [day("2026-12-23", [pick(1, "A", sides: ["C", "D"]), pick(2, "B", sides: ["B"]), pick(3, "C")])]),
            requestedDate: nil
        )
        let cards = try XCTUnwrap(screen.focus).cards
        XCTAssertEqual(cards.map(\.sideChip), ["Sides C–D", "Side B", "Whole record"])
        XCTAssertEqual(cards[0].reason, "Reason 1")
        XCTAssertEqual(cards[0].coverURLString, "/api/covers/1.jpg")
        XCTAssertEqual(cards[0].releaseID, "r1")
        XCTAssertEqual(cards[0].friendID, 6)
    }

    func testProfileWithNoLibraryGetsAReasonNotAnEmptyScreen() throws {
        let screen = PicksScreen.make(from: response(hasLibrary: false, days: []), requestedDate: nil)
        XCTAssertEqual(screen.notice, .noLibrary)
        XCTAssertNil(screen.focus)
        XCTAssertTrue(PicksNotice.noLibrary.text.contains("needs a library"))
    }

    func testPlayedComesFromPlayTrackingOnly() throws {
        let screen = PicksScreen.make(
            from: response(days: [day("2026-12-23", [pick(1, "A", hit: "2026-12-23T20:00:00.000Z"), pick(2, "B")])]),
            requestedDate: nil
        )
        let focus = try XCTUnwrap(screen.focus)
        XCTAssertEqual(focus.cards.map(\.isPlayed), [true, false])
        XCTAssertEqual(focus.playedSummary, "1 of 2 played")
    }

    func testEngineLabelOnlyWhenTheInstallShowsIt() throws {
        let days = [day("2026-12-23", [pick(1, "A", engine: "Rediscovery")])]
        let off = PicksScreen.make(from: response(showEngine: false, days: days), requestedDate: nil)
        XCTAssertNil(try XCTUnwrap(off.focus).cards[0].engineLabel)
        let on = PicksScreen.make(from: response(showEngine: true, days: days), requestedDate: nil)
        XCTAssertEqual(try XCTUnwrap(on.focus).cards[0].engineLabel, "Rediscovery")
    }

    // MARK: History

    func testHistoryIsTheLastSevenDaysWithPicksWithoutTheShownDay() throws {
        let days = (0...9).map { offset in
            day(String(format: "2026-12-%02d", 23 - offset), offset == 3 ? [] : [pick(1, "T\(offset)")])
        }
        let screen = PicksScreen.make(from: response(days: days), requestedDate: nil)
        XCTAssertEqual(screen.focus?.date, "2026-12-23")
        XCTAssertEqual(screen.history.count, 7)
        // The empty day is skipped and today isn't repeated.
        XCTAssertEqual(screen.history.map(\.date), ["2026-12-22", "2026-12-21", "2026-12-19", "2026-12-18", "2026-12-17", "2026-12-16", "2026-12-15"])
        XCTAssertEqual(screen.history[0].playedSummary, "None played")
    }

    // MARK: Empty states

    func testBeforeThePushTimeShowsYesterdayAndWhenTodayArrives() throws {
        let screen = PicksScreen.make(
            from: response(days: [day("2026-12-22", [pick(1, "Hex")]), day("2026-12-21", [pick(1, "Old")])]),
            requestedDate: nil
        )
        XCTAssertEqual(screen.notice, .arrives(pushTime: "07:00"))
        XCTAssertEqual(screen.notice?.text, "Today’s picks arrive at 7:00.")
        XCTAssertEqual(screen.focus?.date, "2026-12-22")
        XCTAssertFalse(screen.showsToday)
        XCTAssertEqual(screen.history.map(\.date), ["2026-12-21"])
    }

    func testBeforeThePushTimeWithNoHistoryHasOnlyTheNotice() {
        let screen = PicksScreen.make(from: response(days: []), requestedDate: nil)
        XCTAssertEqual(screen.notice, .arrives(pushTime: "07:00"))
        XCTAssertNil(screen.focus)
        XCTAssertTrue(screen.history.isEmpty)
    }

    func testCategoryOffPointsToTheNotificationSettings() {
        let screen = PicksScreen.make(from: response(enabled: false, days: []), requestedDate: nil)
        XCTAssertEqual(screen.notice, .categoryOff)
        XCTAssertNil(screen.focus)
        XCTAssertEqual(PicksScreen.make(from: response(enabled: false, days: [day("2026-12-20", [pick(1, "Old")])]), requestedDate: nil).history.count, 1)
    }

    func testNoCandidatesSaysSoPlainly() {
        let screen = PicksScreen.make(from: response(days: [day("2026-12-23", [])]), requestedDate: nil)
        XCTAssertEqual(screen.notice, .noCandidates)
        XCTAssertNil(screen.focus)
        XCTAssertTrue(screen.notice?.text.hasPrefix("No records to pick from") == true)
    }

    func testAnOldBannerOpensThatDay() throws {
        let days = [day("2026-12-23", [pick(1, "Today")]), day("2026-12-21", [pick(1, "Then")])]
        let screen = PicksScreen.make(from: response(days: days), requestedDate: "2026-12-21")
        XCTAssertEqual(try XCTUnwrap(screen.focus).cards.map(\.title), ["Then"])
        XCTAssertFalse(screen.showsToday)
        XCTAssertNil(screen.notice)
        XCTAssertEqual(screen.history.map(\.date), ["2026-12-23"])
    }

    func testADateWithNoPicksSaysSo() {
        let screen = PicksScreen.make(from: response(days: [day("2026-12-23", [pick(1, "Today")])]), requestedDate: "2026-12-10")
        XCTAssertEqual(screen.notice, .nothingForDate("2026-12-10"))
        XCTAssertEqual(screen.notice?.text, "No picks for 2026-12-10.")
        XCTAssertNil(screen.focus)
    }

    func testClockDropsTheLeadingZero() {
        XCTAssertEqual(PicksScreen.clock("07:00"), "7:00")
        XCTAssertEqual(PicksScreen.clock("19:30"), "19:30")
    }

    func testDayTitleIsTheWeekdayAndDate() {
        XCTAssertFalse(PicksFormat.dayTitle("2026-12-22").isEmpty)
        XCTAssertNotEqual(PicksFormat.dayTitle("2026-12-22"), "2026-12-22")
        XCTAssertEqual(PicksFormat.dayTitle("not a date"), "not a date")
    }
}

@MainActor
final class PicksModelTests: XCTestCase {
    private struct Offline: Error {}

    private func sample() -> AlbumOfTheDayResponse {
        AlbumOfTheDayResponse(
            today: "2026-12-23",
            days: [AlbumOfTheDayDay(date: "2026-12-23", picks: [AlbumOfTheDayPick(slot: 1, title: "Hex", artist: "Bark Psychosis")])]
        )
    }

    func testLoadAsksForTheDateAndAWeekBack() async {
        var asked: [(String?, Int)] = []
        let model = PicksModel(
            date: "2026-12-22",
            fetch: { date, days in
                asked.append((date, days))
                return self.sample()
            },
            open: { _, _ in }
        )
        guard case .loading = model.state else { return XCTFail("starts loading") }
        await model.load()
        XCTAssertEqual(asked.count, 1)
        XCTAssertEqual(asked[0].0, "2026-12-22")
        XCTAssertEqual(asked[0].1, 8)
        guard case let .loaded(screen) = model.state else { return XCTFail("loaded") }
        XCTAssertEqual(screen.notice, .nothingForDate("2026-12-22"))
    }

    func testAFailedLoadIsShownNotSwallowed() async {
        let model = PicksModel(date: nil, fetch: { _, _ in throw Offline() }, open: { _, _ in })
        await model.load()
        guard case .failed = model.state else { return XCTFail("failed") }
    }

    func testACancelledLoadLeavesTheScreenAlone() async {
        let model = PicksModel(date: nil, fetch: { _, _ in throw CancellationError() }, open: { _, _ in })
        await model.load()
        guard case .loading = model.state else { return XCTFail("still loading") }
    }

    func testAnOpenIsReportedOncePerPick() async {
        var opened: [String] = []
        let model = PicksModel(date: nil, fetch: { _, _ in self.sample() }, open: { date, slot in opened.append("\(date)#\(slot)") })
        await model.opened(date: "2026-12-23", slot: 1)
        await model.opened(date: "2026-12-23", slot: 1)
        await model.opened(date: "2026-12-23", slot: 2)
        XCTAssertEqual(opened, ["2026-12-23#1", "2026-12-23#2"])
    }

    func testAFailedOpenIsDroppedAndTriedAgainNextTime() async {
        var attempts = 0
        let model = PicksModel(date: nil, fetch: { _, _ in self.sample() }, open: { _, _ in
            attempts += 1
            if attempts == 1 { throw Offline() }
        })
        await model.opened(date: "2026-12-23", slot: 1)
        await model.opened(date: "2026-12-23", slot: 1)
        XCTAssertEqual(attempts, 2)
    }
}
