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

    /// No badge (#1579): the server sends none, so the app doesn't ask for it either.
    static let authorizationOptions: UNAuthorizationOptions = [.alert, .sound]
    /// Banners show while the app is open too.
    nonisolated static let foregroundPresentation: UNNotificationPresentationOptions = [.banner, .sound, .list]

    @Published private(set) var status = Status.unknown
    /// A banner's link, waiting for the root view to route it.
    @Published var openedURL: URL?
    /// The paired profile's banner categories, as the server has them; empty until loaded.
    @Published private(set) var preferences: [NotificationPreference] = []
    /// Whether the paired server can send banners (#1656): nil until it has said, false when it
    /// has no APNs key for this build. False means no permission prompt and no push settings.
    @Published private(set) var pushAvailable: Bool?
    /// Why the categories couldn't be read or saved, for the Settings footer.
    @Published private(set) var preferencesError: String?

    private let center: NotificationAuthorizing
    private let registerRemote: () -> Void
    private let sink: ServerAlertTokenSink
    private let preferencesService: NotificationPreferencesService
    private let clearBadgeCount: () -> Void
    /// The server, household token and device token last reported, so a foreground doesn't
    /// send the same registration again. A new pairing or token changes it.
    private var lastReported: String?

    init(
        center: NotificationAuthorizing = UNUserNotificationCenter.current(),
        registerRemote: @escaping () -> Void = { UIApplication.shared.registerForRemoteNotifications() },
        sink: ServerAlertTokenSink = ServerAlertTokenSink(),
        preferencesService: NotificationPreferencesService = NotificationPreferencesService(),
        clearBadgeCount: @escaping () -> Void = { UNUserNotificationCenter.current().setBadgeCount(0) }
    ) {
        self.center = center
        self.registerRemote = registerRemote
        self.sink = sink
        self.preferencesService = preferencesService
        self.clearBadgeCount = clearBadgeCount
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
        if status == .on, showsPushSettings { registerRemote() }
    }

    /// The app became active: re-read the permission, and clear any badge (#1579). The server
    /// sends none, but a badge left by an earlier build or a stray push shouldn't linger.
    func appBecameActive() async {
        clearBadgeCount()
        await refresh()
    }

    /// Reads the profile's categories from the server. Keeps the last list when it can't.
    func loadPreferences() async {
        do {
            apply(try await preferencesService.fetch())
            preferencesError = nil
        } catch {
            preferencesError = Self.message(for: error)
            bannerLog.error("notification preferences read failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Switches one category. The switch moves at once and goes back if the server refuses.
    func setPreference(category: String, enabled: Bool) async {
        guard let index = preferences.firstIndex(where: { $0.category == category }) else { return }
        let before = preferences
        preferences[index].enabled = enabled
        do {
            apply(try await preferencesService.update(category: category, enabled: enabled))
            preferencesError = nil
        } catch {
            preferences = before
            preferencesError = Self.message(for: error)
            bannerLog.error("notification preferences save failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func apply(_ list: NotificationPreferencesList) {
        preferences = list.preferences
        pushAvailable = list.pushAvailable
    }

    /// Push settings are shown unless the server has said it can't push.
    var showsPushSettings: Bool { pushAvailable != false }

    static func message(for error: Error) -> String {
        error as? NotificationPreferencesService.Failure == .notPaired
            ? "Pair this iPhone to change notification settings."
            : "Couldn't reach the server. Try again."
    }

    /// Asks for permission: called from the Settings row only.
    func enable() async {
        // A server with no APNs key for this build can't send anything: don't ask.
        guard showsPushSettings else { return }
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
        pushAvailable = nil
        preferences = []
    }

    /// The `deep_link` a push payload carries, if any.
    nonisolated static func deepLink(in userInfo: [AnyHashable: Any]) -> String? {
        userInfo["deep_link"] as? String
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

    // The completion-handler forms, not the async ones: the async forms resume off the
    // main thread, and UserNotifications' reply trips a main-thread assertion on a tap (#1696).
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler(BannerNotifications.foregroundPresentation)
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let link = BannerNotifications.deepLink(in: response.notification.request.content.userInfo)
        DispatchQueue.main.async {
            MainActor.assumeIsolated { BannerNotifications.shared.opened(deepLink: link) }
            completionHandler()
        }
    }
}
