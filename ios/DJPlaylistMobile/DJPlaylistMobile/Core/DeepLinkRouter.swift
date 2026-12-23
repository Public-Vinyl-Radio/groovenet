import Combine
import SwiftUI

/// The tab roots, in tab-bar order.
enum AppTab: Hashable {
    case home, playlists, albums, tracks, search
}

/// Id-based destinations. They load the item themselves rather than carrying a
/// model built from the id alone; `friendID` nil means the app's current library.
struct AlbumRoute: Hashable {
    let releaseID: String
    var friendID: Int?
}

struct TrackRoute: Hashable {
    let trackID: String
    var friendID: Int?
}

struct PlaylistRoute: Hashable {
    let id: Int
}

/// Today's picks (#1644). `date` nil is today.
struct PicksRoute: Hashable {
    var date: String?
}

/// Owns what is on screen: the selected tab, each tab's navigation stack, and the
/// sheets that a link has to dismiss first (#1506).
@MainActor
final class DeepLinkRouter: ObservableObject {
    @Published var selectedTab = AppTab.home
    @Published var homePath = NavigationPath()
    @Published var playlistsPath = NavigationPath()
    @Published var albumsPath = NavigationPath()
    @Published var tracksPath = NavigationPath()
    @Published var searchPath = NavigationPath()
    @Published var searchText = ""
    @Published var showSettings = false
    @Published var showNowPlaying = false
    /// A link that arrived before the tabs existed (cold launch, server setup).
    /// `MainTabView` takes it once it appears.
    @Published var pending: DeepLink?

    func binding(for tab: AppTab) -> Binding<NavigationPath> {
        switch tab {
        case .home: return Binding(get: { self.homePath }, set: { self.homePath = $0 })
        case .playlists: return Binding(get: { self.playlistsPath }, set: { self.playlistsPath = $0 })
        case .albums: return Binding(get: { self.albumsPath }, set: { self.albumsPath = $0 })
        case .tracks: return Binding(get: { self.tracksPath }, set: { self.tracksPath = $0 })
        case .search: return Binding(get: { self.searchPath }, set: { self.searchPath = $0 })
        }
    }

    /// Selects the tab, replaces its stack with `destination` (or just its root),
    /// and closes whatever is open on top.
    func handle(_ link: DeepLink, hasPlayback: Bool) {
        let opensNowPlaying = link == .nowPlaying && hasPlayback
        if !opensNowPlaying { showNowPlaying = false }
        if link != .settings { showSettings = false }

        switch link {
        case .home:
            open(.home)
        case let .spins(month, friendID):
            open(.home, SpinsRoute(month: month, friendID: friendID))
        case .albums:
            open(.albums)
        case let .albumsOfTheDay(date):
            open(.albums, PicksRoute(date: date))
        case let .album(releaseID, friendID):
            open(.albums, AlbumRoute(releaseID: releaseID, friendID: friendID))
        case .tracks:
            open(.tracks)
        case let .track(trackID, friendID):
            open(.tracks, TrackRoute(trackID: trackID, friendID: friendID))
        case .playlists:
            open(.playlists)
        case let .playlist(id):
            open(.playlists, PlaylistRoute(id: id))
        case let .search(query):
            searchText = query ?? ""
            open(.search)
        case .nowPlaying:
            if hasPlayback { showNowPlaying = true } else { open(.home) }
        case .settings:
            showSettings = true
        }
    }

    /// Handles the held link, if any.
    func flushPending(hasPlayback: Bool) {
        guard let link = pending else { return }
        pending = nil
        handle(link, hasPlayback: hasPlayback)
    }

    private func open(_ tab: AppTab) {
        replaceStack(of: tab, with: NavigationPath())
    }

    private func open<Route: Hashable>(_ tab: AppTab, _ destination: Route) {
        var path = NavigationPath()
        path.append(destination)
        replaceStack(of: tab, with: path)
    }

    private func replaceStack(of tab: AppTab, with path: NavigationPath) {
        switch tab {
        case .home: homePath = path
        case .playlists: playlistsPath = path
        case .albums: albumsPath = path
        case .tracks: tracksPath = path
        case .search: searchPath = path
        }
        selectedTab = tab
    }
}
