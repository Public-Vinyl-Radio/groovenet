import Foundation
import GroovenetAPI
import XCTest

final class HomeTests: XCTestCase {
    func testFetchHomeRequestsFriendAndDecodesSections() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.path, "/api/home")
            XCTAssertEqual(request.url?.query, "friend_id=7")
            return (200, """
                {"counts":{"tracks":4044,"albums":312,"playlists":18},
                 "new_arrivals":{"window_days":30,"unrated_count":1,"items":[
                   {"release_id":"42","title":"Selected","artist":"Ambient Works",
                    "thumbnail":"/covers/42.jpg","date_added":"2026-12-01T10:00:00.000Z",
                    "play_count":3,"album_rating":null},
                   {"release_id":"43","title":"Rated","artist":"Someone","thumbnail":null,
                    "date_added":"2026-12-02T10:00:00.000Z","play_count":0,"album_rating":0},
                   {"release_id":"44","title":"Four","artist":"Else","thumbnail":null,
                    "date_added":"2026-12-03T10:00:00.000Z","play_count":1,"album_rating":4}]},
                 "attention":{"missing_audio":1,"missing_bpm_or_key":2,"due_for_cleaning":0,"failed_jobs":null},
                 "playlists":{"draft_set":null,"recent":[
                   {"id":12,"name":"Warmup","created_at":"2026-12-07T09:00:00.000Z",
                    "track_count":9,"duration_seconds":3600,"duration_known_share":1}]}}
                """)
        }

        let home = try await client.fetchHome(friendID: 7)

        XCTAssertEqual(home.counts, .init(tracks: 4044, albums: 312, playlists: 18))
        XCTAssertEqual(home.newArrivals.windowDays, 30)
        XCTAssertEqual(home.newArrivals.unratedCount, 1)
        XCTAssertEqual(home.newArrivals.items.map(\.id), ["42", "43", "44"])
        XCTAssertEqual(home.newArrivals.items.map(\.isUnrated), [true, true, false])
        XCTAssertEqual(home.newArrivals.items[0].thumbnail, "/covers/42.jpg")
        XCTAssertEqual(home.newArrivals.items[0].playCount, 3)
        XCTAssertEqual(home.playlists.recent.first?.name, "Warmup")
        XCTAssertEqual(home.playlists.recent.first?.trackCount, 9)
        XCTAssertEqual(home.playlists.recent.first?.durationSeconds, 3600)
    }

    func testFetchHomeSurfacesServerErrors() async {
        let client = makeClient { _ in (500, "boom") }
        do {
            _ = try await client.fetchHome(friendID: 7)
            XCTFail("expected a server error")
        } catch let APIError.serverError(status, message) {
            XCTAssertEqual(status, 500)
            XCTAssertEqual(message, "boom")
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testFetchHomeReportsMalformedBodyAsDecodingError() async {
        let client = makeClient { _ in (200, #"{"counts":{}}"#) }
        do {
            _ = try await client.fetchHome(friendID: 7)
            XCTFail("expected a decoding error")
        } catch APIError.decodingError {
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testFetchSpinRecapStatsRequestsMonthAndKeepsOnlyStats() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.url?.path, "/api/spins/recap")
            XCTAssertEqual(request.url?.query, "friend_id=7&month=2026-12")
            return (200, """
                {"stats":{"spins":{"value":41,"previous":30},"hours":{"value":12.5,"previous":9},
                 "records_pulled":{"value":22,"previous":20},"new_to_rotation":{"value":3,"previous":0},
                 "hours_known_share":0.8,"hours_known_spins":30},
                 "split":{"vinyl":30,"digital":11},"by_week":[]}
                """)
        }

        let stats = try await client.fetchSpinRecapStats(friendID: 7, month: "2026-12")

        XCTAssertEqual(stats.spins.value, 41)
        XCTAssertEqual(stats.spins.previous, 30)
        XCTAssertEqual(stats.hours.value, 12.5)
        XCTAssertEqual(stats.recordsPulled.value, 22)
        XCTAssertEqual(stats.newToRotation.value, 3)
        XCTAssertEqual(stats.hoursKnownShare, 0.8)
    }

    func testFetchSpinRecapDecodesSplitAndGenreMix() async throws {
        let client = makeClient { request in
            XCTAssertEqual(request.url?.query, "friend_id=7&month=2026-10")
            return (200, """
                {"stats":{"spins":{"value":42,"previous":30},"hours":{"value":12.5,"previous":9},
                 "records_pulled":{"value":22,"previous":20},"new_to_rotation":{"value":3,"previous":0},
                 "hours_known_share":1,"hours_known_spins":42},
                 "split":{"vinyl":12,"digital":30},
                 "genre_mix":{"current":[{"genre_id":null,"name":"Latin","spins":20,"share":0.5},
                  {"genre_id":"g1","name":"Rock","spins":20,"share":0.5}],"previous":[]}}
                """)
        }

        let recap = try await client.fetchSpinRecap(friendID: 7, month: "2026-10")

        XCTAssertEqual(recap.stats.spins.value, 42)
        XCTAssertEqual(recap.split, SpinRecap.Split(vinyl: 12, digital: 30))
        XCTAssertEqual(recap.genres.map(\.name), ["Latin", "Rock"])
        XCTAssertNil(recap.genres[0].genreID)
        XCTAssertEqual(recap.genres[1].genreID, "g1")
        XCTAssertEqual(recap.genres[1].share, 0.5)
    }

    func testPlaylistInitKeepsFields() {
        let playlist = Playlist(id: 3, name: "Closing")
        XCTAssertEqual(playlist.id, 3)
        XCTAssertEqual(playlist.name, "Closing")
        XCTAssertNil(playlist.createdAt)
        XCTAssertNil(playlist.tracks)
    }
}
