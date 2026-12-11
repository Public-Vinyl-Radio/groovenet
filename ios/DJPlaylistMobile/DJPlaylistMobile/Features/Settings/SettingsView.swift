import GroovenetAPI
import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState
    @State private var friends: [Friend] = []
    @State private var isLoadingFriends = false

    private let buildNumber = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
    private let bundleIdentifier = Bundle.main.bundleIdentifier

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        Spacer()
                        Image("AppLogo")
                            .renderingMode(.template)
                            .resizable()
                            .foregroundStyle(Theme.ink)
                            .scaledToFit()
                            .frame(height: 120)
                        Spacer()
                    }
                    .listRowBackground(Color.clear)
                }

                Section("App") {
                    LabeledContent("Build", value: buildNumber ?? "Unknown")
                    LabeledContent {
                        Text(bundleIdentifier ?? "Unknown")
                            .font(.gnMono(.footnote))
                            .textSelection(.enabled)
                    } label: {
                        Text("Bundle ID")
                    }
                }
                    .listRowBackground(Theme.surface)

                Section("Server") {
                    Text(appState.serverURLString.isEmpty ? "Not configured" : appState.serverURLString)
                        .font(.gn(.footnote))

                    NavigationLink("Change Server") {
                        ServerSetupView()
                    }
                }
                    .listRowBackground(Theme.surface)

                Section {
                    Picker("Default Library", selection: $appState.defaultFriendID) {
                        Text("All Libraries")
                            .tag(nil as Int?)
                        ForEach(friends) { friend in
                            Text(friend.username)
                                .tag(friend.id as Int?)
                        }
                    }
                } header: {
                    Text("Library")
                } footer: {
                    Text("Albums and tracks will be filtered to this library by default.")
                }
                    .listRowBackground(Theme.surface)

                Section("Mode") {
                    Text("Auth disabled (trusted network mode)")
                        .font(.gn(.footnote))
                        .foregroundStyle(Theme.muted)
                }
                    .listRowBackground(Theme.surface)

                Section {
                    Toggle("Autoplay", isOn: $appState.autoplayEnabled)
                } header: {
                    Text("Playback")
                } footer: {
                    Text("When the queue runs out, automatically fetch similar tracks to keep the music going.")
                }
                    .listRowBackground(Theme.surface)
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .gnScreen()
            .task {
                await loadFriends()
            }
            .onChange(of: appState.defaultFriendID) { _, _ in syncFriendName() }
        }
    }

    private func syncFriendName() {
        appState.defaultFriendName = friends.first { $0.id == appState.defaultFriendID }?.username
    }

    private func loadFriends() async {
        guard let url = appState.normalizedServerURL else { return }
        let service = PlaylistService(client: APIClient(serverURL: url))
        isLoadingFriends = true
        defer { isLoadingFriends = false }
        do {
            friends = try await service.fetchFriends()
            syncFriendName()
        } catch {
            friends = []
        }
    }
}
