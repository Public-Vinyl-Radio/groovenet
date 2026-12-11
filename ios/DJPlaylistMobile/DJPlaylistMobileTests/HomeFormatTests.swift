import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class HomeFormatTests: XCTestCase {
    func testCountsUseGroupingAndSingulars() {
        XCTAssertEqual(
            HomeFormat.counts(.init(tracks: 4044, albums: 1, playlists: 18)),
            "4,044 tracks · 1 album · 18 playlists"
        )
    }

    func testPlaysAndTracksWording() {
        XCTAssertEqual(HomeFormat.plays(0), "Not played")
        XCTAssertEqual(HomeFormat.plays(1), "1 play")
        XCTAssertEqual(HomeFormat.plays(1200), "1,200 plays")
        XCTAssertEqual(HomeFormat.tracks(1), "1 track")
        XCTAssertEqual(HomeFormat.tracks(9), "9 tracks")
    }

    func testDurationMarksUnknownShare() {
        XCTAssertEqual(HomeFormat.duration(seconds: 3725, knownShare: 1), "1:02:05")
        XCTAssertEqual(HomeFormat.duration(seconds: 3725, knownShare: 0.5), "≈1:02:05")
        XCTAssertEqual(HomeFormat.hours(12.5, knownShare: 1), "12.5")
        XCTAssertEqual(HomeFormat.hours(12, knownShare: 0.8), "≈12")
    }

    func testMonthUsesTheCalendarTimeZone() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Pacific/Auckland")!
        // 2026-11-30 12:00 UTC is already December 1 in Auckland.
        let date = Date(timeIntervalSince1970: 1_796_040_000)
        XCTAssertEqual(HomeFormat.month(of: date, calendar: calendar), "2026-12")
        XCTAssertEqual(HomeFormat.monthTitle(of: date, calendar: calendar), "DECEMBER SO FAR")
    }

    func testEmptyMonthHoursIsPlainZero() {
        XCTAssertEqual(HomeFormat.hours(0, knownShare: 0), "0")
        XCTAssertEqual(HomeFormat.hours(0, knownShare: 1), "0")
        XCTAssertEqual(HomeFormat.hours(2.5, knownShare: 0.5), "≈2.5")
        XCTAssertEqual(HomeFormat.hours(2.5, knownShare: 1), "2.5")
    }
}
