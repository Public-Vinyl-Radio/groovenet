import SwiftUI

struct RootView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var router: DeepLinkRouter

    var body: some View {
        Group {
            if appState.hasValidServerURL {
                MainTabView()
            } else {
                ServerSetupView()
            }
        }
        .gnScreen()
        // Held until MainTabView exists, so a link opened during server setup or a cold launch still lands.
        .onOpenURL { url in
            if let link = DeepLink.parse(url, serverURL: appState.normalizedServerURL) {
                router.pending = link
            }
        }
    }
}
