import GroovenetAPI
import SwiftUI

/// Search across albums and tracks. Empty, it shows recent searches and what was opened from
/// here; with a query, the top few albums and tracks, each section with a "See All".
struct SearchView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var router: DeepLinkRouter
    @State private var albums: [Album] = []
    @State private var tracks: [Track] = []
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var history = SearchHistoryStore().load()
    @State private var seeAll: SearchSectionKind?

    private var query: String { router.searchText.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack(path: router.binding(for: .search)) {
            List {
                if query.isEmpty {
                    startScreen
                } else {
                    ForEach(SearchRanking.sectionOrder(query: query, albums: albums), id: \.self) { kind in
                        switch kind {
                        case .albums: albumsSection
                        case .tracks: tracksSection
                        }
                    }
                }
            }
            .listStyle(.plain)
            .gnScreen()
            .overlay { overlay }
            .navigationTitle("Search")
            .navigationDestination(for: Album.self) { album in
                AlbumDetailView(album: album).onAppear { opened(RecentlyOpened(album: album)) }
            }
            .navigationDestination(for: Track.self) { track in
                TrackDetailView(track: track).onAppear { opened(RecentlyOpened(track: track)) }
            }
            .navigationDestination(item: $seeAll) { kind in
                SearchAllView(kind: kind, query: query)
            }
            .linkedDestinations()
            .searchable(text: $router.searchText, prompt: "Albums and tracks")
            .onSubmit(of: .search) { remember(query) }
            .settingsAvatar()
            .task(id: query) { await search() }
            .alert("Error", isPresented: .constant(errorMessage != nil)) {
                Button("OK") { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "Unknown error")
            }
        }
    }

    // MARK: Start screen

    @ViewBuilder private var startScreen: some View {
        if !history.recents.isEmpty {
            Section {
                ForEach(history.recents, id: \.self) { recent in
                    Button {
                        router.searchText = recent
                    } label: {
                        Label(recent, systemImage: "clock.arrow.circlepath")
                            .foregroundStyle(Theme.ink)
                    }
                    .gnRow()
                }
                .onDelete { offsets in
                    for index in offsets { history.removeRecent(history.recents[index]) }
                    SearchHistoryStore().save(history)
                }
            } header: {
                HStack {
                    GNSectionLabel(title: "Recent Searches")
                    Button("Clear") {
                        history.clearRecents()
                        SearchHistoryStore().save(history)
                    }
                    .font(.gn(.subheadline))
                    .foregroundStyle(Theme.muted)
                }
                .textCase(nil)
                .padding(.vertical, 4)
            }
        }
        if !history.opened.isEmpty {
            Section {
                ForEach(history.opened) { item in
                    openedRow(item).gnRow()
                }
            } header: {
                GNSectionLabel(title: "Recently Opened").textCase(nil).padding(.vertical, 4)
            }
        }
    }

    @ViewBuilder private func openedRow(_ item: RecentlyOpened) -> some View {
        let cover = item.coverURLString.flatMap {
            ArtworkURL.normalized(from: $0, relativeTo: appState.normalizedServerURL)
        }
        let label = HStack(spacing: 12) {
            GNCover(url: cover, size: .small).frame(width: 48, height: 48)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(.gn(.headline)).lineLimit(1)
                Text(item.subtitle).font(.gn(.subheadline)).foregroundStyle(Theme.muted).lineLimit(1)
            }
        }
        switch item.kind {
        case .album: NavigationLink(value: item.asAlbum) { label }.gnCoverSeparator()
        case .track:
            if let track = item.track { NavigationLink(value: track) { label }.gnCoverSeparator() }
        }
    }

    // MARK: Results

    @ViewBuilder private var albumsSection: some View {
        if !albums.isEmpty {
            Section {
                ForEach(albums.prefix(SearchRanking.albumPreview)) { album in
                    NavigationLink(value: album) {
                        AlbumRow(album: album, coverURL: album.coverArtURL(relativeTo: appState.normalizedServerURL))
                    }
                    .gnCoverSeparator()
                    .gnRow()
                    .simultaneousGesture(TapGesture().onEnded { remember(query) })
                }
            } header: {
                GNSectionLabel(title: "Albums", allAction: { seeAll = .albums }).textCase(nil).padding(.vertical, 4)
            }
        }
    }

    @ViewBuilder private var tracksSection: some View {
        if !tracks.isEmpty {
            Section {
                ForEach(tracks.prefix(SearchRanking.trackPreview)) { track in
                    NavigationLink(value: track) {
                        TrackRow(track: track, coverURL: track.albumArtURL(relativeTo: appState.normalizedServerURL))
                    }
                    .gnCoverSeparator()
                    .gnRow()
                    .simultaneousGesture(TapGesture().onEnded { remember(query) })
                }
            } header: {
                GNSectionLabel(title: "Tracks", allAction: { seeAll = .tracks }).textCase(nil).padding(.vertical, 4)
            }
        }
    }

    @ViewBuilder private var overlay: some View {
        if query.isEmpty {
            if history.isEmpty {
                ContentUnavailableView(
                    "Search Your Library",
                    systemImage: "magnifyingglass",
                    description: Text("Find albums and tracks by title, artist or library ID.")
                )
            }
        } else if isLoading && albums.isEmpty && tracks.isEmpty {
            ProgressView("Searching...")
        } else if !isLoading && albums.isEmpty && tracks.isEmpty {
            ContentUnavailableView.search(text: query)
        }
    }

    // MARK: History

    private func remember(_ text: String) {
        guard !text.isEmpty else { return }
        history.record(query: text)
        SearchHistoryStore().save(history)
    }

    private func opened(_ item: RecentlyOpened) {
        history.recordOpened(item)
        SearchHistoryStore().save(history)
    }

    // MARK: Loading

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

