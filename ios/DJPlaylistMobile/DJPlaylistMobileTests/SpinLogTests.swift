import XCTest
@testable import DJPlaylistMobile

final class SpinLogTests: XCTestCase {
    private let utc = TimeZone(identifier: "UTC")!
    private let la = TimeZone(identifier: "America/Los_Angeles")!

    // MARK: Fixtures

    private func iso(_ string: String) -> Date { SpinLog.parse(string)! }

    /// A spin session with one track event per `(position, title, playedAt)`.
    private func entry(
        id: Int, release: String = "r1", medium: String = "vinyl", playedAt: String,
        events: [(String, String, String)] = [], provenance: String = "manual",
        contextType: String? = nil, output: String? = nil, corrected: Bool = false,
        album: Bool = true, fullAlbum: Bool = false, mode: String = "tracks", sides: [String] = []
    ) throws -> SpinEntry {
        let eventJSON = events.enumerated().map { index, e in
            """
            {"friend_id":1,"release_id":"\(release)","track_id":"t\(id)-\(index)","played_at":"\(e.2)",
             "ordinal":\(index),"position_snapshot":"\(e.0)","title_snapshot":"\(e.1)",
             "artist_snapshot":"Snap Artist","album_snapshot":"Snap Album"}
            """
        }.joined(separator: ",")
        let selections = sides.enumerated().map { index, side in
            "{\"ordinal\":\(index),\"selection_type\":\"side\",\"side_key\":\"\(side)\"}"
        }.joined(separator: ",")
        let json = """
        {"session":{"id":\(id),"friend_id":1,"release_id":"\(release)","medium":"\(medium)",
          "output_name":\(output.map { "\"\($0)\"" } ?? "null"),"selection_mode":"\(mode)",
          "played_at":"\(playedAt)","context_type":\(contextType.map { "\"\($0)\"" } ?? "null"),
          "provenance":"\(provenance)","corrected_at":\(corrected ? "\"2026-10-27T20:00:00.000Z\"" : "null")},
         "selections":[\(selections)],"track_events":[\(eventJSON)],
         "derived":{"is_full_album_spin":\(fullAlbum),"selected_side_count":0,"album_side_count":0,"track_count":\(events.count)},
         "album":\(album ? "{\"title\":\"Album \(release)\",\"artist\":\"Artist\",\"thumbnail\":\"/t.jpg\"}" : "null")}
        """
        return try JSONDecoder().decode(SpinEntry.self, from: Data(json.utf8))
    }

    private func single(_ id: Int, _ at: String, release: String = "r1", medium: String = "vinyl", position: String = "A1") throws -> SpinEntry {
        try entry(id: id, release: release, medium: medium, playedAt: at, events: [(position, "Track \(id)", at)])
    }

    // MARK: Decoding

    func testDecodesAListPageWithCursor() throws {
        let json = """
        {"items":[{"session":{"id":1,"friend_id":1,"release_id":"r","medium":"digital","selection_mode":"tracks","played_at":"2026-10-27T19:00:00.000Z"},
         "selections":[],"track_events":[],"derived":{"is_full_album_spin":false},"album":null}],"limit":50,"offset":0,"next_cursor":"abc"}
        """
        let page = try JSONDecoder().decode(SpinPage.self, from: Data(json.utf8))
        XCTAssertEqual(page.nextCursor, "abc")
        XCTAssertEqual(page.items.first?.session.medium, "digital")
        XCTAssertNil(page.items.first?.album)
    }

