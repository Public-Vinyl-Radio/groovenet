import SwiftUI

@main
struct DJPlaylistMobileApp: App {
    @StateObject private var appState = AppState()
    @StateObject private var audioPlayer = AudioPlayerService()

    @StateObject private var offlinePlaylists = OfflinePlaylistStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .environmentObject(offlinePlaylists)
                .environmentObject(audioPlayer)
                .environmentObject(audioPlayer.progress)
        }
    }
}
