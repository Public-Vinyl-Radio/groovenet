import SwiftUI

private struct OpenPlaylistsKey: EnvironmentKey {
    static let defaultValue: () -> Void = {}
}

private struct OpenSettingsKey: EnvironmentKey {
    static let defaultValue: () -> Void = {}
}

extension EnvironmentValues {
    /// Switches to the Playlists tab (Home's "All ›").
    var openPlaylists: () -> Void {
        get { self[OpenPlaylistsKey.self] }
        set { self[OpenPlaylistsKey.self] = newValue }
    }

    /// Presents Settings as a sheet from the tab root.
    var openSettings: () -> Void {
        get { self[OpenSettingsKey.self] }
        set { self[OpenSettingsKey.self] = newValue }
    }
}

private struct SettingsAvatarModifier: ViewModifier {
    @Environment(\.openSettings) private var openSettings

    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(action: openSettings) {
                    GNAvatar(initial: "G")
                }
                .accessibilityLabel("Settings")
            }
        }
    }
}

extension View {
    /// The avatar in the nav bar that opens Settings.
    func settingsAvatar() -> some View { modifier(SettingsAvatarModifier()) }
}
