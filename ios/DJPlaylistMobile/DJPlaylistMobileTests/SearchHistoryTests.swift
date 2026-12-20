import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class SearchHistoryTests: XCTestCase {
    private func album(_ name: String, artist: String) -> Album {
        Album(
            rawID: nil, releaseID: name, friendID: 1, artist: artist, name: name, physicalIdentifier: nil,
            coverURLString: nil, year: nil, label: nil, format: nil, genres: nil, styles: nil, trackCount: nil
        )
    }

    // MARK: Which section goes first

    func testAlbumsFirstWhenAnArtistStartsWithTheQuery() {
        let albums = [album("Garra", artist: "Marcos Valle"), album("Salad Days", artist: "Mac DeMarco")]
        XCTAssertEqual(SearchRanking.sectionOrder(query: "Marcos", albums: albums), [.albums, .tracks])
    }

    func testAlbumsFirstWhenATitleMatchesExactlyOrByPrefix() {
        let albums = [album("Tercos", artist: "Tercos")]
        XCTAssertEqual(SearchRanking.sectionOrder(query: "terc", albums: albums), [.albums, .tracks])
        XCTAssertEqual(SearchRanking.sectionOrder(query: "TERCOS", albums: albums), [.albums, .tracks])
    }

    func testTracksFirstWhenAlbumsAreOnlyFuzzyMatches() {
        let albums = [album("Here Comes The Cowboy", artist: "Mac Demarco"), album("Mama", artist: "Mariah")]
        XCTAssertEqual(SearchRanking.sectionOrder(query: "Marcos", albums: albums), [.tracks, .albums])
        XCTAssertEqual(SearchRanking.sectionOrder(query: "Marcos", albums: []), [.tracks, .albums])
    }

    func testMatchingIgnoresCaseAndAccentsAndSpaces() {
        let albums = [album("Café", artist: "X")]
        XCTAssertEqual(SearchRanking.sectionOrder(query: "  cafe ", albums: albums), [.albums, .tracks])
    }

    func testAMidTitleMatchIsNotClose() {
        let albums = [album("The Marcos Tapes", artist: "Someone")]
        XCTAssertEqual(SearchRanking.sectionOrder(query: "Marcos", albums: albums), [.tracks, .albums])
    }

    func testEmptyQueryKeepsAlbumsFirst() {
        XCTAssertEqual(SearchRanking.sectionOrder(query: " ", albums: []), [.albums, .tracks])
    }

    // MARK: History

    func testRecentSearchesAreNewestFirstUniqueAndCapped() {
        var history = SearchHistory()
        for index in 1...10 { history.record(query: "q\(index)") }
        XCTAssertEqual(history.recents.count, SearchHistory.maxRecents)
        XCTAssertEqual(history.recents.first, "q10")
        history.record(query: "Q5")
        XCTAssertEqual(history.recents.first, "Q5")
        XCTAssertEqual(history.recents.filter { $0.caseInsensitiveCompare("q5") == .orderedSame }.count, 1)
        history.record(query: "   ")
        XCTAssertEqual(history.recents.count, SearchHistory.maxRecents)
    }

    func testRemovingAndClearingRecents() {
        var history = SearchHistory()
        history.record(query: "a")
        history.record(query: "b")
        history.removeRecent("a")
        XCTAssertEqual(history.recents, ["b"])
        history.clearRecents()
        XCTAssertTrue(history.recents.isEmpty)
        XCTAssertTrue(history.isEmpty)
    }

    func testRecentlyOpenedKeepsTheNewestOnceAndCaps() throws {
        var history = SearchHistory()
        for index in 1...10 { history.recordOpened(RecentlyOpened(album: album("A\(index)", artist: "X"))) }
        XCTAssertEqual(history.opened.count, SearchHistory.maxOpened)
        history.recordOpened(RecentlyOpened(album: album("A5", artist: "X")))
        XCTAssertEqual(history.opened.first?.title, "A5")
        XCTAssertEqual(history.opened.filter { $0.title == "A5" }.count, 1)
        history.clearOpened()
        XCTAssertTrue(history.opened.isEmpty)
    }

    func testRecentlyOpenedRebuildsAnAlbumAndKeepsATrack() throws {
        let opened = RecentlyOpened(album: album("Garra", artist: "Marcos Valle"))
        XCTAssertEqual(opened.asAlbum.displayName, "Garra")
        XCTAssertEqual(opened.asAlbum.releaseID, "Garra")
        let track = Track(
            trackID: "t1", friendID: 1, releaseID: "9", position: "A1", title: "Song", artist: "Band",
            albumName: "LP", physicalIdentifier: nil, duration: nil, albumThumbnailURL: nil, localAudioURL: nil,
            bpm: nil, embedding: nil
        )
        let kept = RecentlyOpened(track: track)
        XCTAssertEqual(kept.kind, .track)
        XCTAssertEqual(kept.track?.trackID, "t1")
    }

    func testStorePersistsAcrossInstances() throws {
        let suite = try XCTUnwrap(UserDefaults(suiteName: "SearchHistoryTests-\(UUID().uuidString)"))
        var history = SearchHistory()
        history.record(query: "marcos")
        history.recordOpened(RecentlyOpened(album: album("Garra", artist: "Marcos Valle")))
        SearchHistoryStore(defaults: suite).save(history)
        let loaded = SearchHistoryStore(defaults: suite).load()
        XCTAssertEqual(loaded, history)
        XCTAssertEqual(SearchHistoryStore(defaults: UserDefaults(suiteName: "empty-\(UUID().uuidString)")!).load(), SearchHistory())
    }
}
