import GroovenetAPI
import SwiftUI

/// Search across albums and tracks.
struct SearchView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var router: DeepLinkRouter
    @State private var albums: [Album] = []
    @State private var tracks: [Track] = []
    @State private var isLoading = false
    @State private var errorMessage: String?

    private var searchText: String {
        get { router.searchText }
        nonmutating set { router.searchText = newValue }
    }

    private var query: String { searchText.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack(path: router.binding(for: .search)) {
            List {
                if !albums.isEmpty {
                    Section {
                        ForEach(albums) { album in
                            NavigationLink(value: album) {
                                HStack(spacing: 12) {
                                    GNCover(url: album.coverArtURL(relativeTo: appState.normalizedServerURL), size: .small)
                                        .frame(width: 48, height: 48)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(album.displayName)
                                            .font(.gn(.headline))
                                            .lineLimit(1)
                                        Text(album.displayArtist)
                                            .font(.gn(.subheadline))
                                            .foregroundStyle(Theme.muted)
                                            .lineLimit(1)
                                    }
                                }
                            }
                            .gnCoverSeparator()
                            .gnRow()
                        }
                    } header: {
                        GNSectionLabel(title: "Albums").textCase(nil).padding(.vertical, 4)
                    }
                }

                if !tracks.isEmpty {
                    Section {
                        ForEach(tracks) { track in
                            NavigationLink(value: track) {
                                HStack(spacing: 12) {
                                    GNCover(url: track.albumArtURL(relativeTo: appState.normalizedServerURL), size: .small)
                                        .frame(width: 48, height: 48)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(track.displayTitle)
                                            .font(.gn(.headline))
                                            .lineLimit(1)
                                        Text(track.displayArtist)
                                            .font(.gn(.subheadline))
                                            .foregroundStyle(Theme.muted)
                                            .lineLimit(1)
                                    }
                                }
                            }
                            .gnCoverSeparator()
                            .gnRow()
                        }
                    } header: {
                        GNSectionLabel(title: "Tracks").textCase(nil).padding(.vertical, 4)
                    }
                }
            }
            .listStyle(.plain)
            .gnScreen()
            .overlay {
                if query.isEmpty {
                    ContentUnavailableView(
                        "Search Your Library",
                        systemImage: "magnifyingglass",
                        description: Text("Find albums and tracks by title, artist or library ID.")
                    )
                } else if isLoading && albums.isEmpty && tracks.isEmpty {
                    ProgressView("Searching...")
                } else if !isLoading && albums.isEmpty && tracks.isEmpty {
                    ContentUnavailableView.search(text: query)
                }
            }
            .navigationTitle("Search")
            .navigationDestination(for: Album.self) { AlbumDetailView(album: $0) }
            .navigationDestination(for: Track.self) { TrackDetailView(track: $0) }
            .linkedDestinations()
            .searchable(text: $router.searchText, prompt: "Albums and tracks")
            .settingsAvatar()
            .task(id: query) { await search() }
            .alert("Error", isPresented: .constant(errorMessage != nil)) {
                Button("OK") { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "Unknown error")
            }
        }
    }

    private func search() async {
        guard !query.isEmpty else {
            albums = []
            tracks = []
            return
        }
        guard let url = appState.normalizedServerURL else { return }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }

        let service = PlaylistService(client: APIClient(serverURL: url))
        isLoading = true
        defer { isLoading = false }
        do {
            async let foundAlbums = service.fetchAlbums(query: query, friendID: appState.defaultFriendID, limit: 10, offset: 0)
            async let foundTracks = service.searchTracks(query: query, friendID: appState.defaultFriendID)
            let (newAlbums, newTracks) = try await (foundAlbums, foundTracks)
            guard !Task.isCancelled else { return }
            albums = newAlbums
            tracks = Array(newTracks.prefix(20))
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
