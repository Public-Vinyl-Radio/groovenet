import GroovenetAPI
import SwiftUI
import UIKit

private struct TabBarHeightReader: UIViewControllerRepresentable {
    @Binding var height: CGFloat

    func makeUIViewController(context: Context) -> UIViewController {
        TabBarHeightReaderController(height: $height)
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}

    private final class TabBarHeightReaderController: UIViewController {
        @Binding private var height: CGFloat

        init(height: Binding<CGFloat>) {
            _height = height
            super.init(nibName: nil, bundle: nil)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) {
            fatalError("init(coder:) has not been implemented")
        }

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()

            guard let tabBarHeight = tabBarController?.tabBar.frame.height,
                  tabBarHeight > 0,
                  abs(height - tabBarHeight) > 0.5 else {
                return
            }

            DispatchQueue.main.async {
                self.height = tabBarHeight
            }
        }
    }
}

struct MainTabView: View {
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @EnvironmentObject private var appState: AppState
    @State private var tabBarHeight: CGFloat = 49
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
        .background(TabBarHeightReader(height: $tabBarHeight).frame(width: 0, height: 0))
        .overlay(alignment: .bottom) {
            if audioPlayer.currentTrack != nil {
                MiniPlayerView()
                    .padding(.bottom, tabBarHeight + 8)
                    .ignoresSafeArea(.keyboard, edges: .bottom)
            }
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
