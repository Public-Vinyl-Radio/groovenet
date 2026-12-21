import Combine
import Foundation
import os
import UIKit
import UserNotifications

/// What `BannerNotifications` needs from `UNUserNotificationCenter`, so tests can fake it.
nonisolated protocol NotificationAuthorizing: Sendable {
    func currentAuthorizationStatus() async -> UNAuthorizationStatus
    func requestAuthorization(options: UNAuthorizationOptions) async throws -> Bool
}

extension UNUserNotificationCenter: NotificationAuthorizing {
    nonisolated func currentAuthorizationStatus() async -> UNAuthorizationStatus {
        await notificationSettings().authorizationStatus
    }
}

/// Banner notifications from the server (#1577). Permission is asked for only from the
/// Notifications row in Settings, never at launch. Once allowed, the app registers for remote
/// notifications on each launch and sends the device token to the paired server, so a token
/// that changed is replaced. Tapping a banner opens its `deep_link` through the deep-link
/// router (#1506).
@MainActor
final class BannerNotifications: ObservableObject {
    static let shared = BannerNotifications()

    enum Status: Equatable {
        case unknown, notDetermined, on, denied
    }

    static let authorizationOptions: UNAuthorizationOptions = [.alert, .sound, .badge]
    /// Banners show while the app is open too.
    nonisolated static let foregroundPresentation: UNNotificationPresentationOptions = [.banner, .sound, .list]

    @Published private(set) var status = Status.unknown
    /// A banner's link, waiting for the root view to route it.
    @Published var openedURL: URL?

    private let center: NotificationAuthorizing
    private let registerRemote: () -> Void
    private let sink: ServerAlertTokenSink
    /// The server, household token and device token last reported, so a foreground doesn't
    /// send the same registration again. A new pairing or token changes it.
    private var lastReported: String?

    init(
        center: NotificationAuthorizing = UNUserNotificationCenter.current(),
        registerRemote: @escaping () -> Void = { UIApplication.shared.registerForRemoteNotifications() },
        sink: ServerAlertTokenSink = ServerAlertTokenSink()
    ) {
        self.center = center
        self.registerRemote = registerRemote
        self.sink = sink
    }

    static func status(for authorization: UNAuthorizationStatus) -> Status {
        switch authorization {
        case .authorized, .provisional, .ephemeral: .on
        case .denied: .denied
        case .notDetermined: .notDetermined
        @unknown default: .denied
        }
    }

    /// Reads the permission and, when banners are allowed, registers for a device token.
    func refresh() async {
        status = Self.status(for: await center.currentAuthorizationStatus())
        if status == .on { registerRemote() }
    }

    /// Asks for permission: called from the Settings row only.
    func enable() async {
        do {
            _ = try await center.requestAuthorization(options: Self.authorizationOptions)
        } catch {
            bannerLog.error("notification permission failed: \(error.localizedDescription, privacy: .public)")
        }
        await refresh()
    }

    /// iOS gave a device token: report it unless this exact registration already went.
    func didRegister(deviceToken: Data) async {
        let credentials = sink.credentials
        guard let server = credentials.pairedServer, let household = credentials.token(for: server) else { return }
        let key = "\(server.absoluteString)|\(household.hashValue)|\(deviceToken.pushTokenHex)"
        guard key != lastReported else { return }
        lastReported = key
        await sink.register(deviceToken)
    }

    func didFailToRegister(_ error: Error) {
        bannerLog.error("remote notification registration failed: \(error.localizedDescription, privacy: .public)")
    }

    /// Forgets the last report, after unpairing, so the next pairing reports again.
    func forgetRegistration() {
        lastReported = nil
    }

    /// A banner was tapped: hold its link for the router.
    func opened(deepLink: String?) {
        guard let deepLink, let url = URL(string: deepLink) else { return }
        openedURL = url
    }
}

/// The app delegate's notification callbacks (#1577): token registration, banners in the
/// foreground and taps. They hand everything to `BannerNotifications.shared`.
extension OfflineDownloadAppDelegate: UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Set before launch finishes, so the tap that launched the app is delivered.
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { await BannerNotifications.shared.didRegister(deviceToken: deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        BannerNotifications.shared.didFailToRegister(error)
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        BannerNotifications.foregroundPresentation
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        let link = response.notification.request.content.userInfo["deep_link"] as? String
        await BannerNotifications.shared.opened(deepLink: link)
    }
}
