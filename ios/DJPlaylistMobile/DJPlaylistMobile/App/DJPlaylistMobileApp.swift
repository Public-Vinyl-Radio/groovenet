import SwiftUI
import UIKit

@main
struct DJPlaylistMobileApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var appState = AppState()
    @StateObject private var audioPlayer = AudioPlayerService {
        OfflinePlaylistStore.shared.playbackQueueChanged($0)
    }
    @State private var needsForegroundRefresh = true

    @UIApplicationDelegateAdaptor(OfflineDownloadAppDelegate.self) private var appDelegate
    @StateObject private var offlinePlaylists = OfflinePlaylistStore.shared

    init() {
        Theme.registerFonts()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .environmentObject(offlinePlaylists)
                .environmentObject(audioPlayer)
                .environmentObject(audioPlayer.progress)
                .onChange(of: scenePhase, initial: true) { _, phase in
                    // An inactive scene can become active again without leaving the foreground.
                    if phase == .background { needsForegroundRefresh = true }
                    if phase == .active, needsForegroundRefresh {
                        needsForegroundRefresh = false
                        OfflineAudioSession.shared.reconnect()
                        Task { await offlinePlaylists.refreshPinnedPlaylists(serverURL: appState.normalizedServerURL) }
                    }
                }
        }
    }
}

@MainActor
final class OfflineDownloadAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        guard identifier == OfflineAudioSession.identifier else {
            completionHandler()
            return
        }
        OfflineAudioSession.shared.handleBackgroundEvents(completion: completionHandler)
    }
}
