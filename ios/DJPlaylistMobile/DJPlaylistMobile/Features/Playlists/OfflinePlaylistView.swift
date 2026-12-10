import GroovenetAPI
import SwiftUI

struct OfflinePlaylistsView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var offlinePlaylists: OfflinePlaylistStore

    var body: some View {
        let playlists = offlinePlaylists.savedPlaylists(serverURL: appState.normalizedServerURL)

        NavigationStack {
            Group {
                if let error = offlinePlaylists.loadError {
                    ContentUnavailableView(
                        "Couldn’t Open Saved Playlists",
                        systemImage: "exclamationmark.circle",
                        description: Text(error.localizedDescription)
                    )
                } else if playlists.isEmpty {
                    ContentUnavailableView(
                        "No Saved Playlists",
                        systemImage: "arrow.down.circle",
                        description: Text("Choose Keep Offline from a playlist’s menu to save it for this device.")
                    )
                } else {
                    List(playlists) { playlist in
                        NavigationLink(playlist.name) {
                            OfflinePlaylistView(playlist: playlist)
                        }
                    }
                }
            }
            .navigationTitle("Offline")
            .miniPlayerSpacer()
        }
        .task {
            offlinePlaylists.loadPlaylists()
        }
    }
}

struct OfflinePlaylistView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var offlinePlaylists: OfflinePlaylistStore
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @State private var errorMessage: String?

    private let initialPlaylist: SavedPlaylist

    init(playlist: SavedPlaylist) {
        initialPlaylist = playlist
    }

    var body: some View {
        Group {
            if let playlist = offlinePlaylists.latestCopy(of: initialPlaylist) {
                contents(of: playlist)
            } else {
                ContentUnavailableView("Offline Copy Removed", systemImage: "arrow.down.circle")
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .alert("Offline Playlist", isPresented: Binding(
            get: { errorMessage != nil },
            set: { if !$0 { errorMessage = nil } }
        )) {
            Button("OK") { errorMessage = nil }
        } message: {
            Text(errorMessage ?? "")
        }
        .onChange(of: audioPlayer.errorMessage) { _, message in
            if let message { errorMessage = message }
        }
        .miniPlayerSpacer()
    }

    private func contents(of playlist: SavedPlaylist) -> some View {
        let files = playlist.tracks.map { offlinePlaylists.localAudioURL(for: $0, in: playlist) }
        let available = files.compactMap { $0 }.count

        return List {
            Section {
                Label("\(available) of \(playlist.tracks.count) tracks available offline", systemImage: "arrow.down.circle")
                if let progress = offlinePlaylists.progress(for: playlist) {
                    ProgressView(value: progress) {
                        Text("Preparing offline audio")
                    }
                } else if zip(playlist.tracks, files).contains(where: { $0.isPlayable && $1 == nil }) {
                    Button("Download Missing Audio", systemImage: "arrow.down.circle") {
                        downloadMissingAudio(for: playlist)
                    }
                    .disabled(offlinePlaylists.isBusy)
                }
                if let error = offlinePlaylists.error(for: playlist) {
                    Text(error.localizedDescription)
                        .foregroundStyle(.secondary)
                }
                Button("Play Downloaded Tracks", systemImage: "play.fill") {
                    play(playlist)
                }
                .disabled(available == 0)
            }

            Section {
                Button("Remove Offline Copy", systemImage: "trash", role: .destructive) {
                    do {
                        try offlinePlaylists.remove(playlist)
                        dismiss()
                    } catch {
                        errorMessage = error.localizedDescription
                    }
                }
            }

            Section("Tracks") {
                ForEach(playlist.tracks.indices, id: \.self) { index in
                    let track = playlist.tracks[index]
                    Button {
                        play(playlist, startingAt: index)
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(track.displayTitle)
                                .foregroundStyle(.primary)
                            Text(track.displayArtist)
                                .foregroundStyle(.secondary)
                            if files[index] == nil {
                                Text(track.isPlayable ? "Download needed" : "No audio on server")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .disabled(files[index] == nil)
                }
            }

        }
        .navigationTitle(playlist.name)
        .toolbar {
            Button("Refresh Offline Copy", systemImage: "arrow.clockwise") {
                Task { await refreshOfflineCopy(playlist) }
            }
            .disabled(offlinePlaylists.isBusy)
        }
    }

    private func play(_ playlist: SavedPlaylist, startingAt index: Int = 0) {
        guard offlinePlaylists.latestCopy(of: playlist) == playlist else { return }
        let entries = playlist.tracks.dropFirst(index).compactMap { track in
            offlinePlaylists.localAudioURL(for: track, in: playlist).map { (track, $0) }
        }
        do {
            try audioPlayer.playDownloadedTracks(entries)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func refreshOfflineCopy(_ playlist: SavedPlaylist) async {
        do {
            try await offlinePlaylists.refresh(playlist)
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func downloadMissingAudio(for playlist: SavedPlaylist) {
        do {
            try offlinePlaylists.downloadMissingAudio(for: playlist)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
