import GroovenetAPI
import SwiftUI

/// Loads an item by id for a link, then shows the ordinary detail screen.
private struct LinkedItemView<Item, Content: View>: View {
    let loading: String
    let notFound: String
    let load: () async throws -> Item?
    @ViewBuilder let content: (Item) -> Content

    private enum Phase {
        case loading
        case loaded(Item)
        case missing(String)
    }

    @State private var phase = Phase.loading

    var body: some View {
        switch phase {
        case .loading:
            ProgressView(loading)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.ground)
                .task { await run() }
        case let .loaded(item):
            content(item)
        case let .missing(message):
            ContentUnavailableView("Not Found", systemImage: "questionmark.folder", description: Text(message))
                .background(Theme.ground)
        }
    }

    private func run() async {
        do {
            if let item = try await load() {
                phase = .loaded(item)
            } else {
                phase = .missing(notFound)
            }
        } catch is CancellationError {
            return
        } catch {
            phase = .missing(error.localizedDescription)
        }
    }
}

/// An album opened from a link: `groovenet://albums/{releaseId}`.
struct AlbumRouteView: View {
    @EnvironmentObject private var appState: AppState
    let route: AlbumRoute

    var body: some View {
        LinkedItemView<Album, AlbumDetailView>(loading: "Loading album...", notFound: "This album is not in the library.") {
            guard let url = appState.normalizedServerURL,
                  let friendID = route.friendID ?? appState.defaultFriendID else { return nil }
            let service = PlaylistService(client: APIClient(serverURL: url))
            return try await service.fetchAlbumDetail(releaseID: route.releaseID, friendID: friendID).album
        } content: { AlbumDetailView(album: $0) }
    }
}

/// A track opened from a link: `groovenet://tracks/{trackId}`.
struct TrackRouteView: View {
    @EnvironmentObject private var appState: AppState
    let route: TrackRoute

    var body: some View {
        LinkedItemView<Track, TrackDetailView>(loading: "Loading track...", notFound: "This track is not in the library.") {
            guard let url = appState.normalizedServerURL,
                  let friendID = route.friendID ?? appState.defaultFriendID else { return nil }
            let service = PlaylistService(client: APIClient(serverURL: url))
            return try await service.fetchTrackDetail(trackID: route.trackID, friendID: friendID)
        } content: { TrackDetailView(track: $0) }
    }
}

/// A playlist opened from a link: `groovenet://playlists/{id}`.
struct PlaylistRouteView: View {
    @EnvironmentObject private var appState: AppState
    let route: PlaylistRoute

    var body: some View {
        LinkedItemView<Playlist, PlaylistDetailView>(loading: "Loading playlist...", notFound: "This playlist does not exist.") {
            guard let url = appState.normalizedServerURL else { return nil }
            let service = PlaylistService(client: APIClient(serverURL: url))
            return try await service.fetchPlaylists().first { $0.id == route.id }
        } content: { PlaylistDetailView(playlist: $0) }
    }
}

extension View {
    /// The id-based destinations every tab's stack accepts.
    func linkedDestinations() -> some View {
        navigationDestination(for: AlbumRoute.self) { AlbumRouteView(route: $0) }
            .navigationDestination(for: TrackRoute.self) { TrackRouteView(route: $0) }
            .navigationDestination(for: PlaylistRoute.self) { PlaylistRouteView(route: $0) }
            .navigationDestination(for: PicksRoute.self) { PicksRouteView(route: $0) }
    }
}
