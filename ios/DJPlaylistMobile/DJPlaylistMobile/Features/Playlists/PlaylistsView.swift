import GroovenetAPI
import SwiftUI

struct PlaylistsView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var offlinePlaylists: OfflinePlaylistStore
    @State private var listingUnavailable = false
    @State private var playlists: [Playlist] = []
    @EnvironmentObject private var router: DeepLinkRouter
    @State private var filter: PlaylistFilter = .all
    @State private var togglingPlaylistIDs: Set<Int> = []
    @State private var searchText = ""
    @State private var isLoadingPlaylists = false
    @State private var errorMessage: String?
    @State private var showCreatePlaylist = false
    @State private var newPlaylistName = ""
    @State private var isCreating = false

    /// Server playlists, plus saved copies the server list does not show, which stay
    /// reachable when the server is unreachable.
    private var rows: [PlaylistRow] {
        let saved = offlinePlaylists.savedPlaylists(serverURL: appState.normalizedServerURL)
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches: (String) -> Bool = { query.isEmpty || $0.localizedCaseInsensitiveContains(query) }

        var result = playlists.filter { matches($0.name) }.map { playlist in
            PlaylistRow(playlist: playlist, saved: saved.first { $0.id == playlist.id })
        }
        let serverIDs = Set(playlists.map { $0.id })
        for copy in saved where (listingUnavailable || !serverIDs.contains(copy.id)) && matches(copy.name) {
            if let index = result.firstIndex(where: { $0.id == copy.id }) {
                result[index].serverUnavailable = listingUnavailable
            } else {
                result.append(PlaylistRow(playlist: nil, saved: copy))
            }
        }
        return filter == .downloaded ? result.filter { $0.saved != nil } : result
    }

    var body: some View {
        let rows = rows
        NavigationStack(path: $router.playlistsPath) {
            List {
                Section {
                    Picker("Show", selection: $filter) {
                        ForEach(PlaylistFilter.allCases) { option in
                            Text(option.title).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)
                    .gnRow()
                    .listRowSeparator(.hidden)
                }

                if listingUnavailable, rows.contains(where: { $0.saved != nil }) {
                    Section {
                        Label("Couldn’t load server playlists", systemImage: "wifi.exclamationmark")
                            .font(.gn(.footnote))
                            .foregroundStyle(Theme.muted)
                            .gnRow()
                    }
                }

                if let error = offlinePlaylists.loadError {
                    Section {
                        Label("Couldn’t open saved playlists: \(error.localizedDescription)", systemImage: "exclamationmark.circle")
                            .font(.gn(.footnote))
                            .foregroundStyle(Theme.muted)
                            .gnRow()
                    }
                }

                Section {
                    ForEach(rows) { row in
                        playlistRow(row)
                            .gnRow()
                    }
                } header: {
                    GNSectionLabel(title: filter == .downloaded ? OfflineWording.keptFilter : "Playlists")
                        .textCase(nil)
                        .padding(.vertical, 4)
                }
            }
            .listStyle(.plain)
            .gnScreen()
            .overlay {
                if isLoadingPlaylists && playlists.isEmpty && rows.isEmpty {
                    ProgressView("Loading playlists...")
                } else if !isLoadingPlaylists && rows.isEmpty {
                    ContentUnavailableView(
                        emptyTitle,
                        systemImage: filter == .downloaded ? "arrow.down.circle" : "music.note.list",
                        description: Text(emptyDescription)
                    )
                }
            }
            .refreshable {
                await loadPlaylists()
            }
            .navigationTitle("Playlists")
            .settingsAvatar()
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("New Playlist", systemImage: "plus") {
                            newPlaylistName = ""
                            showCreatePlaylist = true
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                }
            }
            .alert("New Playlist", isPresented: $showCreatePlaylist) {
                TextField("Playlist name", text: $newPlaylistName)
                Button("Cancel", role: .cancel) { }
                Button("Create") {
                    Task { await createPlaylist() }
                }
                .disabled(newPlaylistName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            } message: {
                Text("Enter a name for your new playlist.")
            }
            .searchable(text: $searchText, prompt: "Search playlists")
            .task {
                await loadPlaylists()
            }
            .navigationDestination(for: Playlist.self) { playlist in
                PlaylistDetailView(playlist: playlist)
            }
            .navigationDestination(for: SavedPlaylist.self) { saved in
                OfflinePlaylistView(playlist: saved)
            }
            .linkedDestinations()
            .onChange(of: router.playlistsPath.count) { old, new in
                // Back at the list: pick up renames and deletions made in the detail.
                guard new < old else { return }
                Task { await loadPlaylists() }
            }
            .alert("Error", isPresented: .constant(errorMessage != nil)) {
                Button("OK") { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "Unknown error")
            }
        }
    }

    private var emptyTitle: String {
        if !searchText.isEmpty { return "No Results" }
        return filter == .downloaded ? OfflineWording.nothingKeptTitle : "No Playlists"
    }

    private var emptyDescription: String {
        if !searchText.isEmpty { return "Try a different search term." }
        if filter == .downloaded { return OfflineWording.nothingKeptHint }
        return listingUnavailable ? "Couldn’t load playlists from the server." : "No playlists were returned by the server."
    }

    private func playlistRow(_ row: PlaylistRow) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Button {
                if let playlist = row.playlist, !row.serverUnavailable {
                    router.playlistsPath.append(playlist)
                } else if let saved = row.saved {
                    router.playlistsPath.append(saved)
                }
            } label: {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(row.name)
                            .font(.gn(.headline))
                            .foregroundStyle(Theme.ink)
                            .multilineTextAlignment(.leading)

                        HStack(spacing: 10) {
                            Label("\(row.trackCount) tracks", systemImage: "music.note")
                                .labelStyle(TightLabelStyle())
                            if let duration = row.playlist.flatMap(playlistDuration(for:)) {
                                Label(duration, systemImage: "clock")
                                    .labelStyle(TightLabelStyle())
                            }
                            if let createdAt = row.playlist?.createdAt {
                                Label(formatDate(createdAt), systemImage: "calendar")
                                    .labelStyle(TightLabelStyle())
                            }
                            if row.saved != nil {
                                Image(systemName: "arrow.down.circle.fill")
                                    .accessibilityLabel(OfflineWording.keptAccessibility)
                            }
                        }
                        .font(.gn(.caption))
                        .foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Menu {
                offlineActions(for: row)
            } label: {
                Image(systemName: "ellipsis")
                    .foregroundStyle(Theme.muted)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("More")
        }
        .padding(.vertical, 4)
        .contextMenu { offlineActions(for: row) }
        .swipeActions(edge: .trailing) {
            offlineActions(for: row).tint(row.saved == nil ? Theme.accent : .red)
        }
    }

    /// Keep or remove the offline copy: the one action, in every place it is offered.
    @ViewBuilder private func offlineActions(for row: PlaylistRow) -> some View {
        if row.saved == nil {
            Button(OfflineWording.keepOffline, systemImage: "arrow.down.circle") {
                Task { await setOffline(true, for: row) }
            }
            .disabled(togglingPlaylistIDs.contains(row.id) || row.playlist == nil || offlinePlaylists.isBusy)
        } else {
            Button(OfflineWording.removeOfflineCopy, systemImage: "trash", role: .destructive) {
                Task { await setOffline(false, for: row) }
            }
            .disabled(togglingPlaylistIDs.contains(row.id))
        }
    }

    private func setOffline(_ enabled: Bool, for row: PlaylistRow) async {
        if !enabled {
            guard let saved = row.saved else { return }
            do {
                try offlinePlaylists.remove(saved)
            } catch {
                errorMessage = error.localizedDescription
            }
            return
        }
        guard row.saved == nil, let playlist = row.playlist, let service,
              let serverURL = appState.normalizedServerURL else { return }
        togglingPlaylistIDs.insert(playlist.id)
        defer { togglingPlaylistIDs.remove(playlist.id) }
        do {
            let tracks = try await service.fetchTracks(for: playlist.id)
            try offlinePlaylists.save(playlist, tracks: tracks, serverURL: serverURL)
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private var service: PlaylistService? {
        guard let url = appState.normalizedServerURL else { return nil }
        return PlaylistService(client: APIClient(serverURL: url))
    }

    private func loadPlaylists() async {
        guard let service else { return }

        isLoadingPlaylists = true
        defer { isLoadingPlaylists = false }

        do {
            playlists = try await service.fetchPlaylists()
            listingUnavailable = false
        } catch is CancellationError {
            return
        } catch {
            listingUnavailable = true
        }
    }

    private func createPlaylist() async {
        let name = newPlaylistName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, let service else { return }

        isCreating = true
        defer { isCreating = false }

        do {
            let created = try await service.createPlaylist(name: name)
            await loadPlaylists()
            router.playlistsPath.append(created)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadTracks(for playlist: Playlist) async {
        router.playlistsPath.append(playlist)
    }

    private func formatDate(_ dateString: String) -> String {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = iso.date(from: dateString) ?? ISO8601DateFormatter().date(from: dateString) {
            let formatter = DateFormatter()
            formatter.dateStyle = .medium
            formatter.timeStyle = .none
            return formatter.string(from: date)
        }
        return dateString
    }

    private func playlistDuration(for playlist: Playlist) -> String? {
        totalDuration(for: playlist.tracks ?? [])
    }

    private func totalDuration(for tracks: [Track]) -> String? {
        var totalSeconds = 0.0
        for track in tracks {
            if let seconds = track.durationSeconds, seconds > 0 {
                totalSeconds += seconds
            } else if let d = track.duration {
                let parts = d.split(separator: ":").compactMap { Int($0) }
                if parts.count == 2 {
                    totalSeconds += Double(parts[0] * 60 + parts[1])
                } else if parts.count == 3 {
                    totalSeconds += Double(parts[0] * 3600 + parts[1] * 60 + parts[2])
                }
            }
        }

        guard totalSeconds > 0 else { return nil }
        let total = Int(totalSeconds)
        let hours = total / 3600
        let minutes = (total % 3600) / 60
        if hours > 0 {
            return "\(hours)h \(minutes)m"
        }
        return "\(minutes)m"
    }

}

/// A label with a small gap between its icon and text, for a metadata row.
private struct TightLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) {
            configuration.icon
            configuration.title
        }
    }
}

enum PlaylistFilter: String, CaseIterable, Identifiable {
    case all, downloaded

    var id: String { rawValue }
    var title: String { self == .all ? "All" : OfflineWording.keptFilter }
}

struct PlaylistRow: Identifiable {
    let playlist: Playlist?
    let saved: SavedPlaylist?
    /// The server list failed to load, so open the saved copy instead of fetching.
    var serverUnavailable = false

    var id: Int { playlist?.id ?? saved?.id ?? 0 }
    var name: String { playlist?.name ?? saved?.name ?? "" }
    var trackCount: Int { playlist?.tracks?.count ?? saved?.tracks.count ?? 0 }
}
