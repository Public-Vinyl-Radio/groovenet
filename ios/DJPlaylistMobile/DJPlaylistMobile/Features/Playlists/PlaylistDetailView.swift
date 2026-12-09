import GroovenetAPI
import SafariServices
import SwiftUI

struct PlaylistDetailView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var audioPlayer: AudioPlayerService

    @EnvironmentObject private var offlinePlaylists: OfflinePlaylistStore

    let playlist: Playlist

    @State private var tracks: [Track] = []
    @State private var isLoadingTracks = false
    @State private var errorMessage: String?
    @State private var showSimilarVibes = false
    @State private var similarVibesTrack: Track?
    @State private var similarTracks: [Track] = []
    @State private var isLoadingSimilar = false
    @State private var similarError: String?
    @State private var removingTrackIDs: Set<String> = []
    @State private var originalTrackOrder: [String] = []
    @State private var isSavingPlaylistOrder = false
    @State private var showDeleteConfirmation = false
    @State private var isDeletingPlaylist = false
    @State private var showWebApp = false
    @State private var showOfflineCopy = false
    @State private var showRecommendations = false
    @State private var recommendedTracks: [Track] = []
    @State private var isLoadingRecommendations = false
    @State private var recommendationsError: String?
    @State private var addedRecommendationIDs: Set<String> = []

    private var hasUnsavedOrderChanges: Bool {
        !originalTrackOrder.isEmpty && trackOrderIDs(for: tracks) != originalTrackOrder
    }

    private var service: PlaylistService? {
        guard let url = appState.normalizedServerURL else { return nil }
        return PlaylistService(client: APIClient(serverURL: url))
    }

    private var savedPlaylist: SavedPlaylist? {
        offlinePlaylists.savedPlaylists(serverURL: appState.normalizedServerURL).first { $0.id == playlist.id }
    }

    private var webAppPlaylistURL: URL? {
        guard let serverURL = appState.normalizedServerURL else { return nil }
        return URL(string: "\(serverURL)/playlists/\(playlist.id)")
    }

    var body: some View {
        Group {
            if isLoadingTracks {
                ProgressView("Loading tracks...")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if tracks.isEmpty {
                ContentUnavailableView(
                    "No Tracks",
                    systemImage: "music.note.list",
                    description: Text("This playlist did not return any tracks.")
                )
            } else {
                List {
                    Section {
                        HStack(spacing: 12) {
                            Label("\(tracks.count) tracks", systemImage: "music.note")
                            if let duration = totalDuration {
                                Label(duration, systemImage: "clock")
                            }
                            if let createdAt = playlist.createdAt {
                                Label(formatDate(createdAt), systemImage: "calendar")
                            }
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }

                    Section {
                        ForEach(tracks) { track in
                            trackRow(for: track)
                        }
                        .onMove(perform: moveTracks)
                    }
                }
            }
        }
        .navigationTitle(playlist.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if hasUnsavedOrderChanges {
                    Button("Save Playlist") {
                        Task { await savePlaylistOrder() }
                    }
                    .disabled(isSavingPlaylistOrder)
                }

                EditButton()

                Menu {
                    Button("Play Playlist", systemImage: "text.line.first.and.arrowtriangle.forward") {
                        playPlaylist()
                    }

                    if savedPlaylist != nil {
                        Button("Open Offline Copy", systemImage: "arrow.down.circle.fill") {
                            showOfflineCopy = true
                        }
                    } else {
                        Button("Keep Offline", systemImage: "arrow.down.circle") {
                            Task { await keepOffline() }
                        }
                        .disabled(tracks.isEmpty || hasUnsavedOrderChanges || offlinePlaylists.downloadProgress != nil)
                    }

                    Button("Get Recommendations", systemImage: "wand.and.sparkles") {
                        addedRecommendationIDs = []
                        showRecommendations = true
                        Task { await loadRecommendations() }
                    }
                    .disabled(tracks.isEmpty)

                    Button("Delete Playlist", systemImage: "trash", role: .destructive) {
                        showDeleteConfirmation = true
                    }
                    .disabled(isDeletingPlaylist)

                    if webAppPlaylistURL != nil {
                        Button("Open in Web App", systemImage: "safari") {
                            showWebApp = true
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
                .accessibilityLabel("Playlist Actions")
            }
        }
        .navigationDestination(isPresented: $showOfflineCopy) {
            if let savedPlaylist {
                OfflinePlaylistView(playlist: savedPlaylist)
            }
        }
        .task {
            await loadTracks()
        }
        .onChange(of: audioPlayer.errorMessage) { _, newValue in
            if let newValue {
                errorMessage = newValue
            }
        }
        .alert("Error", isPresented: .constant(errorMessage != nil)) {
            Button("OK") { errorMessage = nil }
        } message: {
            Text(errorMessage ?? "Unknown error")
        }
        .sheet(isPresented: $showSimilarVibes) {
            similarVibesSheet
        }
        .sheet(isPresented: $showRecommendations) {
            recommendationsSheet
        }
        .sheet(isPresented: $showWebApp) {
            if let url = webAppPlaylistURL {
                SafariView(url: url)
                    .ignoresSafeArea()
            }
        }
        .confirmationDialog(
            "Delete Playlist?",
            isPresented: $showDeleteConfirmation,
            titleVisibility: .visible
        ) {
            Button("Delete Playlist", role: .destructive) {
                Task { await deletePlaylist() }
            }
            .disabled(isDeletingPlaylist)
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("This will permanently delete \"\(playlist.name)\".")
        }
        .miniPlayerSpacer()
    }

    private func loadTracks() async {
        guard let service else { return }

        isLoadingTracks = true
        defer { isLoadingTracks = false }

        do {
            let fetchedTracks = try await service.fetchTracks(for: playlist.id)
            tracks = fetchedTracks
            originalTrackOrder = trackOrderIDs(for: fetchedTracks)
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func keepOffline() async {
        guard let serverURL = appState.normalizedServerURL else { return }
        do {
            try await offlinePlaylists.save(
                playlist, tracks: tracks, using: APIClient(serverURL: serverURL)
            )
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func togglePlayback(for track: Track) {
        guard let serverURL = appState.normalizedServerURL else {
            errorMessage = "Server URL is not configured."
            return
        }

        Task {
            do {
                try await audioPlayer.togglePlayback(for: track, serverURL: serverURL)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func playbackIconName(for track: Track) -> String {
        if audioPlayer.currentTrackID == track.id {
            return audioPlayer.isPlaying ? "pause.circle.fill" : "play.circle.fill"
        }
        return "play.circle"
    }

    private func playPlaylist() {
        guard let serverURL = appState.normalizedServerURL else {
            errorMessage = "Server URL is not configured."
            return
        }
        guard !tracks.isEmpty else {
            errorMessage = "There are no playable tracks in this playlist."
            return
        }

        Task {
            do {
                try await audioPlayer.playQueuedPlaylist(tracks, serverURL: serverURL)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func removeTrackFromPlaylist(_ track: Track) {
        guard let service else { return }
        let updatedTracks = tracks.filter { !isSamePlaylistEntry($0, as: track) }
        guard updatedTracks.count != tracks.count else { return }

        removingTrackIDs.insert(track.id)

        Task {
            do {
                try await service.updatePlaylistTracks(playlistID: playlist.id, tracks: updatedTracks)
                tracks = updatedTracks
                originalTrackOrder = trackOrderIDs(for: updatedTracks)
            } catch {
                errorMessage = error.localizedDescription
            }
            removingTrackIDs.remove(track.id)
        }
    }

    private func moveTracks(from source: IndexSet, to destination: Int) {
        tracks.move(fromOffsets: source, toOffset: destination)
    }

    private func savePlaylistOrder() async {
        guard let service else { return }

        isSavingPlaylistOrder = true
        defer { isSavingPlaylistOrder = false }

        do {
            try await service.updatePlaylistTracks(playlistID: playlist.id, tracks: tracks)
            originalTrackOrder = trackOrderIDs(for: tracks)
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func deletePlaylist() async {
        guard let service else { return }

        isDeletingPlaylist = true
        defer { isDeletingPlaylist = false }

        do {
            try await service.deletePlaylist(id: playlist.id)
            dismiss()
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func trackOrderIDs(for tracks: [Track]) -> [String] {
        tracks.map { track in
            if let friendID = track.friendID {
                return "\(track.trackID):\(friendID)"
            }
            return track.trackID
        }
    }

    private func isSamePlaylistEntry(_ lhs: Track, as rhs: Track) -> Bool {
        if let lhsFriendID = lhs.friendID, let rhsFriendID = rhs.friendID {
            return lhs.trackID == rhs.trackID && lhsFriendID == rhsFriendID
        }
        return lhs.trackID == rhs.trackID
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

    private var totalDuration: String? {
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

    private var similarVibesSheet: some View {
        NavigationStack {
            List(similarTracks) { similarTrack in
                NavigationLink {
                    TrackDetailView(track: similarTrack)
                        .environmentObject(appState)
                        .environmentObject(audioPlayer)
                } label: {
                    HStack(alignment: .top, spacing: 12) {
                        AsyncImage(url: similarTrack.albumArtURL(relativeTo: appState.normalizedServerURL)) { image in
                            image
                                .resizable()
                                .scaledToFill()
                        } placeholder: {
                            ZStack {
                                RoundedRectangle(cornerRadius: 10)
                                    .fill(.quaternary)
                                Image(systemName: "music.note")
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .frame(width: 48, height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 10))

                        VStack(alignment: .leading, spacing: 4) {
                            Text(similarTrack.displayTitle)
                                .font(.headline)
                                .lineLimit(2)

                            Text(similarTrack.displayArtist)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)

                            if let bpm = similarTrack.bpm {
                                Text("\(String(format: "%.0f", bpm)) BPM")
                                    .font(.caption)
                                    .foregroundStyle(.tertiary)
                            }
                        }
                    }
                }
            }
            .overlay {
                if isLoadingSimilar {
                    ProgressView("Finding similar vibes...")
                } else if let similarError {
                    ContentUnavailableView(
                        "Error",
                        systemImage: "exclamationmark.triangle",
                        description: Text(similarError)
                    )
                } else if similarTracks.isEmpty {
                    ContentUnavailableView(
                        "No Similar Tracks",
                        systemImage: "waveform.path",
                        description: Text("No tracks with similar vibes were found.")
                    )
                }
            }
            .navigationTitle("Similar Vibes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") {
                        showSimilarVibes = false
                    }
                }
            }
            .task {
                await loadSimilarTracks()
            }
        }
    }

    private func loadSimilarTracks() async {
        guard let service,
              let track = similarVibesTrack,
              let friendID = track.friendID else { return }

        isLoadingSimilar = true
        similarError = nil
        similarTracks = []
        defer { isLoadingSimilar = false }

        do {
            similarTracks = try await service.fetchSimilarTracks(trackID: track.trackID, friendID: friendID)
        } catch is CancellationError {
            return
        } catch {
            similarError = error.localizedDescription
        }
    }

    private var recommendationsSheet: some View {
        NavigationStack {
            List(recommendedTracks) { track in
                NavigationLink {
                    TrackDetailView(track: track)
                        .environmentObject(appState)
                        .environmentObject(audioPlayer)
                } label: {
                    HStack(alignment: .top, spacing: 12) {
                        AsyncImage(url: track.albumArtURL(relativeTo: appState.normalizedServerURL)) { image in
                            image.resizable().scaledToFill()
                        } placeholder: {
                            ZStack {
                                RoundedRectangle(cornerRadius: 8).fill(.quaternary)
                                Image(systemName: "music.note").foregroundStyle(.secondary)
                            }
                        }
                        .frame(width: 48, height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 8))

                        VStack(alignment: .leading, spacing: 4) {
                            Text(track.displayTitle)
                                .font(.headline)
                                .lineLimit(1)
                            Text(track.displayArtist)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            HStack(spacing: 8) {
                                if let bpm = track.bpm {
                                    Text("\(String(format: "%.0f", bpm)) BPM")
                                }
                                if let identifier = track.displayPhysicalIdentifier {
                                    Text(identifier)
                                        .fontWeight(.bold)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(.blue)
                                        .foregroundStyle(.white)
                                        .clipShape(Capsule())
                                }
                                if addedRecommendationIDs.contains(track.id) {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundStyle(.green)
                                }
                            }
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                        }
                    }
                }
                .contextMenu {
                    let alreadyAdded = addedRecommendationIDs.contains(track.id)
                    Button(alreadyAdded ? "Added" : "Add to Playlist", systemImage: alreadyAdded ? "checkmark.circle.fill" : "text.badge.plus") {
                        Task { await addRecommendedTrack(track) }
                    }
                    .disabled(alreadyAdded)
                }
            }
            .overlay {
                if isLoadingRecommendations {
                    ProgressView("Finding recommendations...")
                } else if let recommendationsError {
                    ContentUnavailableView("Error", systemImage: "exclamationmark.triangle", description: Text(recommendationsError))
                } else if recommendedTracks.isEmpty {
                    ContentUnavailableView("No Recommendations", systemImage: "wand.and.sparkles", description: Text("No recommendations found for this playlist."))
                }
            }
            .navigationTitle("Recommendations")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { showRecommendations = false }
                }
            }
        }
    }

    private func loadRecommendations() async {
        guard let service else { return }
        isLoadingRecommendations = true
        recommendationsError = nil
        recommendedTracks = []
        defer { isLoadingRecommendations = false }
        do {
            recommendedTracks = try await service.fetchPlaylistRecommendations(tracks: tracks)
        } catch is CancellationError {
            return
        } catch {
            recommendationsError = error.localizedDescription
        }
    }

    private func addRecommendedTrack(_ track: Track) async {
        guard let service, let friendID = track.friendID else { return }
        do {
            try await service.addTrackToPlaylist(playlistID: playlist.id, trackID: track.trackID, friendID: friendID)
            addedRecommendationIDs.insert(track.id)
            await loadTracks()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private struct SafariView: UIViewControllerRepresentable {
        let url: URL

        func makeUIViewController(context: Context) -> SFSafariViewController {
            SFSafariViewController(url: url)
        }

        func updateUIViewController(_ uiViewController: SFSafariViewController, context: Context) {}
    }

    private func trackRow(for track: Track) -> some View {
        HStack(alignment: .top, spacing: 12) {
            NavigationLink {
                TrackDetailView(track: track)
            } label: {
                HStack(alignment: .top, spacing: 12) {
                    AsyncImage(url: track.albumArtURL(relativeTo: appState.normalizedServerURL)) { image in
                        image
                            .resizable()
                            .scaledToFill()
                    } placeholder: {
                        ZStack {
                            RoundedRectangle(cornerRadius: 8)
                                .fill(.quaternary)
                            Image(systemName: "music.note")
                                .foregroundStyle(.secondary)
                        }
                    }
                    .frame(width: 56, height: 56)
                    .clipShape(RoundedRectangle(cornerRadius: 8))

                    VStack(alignment: .leading, spacing: 4) {
                        Text(track.displayTitle)
                            .font(.headline)
                            .foregroundStyle(.primary)
                            .lineLimit(1)

                        Text(track.displayArtist)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)

                        HStack(spacing: 8) {
                            if let position = track.displayPosition {
                                Label(position, systemImage: "square.grid.2x2")
                            }
                            if let duration = track.displayDuration {
                                Label(duration, systemImage: "clock")
                            }
                            if let identifier = track.displayPhysicalIdentifier {
                                Text(identifier)
                                    .fontWeight(.bold)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(.blue)
                                    .foregroundStyle(.white)
                                    .clipShape(Capsule())
                                    .textSelection(.enabled)
                            }
                        }
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

        }
        .padding(.vertical, 2)
        .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
        .contextMenu {
            Button("Play", systemImage: "play.fill") {
                togglePlayback(for: track)
            }
            .disabled(!track.isPlayable)
            Button("Similar Vibes", systemImage: "waveform.path") {
                similarVibesTrack = track
                showSimilarVibes = true
            }
            Button("Remove from Playlist", systemImage: "minus.circle", role: .destructive) {
                removeTrackFromPlaylist(track)
            }
            .disabled(removingTrackIDs.contains(track.id))
        }
    }
}
