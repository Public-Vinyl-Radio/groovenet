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
        if banners.showsPushSettings {
            section
        }
    }

    private var section: some View {
        Section {
            switch banners.status {
            case .on:
                LabeledContent("Notifications", value: "On")
                ForEach(banners.preferences) { preference in
                    Toggle(isOn: binding(for: preference)) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(preference.label)
                            Text(preference.description)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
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
            GNSectionFooter(banners.preferencesError ?? Self.footer(status: banners.status, isPaired: appState.isPaired))
        }
        .listRowBackground(Theme.surface)
        .task {
            await banners.refresh()
            if appState.isPaired { await banners.loadPreferences() }
        }
    }

    private func binding(for preference: NotificationPreference) -> Binding<Bool> {
        Binding(
            get: { preference.enabled },
            set: { enabled in Task { await banners.setPreference(category: preference.category, enabled: enabled) } }
        )
    }

    static func footer(status: BannerNotifications.Status, isPaired: Bool) -> String {
        if !isPaired { return "Pair this iPhone with a household token to get banners." }
        switch status {
        case .denied: return "Notifications are off for Groovenet in iOS Settings."
        default: return "A banner when something needs you. Nothing for routine successes."
        }
    }
}
