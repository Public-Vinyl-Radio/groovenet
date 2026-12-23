import SwiftUI
import XCTest
@testable import DJPlaylistMobile

final class DeepLinkTests: XCTestCase {
    private let server = URL(string: "http://groovenet.local:3000")!

    private func parse(_ string: String, server: URL? = nil) -> DeepLink? {
        DeepLink.parse(URL(string: string)!, serverURL: server)
    }

    // MARK: Routes

    func testEveryRoute() {
        XCTAssertEqual(parse("groovenet://"), .home)
        XCTAssertEqual(parse("groovenet://home"), .home)
        XCTAssertEqual(parse("groovenet://spins"), .spins(month: nil, friendID: nil))
        XCTAssertEqual(parse("groovenet://spins?month=2026-10"), .spins(month: "2026-10", friendID: nil))
        XCTAssertEqual(parse("groovenet://albums"), .albums)
        XCTAssertEqual(parse("groovenet://albums/123"), .album(releaseID: "123", friendID: nil))
        XCTAssertEqual(parse("groovenet://tracks"), .tracks)
        XCTAssertEqual(parse("groovenet://tracks/abc-1"), .track(trackID: "abc-1", friendID: nil))
        XCTAssertEqual(parse("groovenet://playlists"), .playlists)
        XCTAssertEqual(parse("groovenet://playlists/7"), .playlist(id: 7))
        XCTAssertEqual(parse("groovenet://search?q=cumbia"), .search(query: "cumbia"))
        XCTAssertEqual(parse("groovenet://search"), .search(query: nil))
        XCTAssertEqual(parse("groovenet://now-playing"), .nowPlaying)
        XCTAssertEqual(parse("groovenet://settings"), .settings)
    }

    func testTodaysPicksLink() {
        XCTAssertEqual(parse("groovenet://albums/of-the-day?date=2026-12-23"), .albumsOfTheDay(date: "2026-12-23"))
        XCTAssertEqual(parse("groovenet://albums/of-the-day"), .albumsOfTheDay(date: nil))
        XCTAssertEqual(parse("groovenet://albums/of-the-day/?date=2024-02-29"), .albumsOfTheDay(date: "2024-02-29"))
        // The web page is the same path.
        XCTAssertEqual(
            parse("http://groovenet.local:3000/albums/of-the-day?date=2026-12-23", server: server),
            .albumsOfTheDay(date: "2026-12-23")
        )
        // A date has to be a real one; a bad date is not quietly today.
        for bad in ["2026-13-01", "2026-02-30", "2025-02-29", "2026-12-00", "2026-1-5", "yesterday", "20261223", "2026-12-23-1", ""] {
            XCTAssertNil(parse("groovenet://albums/of-the-day?date=\(bad)"), bad)
        }
        XCTAssertNil(parse("groovenet://albums/of-the-day/extra"))
        // The old headline-album link still opens that album, and a release id is not shadowed.
        XCTAssertEqual(parse("groovenet://albums/123?friend_id=6"), .album(releaseID: "123", friendID: 6))
    }

    func testFriendID() {
        XCTAssertEqual(parse("groovenet://albums/9?friend_id=2"), .album(releaseID: "9", friendID: 2))
        XCTAssertEqual(parse("groovenet://tracks/9?friend_id=2"), .track(trackID: "9", friendID: 2))
        XCTAssertEqual(parse("groovenet://spins?month=2026-01&friend_id=3"), .spins(month: "2026-01", friendID: 3))
        XCTAssertNil(parse("groovenet://albums/9?friend_id=abc"))
        XCTAssertNil(parse("groovenet://albums/9?friend_id=0"))
        XCTAssertNil(parse("groovenet://albums/9?friend_id=-4"))
    }

    // MARK: Shape

    func testTrailingSlashesAndCase() {
        XCTAssertEqual(parse("groovenet://albums/"), .albums)
        XCTAssertEqual(parse("groovenet://albums/123/"), .album(releaseID: "123", friendID: nil))
        XCTAssertEqual(parse("groovenet:///albums/123"), .album(releaseID: "123", friendID: nil))
        XCTAssertEqual(parse("GROOVENET://Albums/Abc"), .album(releaseID: "Abc", friendID: nil))
    }

