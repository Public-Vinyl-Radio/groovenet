import GroovenetAPI
import SwiftUI

/// Hosts the mini player in the tab bar's bottom accessory. `isEnabled:` needs
/// iOS 26.1; on 26.0 the accessory is simply left empty when nothing plays.
private struct MiniPlayerAccessory: ViewModifier {
    let isEnabled: Bool
    let namespace: Namespace.ID
    let onOpen: () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 26.1, *) {
            content.tabViewBottomAccessory(isEnabled: isEnabled) {
                MiniPlayerView(namespace: namespace, onOpen: onOpen)
            }
        } else {
            content.tabViewBottomAccessory {
                if isEnabled { MiniPlayerView(namespace: namespace, onOpen: onOpen) }
            }
        }
    }
}

struct MainTabView: View {
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @EnvironmentObject private var appState: AppState
    @State private var showNowPlaying = false
    @Namespace private var nowPlayingNamespace
    @State private var showSettings = false
    @State private var selectedTab = Tab.home
    /// Fonts are read where they are built, so a change rebuilds the tab content.
    @AppStorage(Theme.FontChoice.storageKey) private var fontChoice = Theme.FontChoice.system.rawValue

    private enum Tab { case home, playlists, albums, tracks, search }

    var body: some View {
        TabView(selection: $selectedTab) {
            HomeView()
                .id(fontChoice)
                .tabItem { tabIcon("Home", systemImage: "house") }
                .tag(Tab.home)

            PlaylistsView()
                .id(fontChoice)
                .tabItem { tabIcon("Playlists", systemImage: "music.note.list") }
                .tag(Tab.playlists)

            AlbumsView()
                .id(fontChoice)
                .tabItem { tabIcon("Albums", systemImage: "opticaldisc") }
                .tag(Tab.albums)

            TracksView()
                .id(fontChoice)
                .tabItem { tabIcon("Tracks", systemImage: "music.note") }
                .tag(Tab.tracks)

            SearchView()
                .id(fontChoice)
                .tabItem { tabIcon("Search", systemImage: "magnifyingglass") }
                .tag(Tab.search)
        }
        .tint(Theme.accent)
        .environment(\.openSettings) { showSettings = true }
        .environment(\.openPlaylists) { selectedTab = .playlists }
        .environment(\.openAlbums) { selectedTab = .albums }
        .sheet(isPresented: $showSettings) {
            SettingsView()
                .environmentObject(appState)
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        .modifier(MiniPlayerAccessory(
            isEnabled: audioPlayer.currentTrack != nil,
            namespace: nowPlayingNamespace,
            onOpen: { showNowPlaying = true }
        ))
        .fullScreenCover(isPresented: $showNowPlaying) {
            NowPlayingView()
                .navigationTransition(.zoom(sourceID: "nowPlaying", in: nowPlayingNamespace))
        }
        .onChange(of: audioPlayer.currentTrack == nil) { _, isEmpty in
            if isEmpty { showNowPlaying = false }
        }
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .onChange(of: audioPlayer.autoplayTriggerTrack) { _, seed in
            guard let seed,
                  appState.autoplayEnabled,
                  let serverURL = appState.normalizedServerURL,
                  let friendID = seed.friendID else { return }
            Task {
                let service = PlaylistService(client: APIClient(serverURL: serverURL))
                let tracks = try? await service.fetchSimilarTracksEnriched(
                    trackID: seed.trackID,
                    friendID: friendID,
                    limit: 20
                )
                if let tracks, !tracks.isEmpty {
                    audioPlayer.appendPendingTracks(tracks, serverURL: serverURL)
                }
            }
        }
    }
}

/// Icon-only tab item; the title stays as the accessibility label.
private func tabIcon(_ title: String, systemImage: String) -> some View {
    Image(systemName: systemImage)
        .accessibilityLabel(title)
}
