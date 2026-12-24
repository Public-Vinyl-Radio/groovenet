import GroovenetAPI
import SwiftUI

struct AlbumsView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var router: DeepLinkRouter
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @State private var albums: [Album] = []
    @State private var friends: [Friend] = []
    @State private var selectedFriendID: Int?
    @State private var hasAppliedDefault = false
    @State private var hasLoadedInitialData = false
    @State private var searchText = ""
    @State private var isLoading = false
    @State private var isLoadingMore = false
    @State private var canLoadMoreAlbums = true
    @State private var nextAlbumOffset = 0
    @State private var errorMessage: String?
    @State private var searchTask: Task<Void, Never>?
    @SceneStorage("AlbumsView.visibleAlbumID") private var visibleAlbumID: String?

    private let albumPageSize = 50
    private var activeFriendID: Int? { selectedFriendID }

    private var selectedFriendName: String {
        if let selectedFriendID,
           let friend = friends.first(where: { $0.id == selectedFriendID }) {
            return friend.username
        }
        return "All Libraries"
    }

    /// Landscape on iPhone: the list becomes Cover Flow. Only this tab looks at it.
    private var isCoverFlow: Bool { verticalSizeClass == .compact }

    var body: some View {
        NavigationStack(path: router.binding(for: .albums)) {
            albumList
                .overlay {
                    if isCoverFlow && !albums.isEmpty {
                        coverFlow
                    }
                }
                .toolbar(isCoverFlow && !albums.isEmpty ? .hidden : .automatic, for: .navigationBar)
                .toolbar(isCoverFlow && !albums.isEmpty ? .hidden : .automatic, for: .tabBar)
                .navigationDestination(for: Album.self) { album in
                    AlbumDetailView(album: album)
                }
                .linkedDestinations()
        }
    }

    private var coverFlow: some View {
        CoverFlowView(
            albums: albums,
            position: $visibleAlbumID,
            serverURL: appState.normalizedServerURL,
            loadTracks: { album in await loadTracks(for: album) },
            loadMore: { Task { await loadAlbums(reset: false) } }
        )
        .background(Theme.ground.ignoresSafeArea())
        .foregroundStyle(Theme.ink)
        .tint(Theme.accent)
    }

    private func loadTracks(for album: Album) async -> [Track] {
        #if DEBUG
        if CoverFlowFixtures.isEnabled { return CoverFlowFixtures.tracks(for: album) }
        #endif
        guard let service, let releaseID = album.releaseID, let friendID = album.friendID else { return [] }
        return (try? await service.fetchAlbumDetail(releaseID: releaseID, friendID: friendID).tracks) ?? []
    }

    private var albumList: some View {
        Group {
            List {
                ForEach(albums) { album in
                    NavigationLink(value: album) {
                        AlbumRow(album: album, coverURL: album.coverArtURL(relativeTo: appState.normalizedServerURL))
                            .gnCoverSeparator()
                    }
                    .gnRow()
                    .onAppear {
                        loadMoreAlbumsIfNeeded(currentAlbum: album)
                    }
                }

                if isLoadingMore {
                    HStack {
                        Spacer()
                        ProgressView()
                        Spacer()
                    }
                }
            }
            .listStyle(.plain)
            .gnScreen()
            .scrollPosition(id: $visibleAlbumID, anchor: .top)
            .overlay {
                if isLoading && albums.isEmpty {
                    ProgressView("Loading albums...")
                } else if !isLoading && albums.isEmpty {
                    ContentUnavailableView(
                        searchText.isEmpty ? "No Albums" : "No Results",
                        systemImage: "opticaldisc",
                        description: Text(searchText.isEmpty
                            ? "No albums were returned by the server."
                            : "Try a different search term.")
                    )
                }
            }
            .navigationTitle("Albums")
            .settingsAvatar()
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Picker("Library", selection: $selectedFriendID) {
                            Text("All Libraries")
                                .tag(nil as Int?)
                            ForEach(friends) { friend in
                                Text(friend.username)
                                    .tag(friend.id as Int?)
                            }
                        }
                    } label: {
                        Label(selectedFriendName, systemImage: "person.crop.circle")
                    }
                }
            }
            .searchable(text: $searchText, prompt: "Search albums")
            .refreshable {
                await loadAlbums(reset: true)
            }
            .task {
                guard !hasLoadedInitialData else { return }

                if !hasAppliedDefault {
                    selectedFriendID = appState.defaultFriendID
                    hasAppliedDefault = true
                }
                await loadFriends()
                await loadAlbums(reset: true)
                hasLoadedInitialData = true
            }
            .onChange(of: searchText) { _, newValue in
                scheduleSearch(for: newValue)
            }
            .onChange(of: selectedFriendID) {
                guard hasLoadedInitialData else { return }
                Task { await loadAlbums(reset: true) }
            }
            .onDisappear {
                searchTask?.cancel()
            }
            .alert("Error", isPresented: .constant(errorMessage != nil)) {
                Button("OK") { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "Unknown error")
            }
        }
    }

    private var service: PlaylistService? {
        guard let url = appState.normalizedServerURL else { return nil }
        return PlaylistService(client: APIClient(serverURL: url))
    }


    private func loadFriends() async {
        #if DEBUG
        if CoverFlowFixtures.isEnabled { return }
        #endif
        guard let service else { return }
        do {
            friends = try await service.fetchFriends()
        } catch {
            friends = []
        }
    }

    private func scheduleSearch(for query: String) {
        guard hasLoadedInitialData else { return }

        searchTask?.cancel()
        searchTask = Task {
            if !query.isEmpty {
                try? await Task.sleep(for: .milliseconds(300))
            }
            guard !Task.isCancelled else { return }
            await loadAlbums(reset: true)
        }
    }

    private func loadAlbums(reset: Bool) async {
        #if DEBUG
        if CoverFlowFixtures.isEnabled {
            guard reset else { return }
            let all = CoverFlowFixtures.albums()
            let query = searchText.lowercased()
            albums = query.isEmpty ? all : all.filter { ($0.name ?? "").lowercased().contains(query) || ($0.artist ?? "").lowercased().contains(query) }
            canLoadMoreAlbums = false
            return
        }
        #endif
        guard let service else { return }
        guard reset || canLoadMoreAlbums else { return }
        guard reset || !isLoadingMore else { return }

        if reset {
            isLoading = true
            canLoadMoreAlbums = true
            nextAlbumOffset = 0
            visibleAlbumID = nil
        } else {
            isLoadingMore = true
        }

        defer {
            isLoading = false
            isLoadingMore = false
        }

        do {
            let page = try await service.fetchAlbums(
                query: searchText,
                friendID: activeFriendID,
                limit: albumPageSize,
                offset: reset ? 0 : nextAlbumOffset
            )
            let previousCount = albums.count
            if reset {
                albums = page
            } else {
                appendUniqueAlbums(page)
            }
            nextAlbumOffset = albums.count
            canLoadMoreAlbums = page.count == albumPageSize && (reset || albums.count > previousCount)
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadMoreAlbumsIfNeeded(currentAlbum: Album) {
        guard canLoadMoreAlbums, !isLoading, !isLoadingMore else { return }
        guard albums.suffix(8).contains(currentAlbum) else { return }

        Task {
            await loadAlbums(reset: false)
        }
    }

    private func appendUniqueAlbums(_ newAlbums: [Album]) {
        var seenIDs = Set(albums.map(\.id))
        let uniqueNewAlbums = newAlbums.filter { album in
            seenIDs.insert(album.id).inserted
        }
        albums.append(contentsOf: uniqueNewAlbums)
    }
}

#Preview {
    AlbumsView()
        .environmentObject(AppState())
        .environmentObject(AudioPlayerService())
        .environment(PlaybackTargetModel(local: nil))
}
