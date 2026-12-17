import SwiftUI
import UIKit

@main
struct DJPlaylistMobileApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var appState = AppState()
    @StateObject private var router = DeepLinkRouter()
    @StateObject private var pairing = PairingModel()
    @StateObject private var audioPlayer = AudioPlayerService(
        onPlaybackFilesChanged: { OfflinePlaylistStore.shared.playbackQueueChanged($0) },
        onPlay: { PlayLogService.shared.record($0) }
    )
    @State private var needsForegroundRefresh = true

    @UIApplicationDelegateAdaptor(OfflineDownloadAppDelegate.self) private var appDelegate
    @StateObject private var offlinePlaylists = OfflinePlaylistStore.shared

    init() {
        SharedSettings.migrateLegacyDefaults()
        Theme.registerFonts()
        PlayLogService.shared.startMonitoringConnectivity()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .environmentObject(router)
                .environmentObject(pairing)
                .environmentObject(offlinePlaylists)
                .environmentObject(audioPlayer)
                .environmentObject(audioPlayer.progress)
                .onChange(of: scenePhase, initial: true) { _, phase in
                    // An inactive scene can become active again without leaving the foreground.
                    if phase == .background { needsForegroundRefresh = true }
                    // Plays heard offline go up as soon as the app is back.
                    if phase == .active { Task { await PlayLogService.shared.flush() } }
                    if phase == .active, needsForegroundRefresh {
                        needsForegroundRefresh = false
                        WidgetReload.spins()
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