    func testPercentEncoding() {
        XCTAssertEqual(parse("groovenet://tracks/a%20b"), .track(trackID: "a b", friendID: nil))
        XCTAssertEqual(parse("groovenet://albums/a%2Fb"), .album(releaseID: "a/b", friendID: nil))
        XCTAssertEqual(parse("groovenet://search?q=cumbia%20sonidera"), .search(query: "cumbia sonidera"))
    }

    func testBlankSearchIsEmpty() {
        XCTAssertEqual(parse("groovenet://search?q="), .search(query: nil))
        XCTAssertEqual(parse("groovenet://search?q=%20%20"), .search(query: nil))
    }

    func testBadLinksAreNil() {
        XCTAssertNil(parse("groovenet://nope"))
        XCTAssertNil(parse("groovenet://albums/1/2"))
        XCTAssertNil(parse("groovenet://home/1"))
        XCTAssertNil(parse("groovenet://spins/1"))
        XCTAssertNil(parse("groovenet://search/1"))
        XCTAssertNil(parse("groovenet://now-playing/1"))
        XCTAssertNil(parse("groovenet://settings/x"))
        XCTAssertNil(parse("groovenet://playlists/abc"))
        XCTAssertNil(parse("groovenet://playlists/0"))
        XCTAssertNil(parse("groovenet://playlists/-1"))
        XCTAssertNil(parse("groovenet://playlists/٣"))
        XCTAssertNil(parse("groovenet://albums//5"))
        XCTAssertNil(parse("mailto:me@example.com"))
        XCTAssertNil(parse("ftp://groovenet.local/albums"))
    }

    func testBadMonths() {
        for month in ["2026", "2026-13", "2026-00", "26-10", "2026-1", "abcd-10", "2026-10-01", "٢٠٢٦-١٠", ""] {
            XCTAssertNil(parse("groovenet://spins?month=\(month)"), month)
        }
    }

    // MARK: Web URLs

    func testWebURLs() {
        XCTAssertEqual(parse("http://groovenet.local:3000/albums/123?friend_id=2", server: server),
                       .album(releaseID: "123", friendID: 2))
        XCTAssertEqual(parse("http://groovenet.local:3000/tracks/9", server: server), .track(trackID: "9", friendID: nil))
        XCTAssertEqual(parse("http://groovenet.local:3000/playlists/4", server: server), .playlist(id: 4))
        XCTAssertEqual(parse("http://groovenet.local:3000/spins?month=2026-10", server: server),
                       .spins(month: "2026-10", friendID: nil))
        XCTAssertEqual(parse("http://GrooveNet.local:3000/", server: server), .home)
        XCTAssertEqual(parse("http://groovenet.local:3000", server: server), .home)
        XCTAssertNil(parse("http://groovenet.local:3000/unknown", server: server))
    }

    func testWebURLsMustMatchTheServer() {
        XCTAssertNil(parse("http://groovenet.local:3000/albums/1"))
        XCTAssertNil(parse("http://other.local:3000/albums/1", server: server))
        XCTAssertNil(parse("http://groovenet.local:4000/albums/1", server: server))
        XCTAssertNil(parse("https://groovenet.local:3000/albums/1", server: server))
    }

    func testDefaultPortsMatch() {
        let secure = URL(string: "https://music.example.com")!
        XCTAssertEqual(parse("https://music.example.com/playlists/2", server: secure), .playlist(id: 2))
        XCTAssertEqual(parse("https://music.example.com:443/playlists/2", server: secure), .playlist(id: 2))
        XCTAssertNil(parse("http://music.example.com/playlists/2", server: secure))
        let plain = URL(string: "http://music.example.com")!
        XCTAssertEqual(parse("http://music.example.com:80/albums/1", server: plain), .album(releaseID: "1", friendID: nil))
    }
}

