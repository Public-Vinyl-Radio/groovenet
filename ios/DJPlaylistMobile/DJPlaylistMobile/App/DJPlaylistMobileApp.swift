import GroovenetAPI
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
    @State private var playbackTarget: PlaybackTargetModel
    @State private var remoteNowPlaying: RemoteNowPlayingModel

    @UIApplicationDelegateAdaptor(OfflineDownloadAppDelegate.self) private var appDelegate
    @StateObject private var offlinePlaylists = OfflinePlaylistStore.shared
    @ObservedObject private var banners = BannerNotifications.shared

    init() {
        SharedSettings.migrateLegacyDefaults()
        // The lock-screen extension reads the token from the shared Keychain group (#1542).
        KeychainTokenStore().migrateIntoSharedGroup()
        let target = PlaybackTargetModel(
            local: nil,
            defaultFriendID: { SharedSettings.defaultFriendID(in: SharedSettings.defaults) }
        )
        _playbackTarget = State(initialValue: target)
        _remoteNowPlaying = State(initialValue: RemoteNowPlayingModel(
            source: target,
            publisher: SystemNowPlayingPublisher(),
            serverURL: { SharedSettings.normalizeServerURL(SharedSettings.defaults.string(forKey: SharedSettings.serverURLKey) ?? "") },
            isForeground: { UIApplication.shared.applicationState == .active },
            tokens: ServerPushTokenSink(),
            prepareCover: { url in await CoverThumbnails().prepare(url) { try await URLSession.shared.data(from: $0).0 } }
        ))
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
                .environmentObject(banners)
                .environmentObject(audioPlayer)
                .environmentObject(audioPlayer.progress)
                .environment(playbackTarget)
                .environment(remoteNowPlaying)
                .onAppear {
                    playbackTarget.attach(local: audioPlayer)
                    remoteNowPlaying.start()
                }
                // Players need the paired token on this server; anything else leaves the
                // remembered target in place, locked.
                .onChange(of: playersKey, initial: true) { _, _ in connectPlayers() }
                // A new pairing reports the banner token again (#1577); this never asks for
                // permission, only re-registers when banners are already allowed.
                .onChange(of: appState.isPaired) { _, _ in
                    banners.forgetRegistration()
                    Task { await banners.refresh() }
                }
                .onChange(of: scenePhase, initial: true) { _, phase in
                    // An inactive scene can become active again without leaving the foreground.
                    if phase == .background { needsForegroundRefresh = true }
                    // Plays heard offline go up as soon as the app is back.
                    if phase == .active { Task { await PlayLogService.shared.flush() } }
                    if phase == .active { remoteNowPlaying.appBecameActive() }
                    if phase == .active { Task { await banners.appBecameActive() } }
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

extension DJPlaylistMobileApp {
    private var playersKey: String {
        let eligible = appState.tokenAppliesToCurrentServer && !appState.needsRepair
        return "\(appState.normalizedServerURL?.absoluteString ?? "")|\(eligible)"
    }

    private func connectPlayers() {
        guard appState.tokenAppliesToCurrentServer, !appState.needsRepair, let url = appState.normalizedServerURL else {
            playbackTarget.connect(nil)
            return
        }
        let client = APIClient(serverURL: url)
        playbackTarget.artworkLoader = { trackID, friendID in
            let track = try? await client.fetchTrackDetail(trackID: trackID, friendID: friendID)
            return track?.albumArtURL(relativeTo: url)
        }
        playbackTarget.connect(ServerPlayerClient(api: client, token: { APICredentials.provider?(url) }))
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
