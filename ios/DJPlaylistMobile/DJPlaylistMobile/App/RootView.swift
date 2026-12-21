import SwiftUI

struct RootView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var router: DeepLinkRouter
    @EnvironmentObject private var pairing: PairingModel
    @EnvironmentObject private var banners: BannerNotifications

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
            // A pairing link is checked and confirmed first; it never reaches the router.
            if url.scheme?.lowercased() == DeepLink.scheme, url.host?.lowercased() == "pair" {
                if let link = PairingLink.parse(url) {
                    Task { await pairing.begin(link) }
                } else {
                    pairing.errorMessage = "That pairing link is missing its server or token."
                }
            } else if let link = DeepLink.parse(url, serverURL: appState.normalizedServerURL) {
                router.pending = link
            }
        }
        // A tapped banner's link (#1577) goes the same way as an opened URL.
        .onChange(of: banners.openedURL, initial: true) { _, url in
            guard let url else { return }
            banners.openedURL = nil
            if let link = DeepLink.parse(url, serverURL: appState.normalizedServerURL) {
                router.pending = link
            }
        }
        .pairingAlerts(enabled: !router.showSettings)
    }
}

/// The confirm and error alerts for pairing. One per screen that can be on top: a view with a
/// sheet open can't present, so the root steps aside while Settings is showing.
extension View {
    func pairingAlerts(enabled: Bool = true) -> some View {
        modifier(PairingAlerts(enabled: enabled))
    }
}

private struct PairingAlerts: ViewModifier {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var pairing: PairingModel
    let enabled: Bool

    func body(content: Content) -> some View {
        content
            .alert(pairing.request?.title ?? "Pair", isPresented: confirmPresented, presenting: pairing.request) { _ in
                Button("Pair") { pairing.confirm(into: appState) }
                Button("Cancel", role: .cancel) { pairing.cancel() }
            } message: { request in
                Text(request.message)
            }
            .alert("Couldn't pair", isPresented: errorPresented) {
                Button("OK") { pairing.errorMessage = nil }
            } message: {
                Text(pairing.errorMessage ?? "")
            }
    }

    private var confirmPresented: Binding<Bool> {
        Binding(get: { enabled && pairing.request != nil }, set: { if !$0 { pairing.cancel() } })
    }

    private var errorPresented: Binding<Bool> {
        Binding(get: { enabled && pairing.errorMessage != nil }, set: { if !$0 { pairing.errorMessage = nil } })
    }
}