    func testDecodesTrackStats() throws {
        let stats = try JSONDecoder().decode(SpinTrackStats.self, from: Data(#"{"play_count":4,"last_played_at":null}"#.utf8))
        XCTAssertEqual(stats, SpinTrackStats(playCount: 4, lastPlayedAt: nil))
    }

    func testParseAcceptsWithAndWithoutFractionalSeconds() {
        XCTAssertEqual(SpinLog.parse("2026-10-27T19:00:00.500Z")?.timeIntervalSince1970, 1_793_127_600.5)
        XCTAssertEqual(SpinLog.parse("2026-10-27T19:00:00Z")?.timeIntervalSince1970, 1_793_127_600)
        XCTAssertNil(SpinLog.parse("nope"))
    }

    // MARK: spinPlays

    func testPlaysAreOneEventEachNewestFirst() throws {
        let item = try entry(id: 5, playedAt: "2026-10-27T19:00:00Z", events: [
            ("A1", "One", "2026-10-27T19:00:00Z"), ("A2", "Two", "2026-10-27T19:05:00Z"),
        ])
        let plays = SpinLog.plays(of: item)
        XCTAssertEqual(plays.map(\.title), ["Two", "One"])
        XCTAssertEqual(plays.map(\.key), ["5:1", "5:0"])
        XCTAssertEqual(plays[0].artist, "Artist")
        XCTAssertEqual(plays[0].record, "Album r1")
        XCTAssertTrue(plays[0].inLibrary)
    }

    func testPlaysFallBackToSnapshotsWhenTheAlbumIsGone() throws {
        let item = try entry(id: 6, playedAt: "2026-10-27T19:00:00Z", events: [("B1", "Solo", "2026-10-27T19:00:00Z")], album: false)
        let play = SpinLog.plays(of: item)[0]
        XCTAssertFalse(play.inLibrary)
        XCTAssertEqual(play.artist, "Snap Artist")
        XCTAssertEqual(play.record, "Snap Album")
        XCTAssertNil(play.thumbnail)
    }

    func testASessionWithoutEventsPlaysAsItsSummary() throws {
        let item = try entry(id: 7, playedAt: "2026-10-27T19:00:00Z", fullAlbum: true)
        let plays = SpinLog.plays(of: item)
        XCTAssertEqual(plays.count, 1)
        XCTAssertEqual(plays[0].title, "Full album")
        XCTAssertNil(plays[0].trackID)
        XCTAssertEqual(plays[0].key, "7")
    }

    func testHeadlines() throws {
        let sides = try entry(id: 1, playedAt: "2026-10-27T19:00:00Z", events: [("B1", "x", "2026-10-27T19:00:00Z")], mode: "sides", sides: ["A", "B"])
        XCTAssertEqual(SpinLog.headline(of: sides), "Side A, Side B")
        let empty = try entry(id: 2, playedAt: "2026-10-27T19:00:00Z")
        XCTAssertEqual(SpinLog.headline(of: empty), "No tracks recorded")
        let two = try entry(id: 3, playedAt: "2026-10-27T19:00:00Z", events: [("A1", "a", "2026-10-27T19:00:00Z"), ("A2", "b", "2026-10-27T19:01:00Z")])
        XCTAssertEqual(SpinLog.headline(of: two), "A1 · a, A2 · b")
        let three = try entry(id: 4, playedAt: "2026-10-27T19:00:00Z", events: [("A1", "a", "2026-10-27T19:00:00Z"), ("A2", "b", "2026-10-27T19:01:00Z"), ("A3", "c", "2026-10-27T19:02:00Z")])
        XCTAssertEqual(SpinLog.headline(of: three), "A1 · a +2 more")
    }

    // MARK: groupPlaysByRecord

    func testConsecutivePlaysOfOneRecordCollapse() throws {
        let items = [
            try single(1, "2026-10-27T19:20:00Z", release: "b"),
            try single(2, "2026-10-27T19:10:00Z", release: "a"),
            try single(3, "2026-10-27T19:05:00Z", release: "a"),
            try single(4, "2026-10-27T19:00:00Z", release: "b"),
        ]
        let groups = SpinLog.groupPlaysByRecord(items.flatMap { SpinLog.plays(of: $0) })
        XCTAssertEqual(groups.map(\.releaseID), ["b", "a", "b"])
        XCTAssertEqual(groups.map { $0.plays.count }, [1, 2, 1])
    }

    func testTheSameReleaseInAnotherMediumIsAnotherGroup() throws {
        let plays = [
            try single(1, "2026-10-27T19:10:00Z", medium: "digital"),
            try single(2, "2026-10-27T19:05:00Z", medium: "vinyl"),
        ].flatMap { SpinLog.plays(of: $0) }
        XCTAssertEqual(SpinLog.groupPlaysByRecord(plays).count, 2)
    }

    // MARK: groupListeningSessions

    func testPlaysAtMostTwentyMinutesApartShareASession() throws {
        let items = [
            try single(1, "2026-10-27T19:40:00Z"),
            try single(2, "2026-10-27T19:20:00Z"),
            try single(3, "2026-10-27T18:59:59Z"),
        ]
        let sessions = SpinLog.groupListeningSessions(items)
        XCTAssertEqual(sessions.map { $0.plays.count }, [2, 1])
        XCTAssertEqual(sessions[0].start, iso("2026-10-27T19:20:00Z"))
        XCTAssertEqual(sessions[0].end, iso("2026-10-27T19:40:00Z"))
        XCTAssertEqual(sessions[0].key, "2:0")
    }

    func testOnePlayMoreThanTwentyMinutesLaterStartsANewSession() throws {
        let items = [try single(1, "2026-10-27T19:20:01Z"), try single(2, "2026-10-27T19:00:00Z")]
        XCTAssertEqual(SpinLog.groupListeningSessions(items).count, 2)
    }

    func testSessionsOrderThePlaysNotTheSpinSessions() throws {
        // Spin 1 started earlier but its last track is after spin 2's only play.
        let long = try entry(id: 1, playedAt: "2026-10-27T19:00:00Z", events: [
            ("A1", "One", "2026-10-27T19:00:00Z"), ("A2", "Two", "2026-10-27T19:30:00Z"),
        ])
        let short = try single(2, "2026-10-27T19:15:00Z", release: "r2")
        let sessions = SpinLog.groupListeningSessions([short, long])
        XCTAssertEqual(sessions.count, 1)
        XCTAssertEqual(sessions[0].plays.map(\.title), ["Two", "Track 2", "One"])
        XCTAssertEqual(sessions[0].recordCount, 2)
    }

    func testMixedMediumAndRecordCount() throws {
        let sessions = SpinLog.groupListeningSessions([
            try single(1, "2026-10-27T19:10:00Z", medium: "digital"),
            try single(2, "2026-10-27T19:00:00Z", medium: "vinyl"),
        ])
        XCTAssertEqual(sessions[0].medium, .mixed)
        XCTAssertEqual(sessions[0].medium.label, "Mixed")
        XCTAssertEqual(sessions[0].recordCount, 1)
        let digital = SpinLog.groupListeningSessions([try single(3, "2026-10-27T19:10:00Z", medium: "digital")])
        XCTAssertEqual(digital[0].medium, .digital)
        XCTAssertEqual(digital[0].medium.label, "Digital")
        XCTAssertEqual(SpinLog.groupListeningSessions([try single(4, "2026-10-27T19:10:00Z")])[0].medium.label, "Vinyl")
    }

    func testNoItemsNoSessions() {
        XCTAssertTrue(SpinLog.groupListeningSessions([]).isEmpty)
    }

    // MARK: groupListeningLog

    func testDayLabelsAndCounts() throws {
        let now = iso("2026-10-28T15:00:00Z")
        let items = [
            try single(1, "2026-10-28T10:00:00Z", release: "a"),
            try single(2, "2026-10-28T09:50:00Z", release: "b"),
            try single(3, "2026-10-27T19:00:00Z", release: "a"),
            try single(4, "2026-10-25T19:00:00Z", release: "a"),
        ]
        let days = SpinLog.groupListeningLog(items, timeZone: utc, now: now)
        XCTAssertEqual(days.map(\.label), ["Today", "Yesterday", "Sunday"])
        XCTAssertEqual(days.map(\.date), ["Wed Oct 28", "Tue Oct 27", "Sun Oct 25"])
        XCTAssertEqual(days[0].spinCount, 2)
        XCTAssertEqual(days[0].recordCount, 2)
        XCTAssertEqual(SpinLog.countLine(spins: days[0].spinCount, records: days[0].recordCount), "2 spins · 2 records")
        XCTAssertEqual(SpinLog.countLine(spins: 1, records: 1), "1 spin · 1 record")
    }

    func testOtherYearsShowTheYear() throws {
        let days = SpinLog.groupListeningLog([try single(1, "2025-10-27T19:00:00Z")], timeZone: utc, now: iso("2026-10-28T15:00:00Z"))
        XCTAssertEqual(days[0].date, "Mon Oct 27 2025")
    }

    func testASessionPastMidnightStaysUnderTheDayItStarted() throws {
        let items = [
            try single(1, "2026-10-28T00:10:00Z"),
            try single(2, "2026-10-27T23:50:00Z"),
        ]
        let days = SpinLog.groupListeningLog(items, timeZone: utc, now: iso("2026-10-28T15:00:00Z"))
        XCTAssertEqual(days.count, 1)
        XCTAssertEqual(days[0].label, "Yesterday")
        XCTAssertEqual(days[0].spinCount, 2)
    }

    func testDaysFollowTheDisplayTimeZone() throws {
        // 03:00 UTC on the 28th is still the 27th in Los Angeles.
        let days = SpinLog.groupListeningLog([try single(1, "2026-10-28T03:00:00Z")], timeZone: la, now: iso("2026-10-28T15:00:00Z"))
        XCTAssertEqual(days[0].label, "Yesterday")
    }

    // MARK: Formatting

    func testTimeRangeAndPositionRange() throws {
        XCTAssertEqual(SpinLog.timeRange(iso("2026-10-27T19:28:00Z"), iso("2026-10-27T20:10:00Z"), timeZone: utc), "7:28 PM–8:10 PM")
        XCTAssertEqual(SpinLog.timeRange(iso("2026-10-27T19:28:00Z"), iso("2026-10-27T19:28:30Z"), timeZone: utc), "7:28 PM")
        let plays = SpinLog.groupListeningSessions([
            try single(1, "2026-10-27T19:10:00Z", position: "A3"),
            try single(2, "2026-10-27T19:05:00Z", position: "A2"),
            try single(3, "2026-10-27T19:00:00Z", position: "A1"),
        ])[0].plays
        XCTAssertEqual(SpinLog.positionRange(plays), "A1–A3")
        XCTAssertEqual(SpinLog.positionRange([plays[0]]), "A3")
        XCTAssertNil(SpinLog.positionRange([]))
        XCTAssertEqual(SpinLog.trackLine(position: "A2", title: "Desire"), "A2 · Desire")
        XCTAssertEqual(SpinLog.trackLine(position: nil, title: "Desire"), "Desire")
    }

    // MARK: Months

    func testMonthMath() {
        XCTAssertEqual(SpinLog.shiftMonth("2026-01", by: -1), "2025-12")
        XCTAssertEqual(SpinLog.shiftMonth("2026-12", by: 1), "2027-01")
        XCTAssertNil(SpinLog.shiftMonth("2026-13", by: 1))
        XCTAssertEqual(SpinLog.resolveMonth("2026-09", latest: "2026-10"), "2026-09")
        XCTAssertEqual(SpinLog.resolveMonth("2027-01", latest: "2026-10"), "2026-10")
        XCTAssertEqual(SpinLog.resolveMonth("junk", latest: "2026-10"), "2026-10")
        XCTAssertEqual(SpinLog.resolveMonth(nil, latest: "2026-10"), "2026-10")
        XCTAssertEqual(SpinLog.currentMonth(timeZone: la, now: iso("2026-11-01T03:00:00Z")), "2026-10")
        XCTAssertEqual(SpinLog.monthLabel("2026-10"), "October 2026")
        XCTAssertEqual(SpinLog.monthLabel("2026-10", short: true), "Oct 2026")
        XCTAssertEqual(SpinLog.monthLabel("bad"), "bad")
        XCTAssertEqual(SpinLog.monthName("2026-10"), "October")
    }

    func testMonthBoundsFollowTheZoneAndEndOneMillisecondEarly() throws {
        let utcBounds = try XCTUnwrap(SpinLog.monthBounds("2026-10", timeZone: utc))
        XCTAssertEqual(utcBounds.from, "2026-10-01T00:00:00.000Z")
        XCTAssertEqual(utcBounds.to, "2026-10-31T23:59:59.999Z")
        // Los Angeles is on daylight time (UTC−7) in October.
        let laBounds = try XCTUnwrap(SpinLog.monthBounds("2026-10", timeZone: la))
        XCTAssertEqual(laBounds.from, "2026-10-01T07:00:00.000Z")
        // The month ends at the November 1 midnight in a standard-time zone (UTC−7 until Nov 1 at 2 AM).
        XCTAssertEqual(laBounds.to, "2026-11-01T06:59:59.999Z")
        XCTAssertNil(SpinLog.monthBounds("nope", timeZone: utc))
    }

    func testEmptyTitleNamesTheMediumOnlyWhenFiltered() {
        XCTAssertEqual(SpinLog.emptyTitle(month: "2026-10", medium: "vinyl"), "No vinyl spins in October")
        XCTAssertEqual(SpinLog.emptyTitle(month: "2026-10", medium: nil), "No spins in October")
    }

    // MARK: Recap

    func testSummarizeGenres() {
        XCTAssertEqual(SpinLog.summarizeGenres(["Latin", "Rock", "Electronic", "Jazz", "Funk", "Soul"]), "Latin · Rock · Electronic · +3")
        XCTAssertEqual(SpinLog.summarizeGenres(["Latin", "Rock"]), "Latin · Rock")
        XCTAssertEqual(SpinLog.summarizeGenres([]), "")
    }

    // MARK: Detail

    private func play(_ item: SpinEntry) -> SpinPlay { SpinLog.plays(of: item)[0] }

    func testDescribeLoggingForDigitalContexts() throws {
        let at = "2026-10-27T19:00:00Z"
        let ev = [("A1", "T", at)]
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 1, medium: "digital", playedAt: at, events: ev, contextType: "browser", output: "HomePod"))),
            SpinLog.Logging(source: "Digital", loggedBy: "Browser", note: "Played in the browser, through HomePod.")
        )
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 2, medium: "digital", playedAt: at, events: ev, contextType: "browser", output: "This browser"))).note,
            "Played in the browser."
        )
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 3, medium: "digital", playedAt: at, events: ev, contextType: "ios", output: "AirPods"))),
            SpinLog.Logging(source: "Digital", loggedBy: "iOS app", note: "Played on iPhone, through AirPods.")
        )
        XCTAssertEqual(SpinLog.describeLogging(play(try entry(id: 4, medium: "digital", playedAt: at, events: ev, contextType: "ios"))).note, "Played on iPhone.")
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 5, medium: "digital", playedAt: at, events: ev, contextType: "player", output: "Lounge"))),
            SpinLog.Logging(source: "Digital", loggedBy: "Player", note: "Logged when the player played it on Lounge.")
        )
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 6, medium: "digital", playedAt: at, events: ev))),
            SpinLog.Logging(source: "Digital", loggedBy: "Player", note: nil)
        )
    }

    func testDescribeLoggingForVinylProvenances() throws {
        let at = "2026-10-27T19:00:00Z"
        let ev = [("A1", "T", at)]
        XCTAssertEqual(SpinLog.describeLogging(play(try entry(id: 1, playedAt: at, events: ev, provenance: "playlist"))).loggedBy, "Playlist")
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 2, playedAt: at, events: ev, provenance: "manual"))),
            SpinLog.Logging(source: "Vinyl", loggedBy: "Manual entry", note: "Logged by hand.")
        )
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 3, playedAt: at, events: ev, provenance: "automatic"))),
            SpinLog.Logging(source: "Vinyl", loggedBy: "Auto-detected", note: "Picked up from the turntable automatically. Fix it on the web.")
        )
        XCTAssertEqual(
            SpinLog.describeLogging(play(try entry(id: 4, playedAt: at, events: ev, provenance: "automatic", corrected: true))).note,
            "Picked up from the turntable automatically, then corrected by hand."
        )
    }

    func testSessionPositionAndNeighbours() throws {
        let session = SpinLog.groupListeningSessions([
            try single(1, "2026-10-27T19:10:00Z"), try single(2, "2026-10-27T19:05:00Z"), try single(3, "2026-10-27T19:00:00Z"),
        ])[0]
        XCTAssertEqual(SpinLog.describeSessionPosition(index: 1, of: session), "Track 2 of 3 in this session")
        let days = SpinLog.groupListeningLog([try single(1, "2026-10-27T19:10:00Z"), try single(2, "2026-10-27T19:05:00Z"), try single(3, "2026-10-27T19:00:00Z")], timeZone: utc)
        let middle = try XCTUnwrap(SpinSelection.find(key: "2:0", in: days))
        XCTAssertEqual(middle.before?.key, "3:0")
        XCTAssertEqual(middle.after?.key, "1:0")
        let newest = try XCTUnwrap(SpinSelection.find(key: "1:0", in: days))
        XCTAssertNil(newest.after)
        let oldest = try XCTUnwrap(SpinSelection.find(key: "3:0", in: days))
        XCTAssertNil(oldest.before)
        XCTAssertNil(SpinSelection.find(key: "missing", in: days))
    }

    func testTrackPlaysAndLoggedAt() {
        let now = iso("2026-12-13T12:00:00Z")
        XCTAssertEqual(SpinLog.describeTrackPlays(SpinTrackStats(playCount: 4, lastPlayedAt: "2026-10-27T19:00:00Z"), timeZone: utc, now: now), "4× played · last Oct 27")
        XCTAssertEqual(SpinLog.describeTrackPlays(SpinTrackStats(playCount: 1, lastPlayedAt: "2025-10-27T19:00:00Z"), timeZone: utc, now: now), "1× played · last Oct 27 2025")
        XCTAssertEqual(SpinLog.describeTrackPlays(SpinTrackStats(playCount: 0, lastPlayedAt: nil), timeZone: utc, now: now), "0× played")
        XCTAssertEqual(SpinLog.loggedAt(iso("2026-10-27T19:38:00Z"), timeZone: utc, now: now), "Tue Oct 27 · 7:38 PM")
        XCTAssertEqual(SpinLog.loggedAt(iso("2025-10-27T19:38:00Z"), timeZone: utc, now: now), "Mon Oct 27 2025 · 7:38 PM")
    }

    func testHeadlineTag() throws {
        let vinyl = play(try single(1, "2026-10-27T19:00:00Z"))
        XCTAssertEqual(SpinLog.headlineTag(vinyl), "Side A1")
        let digital = play(try single(2, "2026-10-27T19:00:00Z", medium: "digital"))
        XCTAssertEqual(SpinLog.headlineTag(digital), "A1")
        XCTAssertNil(SpinLog.headlineTag(play(try entry(id: 3, playedAt: "2026-10-27T19:00:00Z"))))
    }

    func testCoverAndAlbumHelpers() throws {
        let p = play(try single(1, "2026-10-27T19:00:00Z"))
        XCTAssertEqual(SpinCover.album(for: p).releaseID, "r1")
        XCTAssertEqual(SpinCover.url("/t.jpg", serverURL: URL(string: "https://g.test")!)?.absoluteString, "https://g.test/t.jpg")
        XCTAssertNil(SpinCover.url(nil, serverURL: nil))
    }
}
