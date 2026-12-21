import SwiftUI
import UIKit

/// Settings → Notifications (#1577): the one place the app asks for notification permission.
/// Banners need a paired iPhone, since the server keeps the device token for the household
/// token's profile.
struct NotificationsSettingsSection: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var banners: BannerNotifications
    @Environment(\.openURL) private var openURL
    @State private var isAsking = false

    var body: some View {
        Section {
            switch banners.status {
            case .on:
                LabeledContent("Notifications", value: "On")
            case .denied:
                Button("Turn On in iOS Settings") {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
            case .notDetermined, .unknown:
                Button(isAsking ? "Asking…" : "Turn On Notifications") {
                    isAsking = true
                    Task {
                        await banners.enable()
                        isAsking = false
                    }
                }
                .disabled(isAsking || !appState.isPaired || banners.status == .unknown)
            }
        } header: {
            GNSectionHeader("Notifications")
        } footer: {
            GNSectionFooter(Self.footer(status: banners.status, isPaired: appState.isPaired))
        }
        .listRowBackground(Theme.surface)
        .task { await banners.refresh() }
    }

    static func footer(status: BannerNotifications.Status, isPaired: Bool) -> String {
        if !isPaired { return "Pair this iPhone with a household token to get banners." }
        switch status {
        case .denied: return "Notifications are off for Groovenet in iOS Settings."
        default: return "A banner when something needs you, like a failed download. Nothing for routine successes."
        }
    }
}
