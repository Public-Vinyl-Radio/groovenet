import SwiftUI

/// Placeholder until the Home screen lands (#1443).
struct HomeView: View {
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    GNSectionLabel(title: "Home")
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Coming soon")
                            .font(.gn(.headline))
                        Text("Your recent spins and suggestions will appear here.")
                            .font(.gn(.subheadline))
                            .foregroundStyle(Theme.muted)
                    }
                    .padding()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .gnCard()
                }
                .padding()
            }
            .background(Theme.ground)
            .navigationTitle("Home")
            .settingsAvatar()
            .miniPlayerSpacer()
        }
    }
}
