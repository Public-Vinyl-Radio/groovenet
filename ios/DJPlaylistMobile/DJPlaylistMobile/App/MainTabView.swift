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
    @EnvironmentObject private var router: DeepLinkRouter
    @Environment(PlaybackTargetModel.self) private var target
    @Namespace private var nowPlayingNamespace
    /// Fonts are read where they are built, so a change rebuilds the tab content.
    @AppStorage(Theme.FontChoice.storageKey, store: SharedSettings.defaults) private var fontChoice = Theme.FontChoice.system.rawValue

    var body: some View {
        TabView(selection: $router.selectedTab) {
            HomeView()
                .id(fontChoice)
                .tabItem { tabIcon("Home", systemImage: "house") }
                .tag(AppTab.home)

            PlaylistsView()
                .id(fontChoice)
                .tabItem { tabIcon("Playlists", systemImage: "music.note.list") }
                .tag(AppTab.playlists)

            AlbumsView()
                .id(fontChoice)
                .tabItem { tabIcon("Albums", systemImage: "opticaldisc") }
                .tag(AppTab.albums)

            TracksView()
                .id(fontChoice)
                .tabItem { tabIcon("Tracks", systemImage: "music.note") }
                .tag(AppTab.tracks)

            SearchView()
                .id(fontChoice)
                .tabItem { tabIcon("Search", systemImage: "magnifyingglass") }
                .tag(AppTab.search)
        }
        .tint(Theme.accent)
        .safeAreaInset(edge: .top, spacing: 0) {
            if appState.needsRepair {
                Button { router.showSettings = true } label: {
                    Label("Token rejected. Pair again", systemImage: "exclamationmark.triangle")
                        .font(.gn(.footnote))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                }
                .foregroundStyle(Theme.Status.missing.foreground)
                .background(Theme.surface)
            }
        }
        // Settings can't open over Now Playing (pairing is offered there), so it closes first.
        .environment(\.openSettings) {
            guard router.showNowPlaying else { return router.showSettings = true }
            router.showNowPlaying = false
            // A sheet can't present while the cover is still leaving.
            Task {
                try? await Task.sleep(for: .milliseconds(450))
                router.showSettings = true
            }
        }
        #if DEBUG
        .onAppear {
            if CoverFlowFixtures.isEnabled { router.selectedTab = .albums }
            if CoverFlowFixtures.has("-GroovenetCoverFlowLandscape") { CoverFlowFixtures.rotateToLandscape() }
        }
        #endif
        .environment(\.openPlaylists) { router.selectedTab = .playlists }
        .environment(\.openAlbums) { router.selectedTab = .albums }
        .sheet(isPresented: $router.showSettings) {
            SettingsView()
                .environmentObject(appState)
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        .modifier(MiniPlayerAccessory(
            // On a music server the mini player stays, even with nothing queued here.
            isEnabled: target.hasPlayback,
            namespace: nowPlayingNamespace,
            onOpen: { router.showNowPlaying = true }
        ))
        .fullScreenCover(isPresented: $router.showNowPlaying) {
            NowPlayingView()
                .navigationTransition(.zoom(sourceID: "nowPlaying", in: nowPlayingNamespace))
        }
        .onChange(of: target.hasPlayback) { _, has in
            if !has { router.showNowPlaying = false }
        }
        // Now Playing presents its own picker while it is up.
        .sheet(isPresented: Binding(
            get: { target.isPickerPresented && !router.showNowPlaying },
            set: { target.isPickerPresented = $0 }
        )) {
            PlayOnPicker()
                .environment(\.openSettings) {
                    target.isPickerPresented = false
                    router.showSettings = true
                }
        }
        .serverConfirmations(enabled: !router.showNowPlaying && !target.isPickerPresented && !router.showSettings)
        .onChange(of: router.pending, initial: true) { _, link in
            guard link != nil else { return }
            router.flushPending(hasPlayback: target.hasPlayback)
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
                    audioPlayer.appendPendingTracks(tracks, serverURL: serverURL, isAutoplay: true)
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