@MainActor
final class DeepLinkRouterTests: XCTestCase {
    func testTabLinksReplaceThatTabsStack() {
        let router = DeepLinkRouter()
        router.albumsPath.append(AlbumRoute(releaseID: "old"))
        router.handle(.album(releaseID: "1", friendID: 2), hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .albums)
        XCTAssertEqual(router.albumsPath.count, 1)

        router.handle(.albums, hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .albums)
        XCTAssertEqual(router.albumsPath.count, 0)

        router.handle(.track(trackID: "t", friendID: nil), hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .tracks)
        XCTAssertEqual(router.tracksPath.count, 1)
        router.handle(.tracks, hasPlayback: false)
        XCTAssertEqual(router.tracksPath.count, 0)

        router.handle(.playlist(id: 3), hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .playlists)
        XCTAssertEqual(router.playlistsPath.count, 1)
        router.handle(.playlists, hasPlayback: false)
        XCTAssertEqual(router.playlistsPath.count, 0)

        router.handle(.spins(month: "2026-10", friendID: nil), hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .home)
        XCTAssertEqual(router.homePath.count, 1)
        router.handle(.home, hasPlayback: false)
        XCTAssertEqual(router.homePath.count, 0)
    }

    func testTodaysPicksOpenOnTheAlbumsTab() {
        let router = DeepLinkRouter()
        router.albumsPath.append(AlbumRoute(releaseID: "old"))
        router.showSettings = true
        router.handle(.albumsOfTheDay(date: "2026-12-23"), hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .albums)
        XCTAssertEqual(router.albumsPath.count, 1)
        XCTAssertFalse(router.showSettings)
        router.handle(.albumsOfTheDay(date: nil), hasPlayback: false)
        XCTAssertEqual(router.albumsPath.count, 1)
    }

    func testAHeldPicksLinkIsHandledOnce() {
        let router = DeepLinkRouter()
        router.pending = .albumsOfTheDay(date: "2026-12-23")
        router.flushPending(hasPlayback: false)
        XCTAssertNil(router.pending)
        XCTAssertEqual(router.selectedTab, .albums)
        XCTAssertEqual(router.albumsPath.count, 1)
    }

    func testSearchFillsTheQuery() {
        let router = DeepLinkRouter()
        router.handle(.search(query: "cumbia"), hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .search)
        XCTAssertEqual(router.searchText, "cumbia")
        router.handle(.search(query: nil), hasPlayback: false)
        XCTAssertEqual(router.searchText, "")
        XCTAssertEqual(router.searchPath.count, 0)
    }

    func testLinksDismissSheets() {
        let router = DeepLinkRouter()
        router.showSettings = true
        router.showNowPlaying = true
        router.handle(.albums, hasPlayback: true)
        XCTAssertFalse(router.showSettings)
        XCTAssertFalse(router.showNowPlaying)
    }

    func testSettingsKeepsTheTabAndClosesNowPlaying() {
        let router = DeepLinkRouter()
        router.selectedTab = .tracks
        router.showNowPlaying = true
        router.handle(.settings, hasPlayback: true)
        XCTAssertTrue(router.showSettings)
        XCTAssertFalse(router.showNowPlaying)
        XCTAssertEqual(router.selectedTab, .tracks)
    }

    func testNowPlayingNeedsPlayback() {
        let router = DeepLinkRouter()
        router.selectedTab = .albums
        router.showSettings = true
        router.handle(.nowPlaying, hasPlayback: true)
        XCTAssertTrue(router.showNowPlaying)
        XCTAssertFalse(router.showSettings)
        XCTAssertEqual(router.selectedTab, .albums)

        router.handle(.nowPlaying, hasPlayback: false)
        XCTAssertFalse(router.showNowPlaying)
        XCTAssertEqual(router.selectedTab, .home)
    }

    func testPendingLinkIsHandledOnce() {
        let router = DeepLinkRouter()
        router.flushPending(hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .home)

        router.pending = .playlists
        router.flushPending(hasPlayback: false)
        XCTAssertNil(router.pending)
        XCTAssertEqual(router.selectedTab, .playlists)
    }

    func testBindingsReadAndWriteEachStack() {
        let router = DeepLinkRouter()
        for tab in [AppTab.home, .playlists, .albums, .tracks, .search] {
            let binding = router.binding(for: tab)
            var path = NavigationPath()
            path.append(PlaylistRoute(id: 1))
            binding.wrappedValue = path
            XCTAssertEqual(binding.wrappedValue.count, 1, "\(tab)")
        }
        XCTAssertEqual(router.homePath.count, 1)
        XCTAssertEqual(router.searchPath.count, 1)
    }
}
