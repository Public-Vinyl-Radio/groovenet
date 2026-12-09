import SwiftUI
import UIKit

@main
struct DJPlaylistMobileApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var appState = AppState()
    @StateObject private var audioPlayer = AudioPlayerService()

    @UIApplicationDelegateAdaptor(OfflineDownloadAppDelegate.self) private var appDelegate
    @StateObject private var offlinePlaylists = OfflinePlaylistStore.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .environmentObject(offlinePlaylists)
                .environmentObject(audioPlayer)
                .environmentObject(audioPlayer.progress)
                .onChange(of: scenePhase, initial: true) { _, phase in
                    if phase == .active { OfflineAudioSession.shared.reconnect() }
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