/// "See All": every result of one kind, with the Albums tab's paging.
struct SearchAllView: View {
    let kind: SearchSectionKind
    let query: String

    @EnvironmentObject private var appState: AppState
    @State private var albums: [Album] = []
    @State private var tracks: [Track] = []
    @State private var isLoading = false
    @State private var canLoadMore = true
    @State private var errorMessage: String?

    private let pageSize = 50

    var body: some View {
        List {
            switch kind {
            case .albums:
                ForEach(albums) { album in
                    NavigationLink(value: album) {
                        AlbumRow(album: album, coverURL: album.coverArtURL(relativeTo: appState.normalizedServerURL))
                    }
                    .gnCoverSeparator()
                    .gnRow()
                    .onAppear { if album.id == albums.last?.id { Task { await loadAlbums() } } }
                }
            case .tracks:
                ForEach(tracks) { track in
                    NavigationLink(value: track) {
                        TrackRow(track: track, coverURL: track.albumArtURL(relativeTo: appState.normalizedServerURL))
                    }
                    .gnCoverSeparator()
                    .gnRow()
                }
            }
            if isLoading && !(albums.isEmpty && tracks.isEmpty) {
                HStack { Spacer(); ProgressView(); Spacer() }
            }
        }
        .listStyle(.plain)
        .gnScreen()
        .overlay {
            if isLoading && albums.isEmpty && tracks.isEmpty {
                ProgressView("Searching...")
            } else if !isLoading && albums.isEmpty && tracks.isEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
        .navigationTitle(kind == .albums ? "Albums" : "Tracks")
        .navigationBarTitleDisplayMode(.inline)
        .task { kind == .albums ? await loadAlbums() : await loadTracks() }
        .alert("Error", isPresented: .constant(errorMessage != nil)) {
            Button("OK") { errorMessage = nil }
        } message: {
            Text(errorMessage ?? "Unknown error")
        }
    }

    private var service: PlaylistService? {
        appState.normalizedServerURL.map { PlaylistService(client: APIClient(serverURL: $0)) }
    }

    private func loadAlbums() async {
        guard let service, canLoadMore, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let page = try await service.fetchAlbums(
                query: query, friendID: appState.defaultFriendID, limit: pageSize, offset: albums.count
            )
            albums += page
            canLoadMore = page.count == pageSize
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadTracks() async {
        guard let service else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            tracks = try await service.searchTracks(query: query, friendID: appState.defaultFriendID)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
