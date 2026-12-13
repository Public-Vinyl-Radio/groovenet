import SwiftUI

private struct OpenPlaylistsKey: EnvironmentKey {
    static let defaultValue: () -> Void = {}
}

private struct OpenAlbumsKey: EnvironmentKey {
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

    /// Switches to the Albums tab (New arrivals' "All ›").
    var openAlbums: () -> Void {
        get { self[OpenAlbumsKey.self] }
        set { self[OpenAlbumsKey.self] = newValue }
    }

    /// Presents Settings as a sheet from the tab root.
    var openSettings: () -> Void {
        get { self[OpenSettingsKey.self] }
        set { self[OpenSettingsKey.self] = newValue }
    }
}

private struct SettingsAvatarModifier: ViewModifier {
    @Environment(\.openSettings) private var openSettings
    @EnvironmentObject private var appState: AppState

    func body(content: Content) -> some View {
        content
            .toolbarTitleDisplayMode(.inlineLarge)
            .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(action: openSettings) {
                    GNAvatar(initial: appState.defaultFriendName ?? "G")
                }
                .accessibilityLabel("Settings")
            }
        }
    }
}

extension View {
    /// The avatar in the nav bar that opens Settings, on the same row as the large title.
    func settingsAvatar() -> some View { modifier(SettingsAvatarModifier()) }
}
