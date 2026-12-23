import Foundation
import GroovenetAPI
import XCTest

final class AlbumOfTheDayTests: XCTestCase {
    private let body = """
        {"time_zone":"America/Los_Angeles","push_time":"07:00","today":"2026-12-23",
         "enabled":true,"show_engine":true,
         "days":[{"date":"2026-12-23","window_start":"2026-12-23T11:00:00.000Z",
           "window_end":"2026-12-24T11:00:00.000Z","notified_at":"2026-12-23T15:00:00.000Z",
           "evaluated_at":null,"vinyl_spins":null,"fingerprinted_spins":null,"vinyl_day":null,"hits":1,
           "picks":[
            {"slot":2,"engine":"never_spun","engine_label":"Never spun","album_id":2,"release_id":"22",
             "friend_id":6,"title":"Diamond Life","artist":"Sade","sides":[],"side_level":true,
             "reason":"Never played","fallback":null,"hit_at":"2026-12-23T20:00:00.000Z",
             "library_identifier":null,"cover_url":"/api/covers/22.jpg","opened_at":null},
            {"slot":1,"engine":"rediscovery","engine_label":"Rediscovery","album_id":1,"release_id":"11",
             "friend_id":6,"title":"Hex","artist":"Bark Psychosis","sides":["C","D"],"side_level":true,
             "reason":"C–D are waiting","fallback":null,"hit_at":null,
             "library_identifier":" LP-0142 ","cover_url":null,"opened_at":"2026-12-23T15:05:00.000Z"}]}]}
        """

    func testFetchRequestsDateAndDaysAndDecodesPicksInSlotOrder() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.path, "/api/albums/of-the-day")
            XCTAssertEqual(request.url?.query, "date=2026-12-23&days=7")
            return (200, self.body)
        }
        let result = try await client.fetchAlbumOfTheDay(date: "2026-12-23", days: 7)

        XCTAssertEqual(result.pushTime, "07:00")
        XCTAssertEqual(result.today, "2026-12-23")
        XCTAssertTrue(result.enabled)
        XCTAssertTrue(result.showEngine)
        let day = try XCTUnwrap(result.days.first)
        XCTAssertEqual(day.picks.map(\.slot), [1, 2])
        XCTAssertTrue(day.anyPlayed)
        let head = day.picks[0]
        XCTAssertEqual(head.sideChip, "Sides C–D")
        XCTAssertEqual(head.displayIdentifier, "LP-0142")
        XCTAssertFalse(head.isPlayed)
        XCTAssertEqual(head.openedAt, "2026-12-23T15:05:00.000Z")
        XCTAssertEqual(day.picks[1].sideChip, "Whole record")
        XCTAssertNil(day.picks[1].displayIdentifier)
        XCTAssertTrue(day.picks[1].isPlayed)
        XCTAssertEqual(day.picks[1].coverURL, "/api/covers/22.jpg")
    }

    func testFetchWithoutArgumentsSendsNoQuery() async throws {
        let client = makeClient { request in
            XCTAssertNil(request.url?.query)
            return (200, #"{"time_zone":"UTC","push_time":"07:00","today":"2026-12-23","enabled":false,"show_engine":false,"days":[]}"#)
        }
        let result = try await client.fetchAlbumOfTheDay()
        XCTAssertFalse(result.enabled)
        XCTAssertTrue(result.days.isEmpty)
    }

    func testSideChipGroupsLikeTheBanner() {
        func chip(_ sides: [String]) -> String {
            AlbumOfTheDayPick(slot: 1, title: "T", artist: "A", sides: sides).sideChip
        }
        XCTAssertEqual(chip([]), "Whole record")
        XCTAssertEqual(chip(["B"]), "Side B")
        XCTAssertEqual(chip(["C", "D"]), "Sides C–D")
        XCTAssertEqual(chip(["A", "C"]), "Sides A, C")
        XCTAssertEqual(chip(["A", "B", "D"]), "Sides A–B, D")
        XCTAssertEqual(chip(["A1", "A2"]), "Sides A1, A2")
    }

    func testBlankIdentifierIsNoIdentifier() {
        XCTAssertNil(AlbumOfTheDayPick(slot: 1, title: "T", artist: "A", libraryIdentifier: "  ").displayIdentifier)
    }

    func testOpenPostsDateAndSlot() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.url?.path, "/api/albums/of-the-day/open")
            let body = request.bodyData ?? Data()
            let json = try JSONSerialization.jsonObject(with: body) as? [String: Any]
            XCTAssertEqual(json?["date"] as? String, "2026-12-23")
            XCTAssertEqual(json?["slot"] as? Int, 2)
            return (200, #"{"opened_at":"2026-12-23T15:00:00.000Z"}"#)
        }
        let result = try await client.openAlbumOfTheDayPick(date: "2026-12-23", slot: 2)
        XCTAssertEqual(result.openedAt, "2026-12-23T15:00:00.000Z")
    }
}
