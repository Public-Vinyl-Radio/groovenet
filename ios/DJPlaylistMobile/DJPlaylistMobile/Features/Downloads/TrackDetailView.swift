import GroovenetAPI
import SafariServices
import SwiftUI

struct TrackDetailView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @Environment(PlaybackTargetModel.self) private var playbackTarget
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @StateObject private var downloadService = DownloadService()

    let track: Track

    /// `playsWell` lets a preview or a test start with the suggestions already loaded.
    init(track: Track, playsWell: PlaysWellWithModel? = nil) {
        self.track = track
        _playsWell = State(initialValue: playsWell)
    }

    @State private var detailTrack: Track?
    @State private var selectedAlbum: Album?
    @State private var relatedPlaylists: [Playlist] = []
    @State private var isLoading = false
    @State private var isLoadingRelatedPlaylists = false
    @State private var isDownloading = false
    @State private var errorMessage: String?
    @State private var showSimilarVibes = false
    @State private var similarTracks: [Track] = []
    @State private var isLoadingSimilar = false
    @State private var similarError: String?
    @State private var showAddToPlaylist = false
    /// The track the add-to-playlist sheet is for; the open track when nil.
    @State private var addTarget: Track?
    @State private var allPlaylists: [Playlist] = []
    @State private var isLoadingAllPlaylists = false
    @State private var addToPlaylistError: String?
    @State private var addedToPlaylistName: String?
    @State private var webPage: WebPage?
    @State private var playsWell: PlaysWellWithModel?
    @State private var audioFile: AudioFileState = .loading
    @State private var copiedTrackID = false

    /// The File section's request: loading, then the rows or a note that the probe failed.
    private enum AudioFileState {
        case loading
        case loaded(AudioMetadataResponse)
        case unavailable
    }

    private var displayTrack: Track { detailTrack ?? track }

    private var service: PlaylistService? {
        guard let url = appState.normalizedServerURL else { return nil }
        return PlaylistService(client: APIClient(serverURL: url))
    }

    private var client: APIClient? {
        guard let url = appState.normalizedServerURL else { return nil }
        return APIClient(serverURL: url)
    }

    private var downloadedFiles: Set<String> {
        Set(downloadService.downloadedFiles)
    }

    private var relatedAlbum: Album? {
        guard let releaseID = displayTrack.releaseID,
              let friendID = displayTrack.friendID else {
            return nil
        }

        return Album(
            rawID: nil,
            releaseID: releaseID,
            friendID: friendID,
            artist: displayTrack.artist,
            name: displayTrack.albumName,
            physicalIdentifier: displayTrack.physicalIdentifier,
            coverURLString: displayTrack.albumThumbnailURL,
            year: nil,
            label: nil,
            format: nil,
            genres: nil,
            styles: nil,
            trackCount: nil
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                ForEach(TrackPage.sections(for: displayTrack, inPlaylists: isLoadingRelatedPlaylists || !relatedPlaylists.isEmpty), id: \.self) { section in
                    sectionView(section)
                }
            }
            .padding()
        }
        .background(Theme.ground)
        .foregroundStyle(Theme.ink)
        .font(.gn(.body))
        .tint(Theme.accent)
        .navigationTitle(displayTrack.displayTitle)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $selectedAlbum) { album in
            AlbumDetailView(album: album)
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button(isTrackDownloaded ? OfflineWording.keptOffline : OfflineWording.keepOffline, systemImage: isTrackDownloaded ? "checkmark.circle.fill" : "arrow.down.circle") {
                        Task { await downloadTrack() }
                    }
                    .disabled(isTrackDownloaded || isDownloading || !isTrackDownloadable)

                    if let album = relatedAlbum {
                        Button("Go to Album", systemImage: "opticaldisc") {
                            selectedAlbum = album
                        }
                    }

                    Button("Play Next", systemImage: "text.insert") {
                        playNext(displayTrack)
                    }
                    .disabled(!displayTrack.isPlayable)

                    Button("Add to Playlist", systemImage: "text.badge.plus") {
                        addTarget = nil
                        showAddToPlaylist = true
                    }

                    Button("Similar Vibes", systemImage: "waveform.path") {
                        showSimilarVibes = true
                    }

                    if webAppTrackURL != nil {
                        Button("Open in Web App", systemImage: "safari") {
                            if let url = webAppTrackURL { webPage = WebPage(url: url) }
                        }
                    }

                    Button("Copy Track ID", systemImage: "doc.on.doc") {
                        UIPasteboard.general.string = displayTrack.trackID
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .task {
            downloadService.refreshDownloadedFiles()
            await loadTrackDetail()
            async let related: Void = loadRelatedPlaylists()
            async let suggestions: Void = loadPlaysWellWith()
            async let file: Void = loadAudioFile()
            _ = await (related, suggestions, file)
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
        .sheet(isPresented: $showAddToPlaylist) {
            addToPlaylistSheet
        }
        .sheet(item: $webPage) { page in
            SafariView(url: page.url)
                .ignoresSafeArea()
        }
    }

    // MARK: Sections

    @ViewBuilder
    private func sectionView(_ section: TrackPageSection) -> some View {
        switch section {
        case .cover: cover
        case .titleBlock: titleBlock
        case .actions: actions
        case .strip: strip
        case .genres: genres
        case .playsWellWith: playsWellWithSection
        case .playlists: playlistsSection
        case .links: linksSection
        case .file: fileSection
        }
    }

    private var cover: some View {
        GNCover(url: displayTrack.albumArtURL(relativeTo: appState.normalizedServerURL), size: .large)
            .aspectRatio(1, contentMode: .fit)
            .frame(maxWidth: 320)
            .frame(maxWidth: .infinity)
    }

    /// Apple Music's song header: title, then the artist in the accent tint, then "Album · Year".
    /// Both are buttons, shown as such by tint and the press highlight, not by underlines.
    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(displayTrack.displayTitle)
                .font(.gn(.title, weight: .bold))
                .fixedSize(horizontal: false, vertical: true)

            if displayTrack.artist?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false {
                Button {
                    if let url = artistURL { webPage = WebPage(url: url) }
                } label: {
                    Text(displayTrack.displayArtist)
                        .font(.gn(.title3, weight: .medium))
                        .foregroundStyle(Theme.accentForeground)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.gnPress)
                .disabled(artistURL == nil)
                .accessibilityHint("Opens this artist's albums")
            }

            if let albumLine = TrackPage.albumYearLine(for: displayTrack) {
                Button {
                    selectedAlbum = relatedAlbum
                } label: {
                    Text(albumLine)
                        .font(.gn(.subheadline))
                        .foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.gnPress)
                .disabled(relatedAlbum == nil)
                .accessibilityHint("Opens the album")
            }

            if isTrackDownloaded {
                GNTag(text: "Offline", status: .success, systemImage: "arrow.down.circle.fill")
                    .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var strip: some View {
        let cells = TrackPage.strip(for: displayTrack)
        return Group {
            if dynamicTypeSize.isAccessibilitySize {
                // Five columns cannot hold accessibility-size text: one labelled row per cell.
                VStack(spacing: 0) {
                    ForEach(Array(cells.enumerated()), id: \.offset) { index, cell in
                        if index > 0 { Divider() }
                        HStack(alignment: .firstTextBaseline) {
                            Text(cell.label)
                                .font(.gn(.caption, weight: .medium))
                                .textCase(.uppercase)
                                .foregroundStyle(Theme.muted)
                            Spacer(minLength: 12)
                            stripValue(cell, inline: true)
                        }
                        .padding(.vertical, 10)
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel(cell.accessibilityText)
                    }
                }
                .padding(.horizontal)
            } else {
                HStack(spacing: 0) {
                    ForEach(Array(cells.enumerated()), id: \.offset) { index, cell in
                        if index > 0 {
                            Rectangle().fill(Theme.separator).frame(width: 1)
                        }
                        VStack(spacing: 4) {
                            Text(cell.label)
                                .font(.gn(.caption2, weight: .medium))
                                .textCase(.uppercase)
                                .foregroundStyle(Theme.muted)
                            stripValue(cell, inline: false)
                        }
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity)
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel(cell.accessibilityText)
                    }
                }
                .padding(.vertical, 12)
            }
        }
        .gnCard()
    }

    @ViewBuilder private func stripValue(_ cell: TrackStripCell, inline: Bool) -> some View {
        if cell.kind == .libraryID, cell.value != nil {
            GNLibraryID(text: cell.text)
        } else if cell.kind == .libraryID, let ownership = cell.ownership, let tag = ownership.tagLabel {
            GNTag(text: tag, systemImage: ownership.tagSymbol)
        } else if cell.kind == .key, let camelot = cell.camelot {
            let dotAndCode = HStack(spacing: 4) {
                Circle().fill(TrackRow.dotColor(camelot)).frame(width: 8, height: 8)
                Text(camelot).font(.gn(.caption, weight: .semibold)).monospacedDigit()
            }
            let name = cell.keyName.map { Text($0).font(.gn(.caption2)).foregroundStyle(Theme.muted) }
            if inline {
                HStack(spacing: 6) { dotAndCode; name }
            } else {
                VStack(spacing: 1) { dotAndCode; name }
            }
        } else {
            Text(cell.text)
                .font(.gn(.caption, weight: .semibold)).monospacedDigit()
                .foregroundStyle(cell.value == nil ? Theme.muted : Theme.ink)
        }
    }

    /// Apple Music's Play / Shuffle pair: two capsules side by side. Add to Playlist is in the ⋯ menu.
    private var actions: some View {
        // Side by side like Apple Music's Play / Shuffle; stacked at accessibility sizes, where
        // two capsules no longer fit a row.
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 12))
            : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            Button {
                togglePlayback()
            } label: {
                Label(audioPlayer.currentTrackID == displayTrack.id && audioPlayer.isPlaying ? "Pause" : "Play", systemImage: playbackIconName)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .foregroundStyle(Theme.accentContrast)
            .disabled(!displayTrack.isPlayable)

            Button {
                playNext(displayTrack)
            } label: {
                Label("Play Next", systemImage: "text.insert")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(!displayTrack.isPlayable)
        }
        .font(.gn(.headline))
        .buttonBorderShape(.roundedRectangle(radius: 28))
        .controlSize(.large)
    }

    private var genres: some View {
        TagFlow(spacing: 8) {
            ForEach(displayTrack.genreTags, id: \.self) { GNTag(text: $0) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var playsWellWithSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            GNSectionLabel(title: "Plays well with")
            if let playsWell {
                PlaysWellWithList(
                    model: playsWell,
                    serverURL: appState.normalizedServerURL,
                    playNext: playNext,
                    play: playSuggestion,
                    addToPlaylist: { addTarget = $0; showAddToPlaylist = true }
                )
            } else if displayTrack.friendID == nil {
                SectionNote(text: "No suggestions yet.")
            } else {
                SectionPlaceholder(height: 120)
            }
        }
    }

    private var playlistsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            GNSectionLabel(title: "In Playlists")
            VStack(spacing: 0) {
                if isLoadingRelatedPlaylists {
                    ProgressView().frame(maxWidth: .infinity).padding()
                } else {
                    ForEach(Array(relatedPlaylists.enumerated()), id: \.element.id) { index, playlist in
                        if index > 0 { Divider() }
                        relatedPlaylistRow(for: playlist)
                    }
                }
            }
            .gnCard()
        }
    }

    private var linksSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            GNSectionLabel(title: "Links")
            VStack(spacing: 0) {
                let links = trackLinks
                ForEach(Array(links.enumerated()), id: \.offset) { index, link in
                    if index > 0 { Divider() }
                    linkRow(link.title, url: link.url, systemImage: link.systemImage)
                }
            }
            .gnCard()
        }
    }

    /// The audio file as ffprobe reads it, from `GET /api/tracks/{id}/audio-metadata`; shown only
    /// for a track with a local file. No internal ids: Copy Track ID is in the ⋯ menu.
    private var fileSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            GNSectionLabel(title: "File")
            VStack(spacing: 0) {
                switch audioFile {
                case .loading:
                    ProgressView().frame(maxWidth: .infinity).padding()
                case .unavailable:
                    fileRows(AudioFileInfo.rows(from: nil, fallbackFileName: displayTrack.localAudioURL))
                    SectionNote(text: "Details are not available for this file.").padding()
                case .loaded(let response):
                    fileRows(AudioFileInfo.rows(from: response, fallbackFileName: displayTrack.localAudioURL))
                }
            }
            .gnCard()
        }
    }

    private func fileRows(_ rows: [AudioFileRow]) -> some View {
        ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
            if index > 0 { Divider().padding(.leading) }
            LabeledContent {
                Text(row.value)
                    .font(.gn(.body)).monospacedDigit()
                    .lineLimit(row.kind == .fileName ? 1 : nil)
                    .truncationMode(.middle)
                    .textSelection(.enabled)
            } label: {
                Text(row.label).font(.gn(.body)).foregroundStyle(Theme.muted)
            }
            .padding(.horizontal)
            .padding(.vertical, 11)
        }
    }

    private var artistURL: URL? {
        guard let serverURL = appState.normalizedServerURL,
              let artist = displayTrack.artist?.trimmingCharacters(in: .whitespacesAndNewlines),
              !artist.isEmpty else { return nil }
        var components = URLComponents(url: serverURL, resolvingAgainstBaseURL: false)
        components?.path = "/albums"
        components?.queryItems = [URLQueryItem(name: "q", value: artist)]
            + (displayTrack.friendID.map { [URLQueryItem(name: "friend_id", value: String($0))] } ?? [])
        return components?.url
    }

    /// Reuses the app's one queue action: the track joins the queue, and starts it when nothing is playing.
    private func playSuggestion(_ track: Track) {
        guard let serverURL = appState.normalizedServerURL else {
            errorMessage = "Server URL is not configured."
            return
        }
        Task {
            do {
                try await playbackTarget.togglePlayback(for: track, serverURL: serverURL)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func playNext(_ track: Track) {
        guard let serverURL = appState.normalizedServerURL else {
            errorMessage = "Server URL is not configured."
            return
        }
        playbackTarget.playNext([track], serverURL: serverURL)
    }

    private func loadPlaysWellWith() async {
        guard playsWell == nil, let client, let friendID = track.friendID else { return }
        let model = PlaysWellWithModel(client: client, trackID: track.trackID, friendID: friendID)
        playsWell = model
        await model.load()
    }

    private var playbackIconName: String {
        if audioPlayer.currentTrackID == displayTrack.id {
            return audioPlayer.isPlaying ? "pause.fill" : "play.fill"
        }
        return "play.fill"
    }

    private var isTrackDownloaded: Bool {
        guard let filename = downloadFilename(for: displayTrack) else { return false }
        return downloadedFiles.contains(filename)
    }

    private var isTrackDownloadable: Bool {
        downloadFilename(for: displayTrack) != nil
    }

    private var webAppTrackURL: URL? {
        guard let serverURL = appState.normalizedServerURL,
              let friendID = displayTrack.friendID else { return nil }
        let encodedID = displayTrack.trackID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? displayTrack.trackID
        return URL(string: "\(serverURL)/tracks/\(encodedID)?friend_id=\(friendID)")
    }

    private func loadTrackDetail() async {
        guard let service, let friendID = track.friendID else { return }

        isLoading = true
        defer { isLoading = false }

        do {
            detailTrack = try await service.fetchTrackDetail(trackID: track.trackID, friendID: friendID)
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func loadAudioFile() async {
        guard TrackPage.hasLocalFile(track), let service, let friendID = track.friendID else { return }
        do {
            audioFile = .loaded(try await service.fetchAudioMetadata(trackID: track.trackID, friendID: friendID))
        } catch is CancellationError {
            return
        } catch {
            audioFile = .unavailable
        }
    }

    private func loadRelatedPlaylists() async {
        guard let service, let friendID = track.friendID else { return }

        isLoadingRelatedPlaylists = true
        defer { isLoadingRelatedPlaylists = false }

        do {
            relatedPlaylists = try await service.fetchPlaylists(forTrackID: track.trackID, friendID: friendID)
        } catch is CancellationError {
            return
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func downloadTrack() async {
        guard let client else { return }

        isDownloading = true
        defer { isDownloading = false }

        do {
            try await downloadService.downloadTrack(displayTrack, using: client)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func togglePlayback() {
        guard let serverURL = appState.normalizedServerURL else {
            errorMessage = "Server URL is not configured."
            return
        }

        Task {
            do {
                try await playbackTarget.togglePlayback(for: displayTrack, serverURL: serverURL)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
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
                        GNCover(url: similarTrack.albumArtURL(relativeTo: appState.normalizedServerURL), size: .small)
.frame(width: 48, height: 48)

                        VStack(alignment: .leading, spacing: 4) {
                            Text(similarTrack.displayTitle)
                                .font(.gn(.headline))
                                .lineLimit(2)

                            Text(similarTrack.displayArtist)
                                .font(.gn(.subheadline))
                                .foregroundStyle(Theme.muted)
                                .lineLimit(1)

                            if let bpm = similarTrack.bpm {
                                Text("\(String(format: "%.0f", bpm)) BPM")
                                    .font(.gn(.caption))
                                    .foregroundStyle(Theme.muted)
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
        guard let service, let friendID = displayTrack.friendID else { return }

        isLoadingSimilar = true
        similarError = nil
        defer { isLoadingSimilar = false }

        do {
            similarTracks = try await service.fetchSimilarTracks(trackID: displayTrack.trackID, friendID: friendID)
        } catch is CancellationError {
            return
        } catch {
            similarError = error.localizedDescription
        }
    }

    private var addToPlaylistSheet: some View {
        NavigationStack {
            List(allPlaylists) { playlist in
                Button {
                    Task {
                        await addTrack(to: playlist)
                    }
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(playlist.name)
                                .foregroundStyle(Theme.ink)

                            if let count = playlist.tracks?.count {
                                Text("\(count) tracks")
                                    .font(.gn(.caption))
                                    .foregroundStyle(Theme.muted)
                            }
                        }

                        Spacer()

                        if addTarget == nil, relatedPlaylists.contains(where: { $0.id == playlist.id }) {
                            Image(systemName: "checkmark")
                                .foregroundStyle(Theme.Status.success.foreground)
                        }
                    }
                }
            }
            .overlay {
                if isLoadingAllPlaylists {
                    ProgressView("Loading playlists...")
                } else if let addToPlaylistError {
                    ContentUnavailableView(
                        "Error",
                        systemImage: "exclamationmark.triangle",
                        description: Text(addToPlaylistError)
                    )
                } else if allPlaylists.isEmpty {
                    ContentUnavailableView(
                        "No Playlists",
                        systemImage: "music.note.list",
                        description: Text("Create a playlist first.")
                    )
                }
            }
            .navigationTitle("Add to Playlist")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") {
                        showAddToPlaylist = false
                    }
                }
            }
            .task {
                await loadAllPlaylists()
            }
        }
    }

    private func loadAllPlaylists() async {
        guard let service else { return }

        isLoadingAllPlaylists = true
        addToPlaylistError = nil
        defer { isLoadingAllPlaylists = false }

        do {
            allPlaylists = try await service.fetchPlaylists()
        } catch is CancellationError {
            return
        } catch {
            addToPlaylistError = error.localizedDescription
        }
    }

    private func addTrack(to playlist: Playlist) async {
        let target = addTarget ?? displayTrack
        guard let service, let friendID = target.friendID else { return }

        do {
            try await service.addTrackToPlaylist(
                playlistID: playlist.id,
                trackID: target.trackID,
                friendID: friendID
            )
            addedToPlaylistName = playlist.name
            showAddToPlaylist = false
            if addTarget == nil { await loadRelatedPlaylists() }
        } catch {
            addToPlaylistError = error.localizedDescription
        }
    }

    private var trackLinks: [(title: String, url: URL, systemImage: String)] {
        [
            ("Apple Music", displayTrack.appleMusicURL, "music.note"),
            ("Discogs", displayTrack.discogsURL, "record.circle"),
            ("YouTube", displayTrack.youtubeURL, "play.rectangle"),
        ].compactMap { title, value, image in
            externalURL(from: value).map { (title, $0, image) }
        }
    }

    private func linkRow(_ title: String, url: URL, systemImage: String) -> some View {
        Link(destination: url) {
            HStack {
                Label(title, systemImage: systemImage)
                Spacer()
                Image(systemName: "arrow.up.right")
                    .foregroundStyle(Theme.muted)
            }
            .padding()
        }
    }

    private func externalURL(from value: String?) -> URL? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty,
              let url = URL(string: trimmed),
              url.scheme != nil else {
            return nil
        }
        return url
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

    private func relatedPlaylistRow(for playlist: Playlist) -> some View {
        NavigationLink {
            PlaylistDetailView(playlist: playlist)
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(playlist.name)
                        .foregroundStyle(Theme.ink)

                    HStack(spacing: 10) {
                        if let createdAt = playlist.createdAt {
                            Label(formatDate(createdAt), systemImage: "calendar")
                        }
                    }
                    .font(.gn(.caption))
                    .foregroundStyle(Theme.muted)
                }

                Spacer()
            }
            .padding()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private struct WebPage: Identifiable {
        let url: URL
        var id: URL { url }
    }

    private struct SafariView: UIViewControllerRepresentable {
        let url: URL

        func makeUIViewController(context: Context) -> SFSafariViewController {
            SFSafariViewController(url: url)
        }

        func updateUIViewController(_ uiViewController: SFSafariViewController, context: Context) {}
    }

    private func downloadFilename(for track: Track) -> String? {
        guard let localAudioURL = track.localAudioURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !localAudioURL.isEmpty else {
            return nil
        }

        if let parsed = URL(string: localAudioURL) {
            if let nestedFilename = URLComponents(url: parsed, resolvingAgainstBaseURL: false)?
                .queryItems?
                .first(where: { $0.name == "filename" })?
                .value?
                .trimmingCharacters(in: .whitespacesAndNewlines),
               !nestedFilename.isEmpty {
                return nestedFilename
            }

            let lastPathComponent = parsed.lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
            if !lastPathComponent.isEmpty {
                return lastPathComponent
            }
        }

        let fallback = localAudioURL
            .replacingOccurrences(of: "app/audio/", with: "")
            .replacingOccurrences(of: "audio/", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return fallback.isEmpty ? nil : fallback
    }
}
