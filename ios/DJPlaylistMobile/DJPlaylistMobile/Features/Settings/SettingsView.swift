import GroovenetAPI
import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState
    @State private var friends: [Friend] = []
    @State private var isLoadingFriends = false

    @AppStorage(Theme.FontChoice.storageKey, store: SharedSettings.defaults) private var fontChoice = Theme.FontChoice.system.rawValue

    static let aboutLinks: [(title: String, url: URL)] = [
        ("Website", URL(string: "https://groovenet.publicvinylradio.com")!),
        ("Source on GitHub", URL(string: "https://github.com/Public-Vinyl-Radio/groovenet")!),
    ]

    static func versionLabel(version: String?, build: String?) -> String {
        switch (version, build) {
        case let (version?, build?): "\(version) (\(build))"
        case let (version?, nil): version
        case let (nil, build?): build
        case (nil, nil): "Unknown"
        }
    }

    private let versionLabel = SettingsView.versionLabel(
        version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
        build: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
    )
    private let bundleIdentifier = Bundle.main.bundleIdentifier

    var body: some View {
        NavigationStack {
            Form {
                Section("Server") {
                    Text(appState.serverURLString.isEmpty ? "Not configured" : appState.serverURLString)
                        .font(.gn(.footnote))

                    NavigationLink("Change Server") {
                        ServerSetupView()
                    }
                }
                    .listRowBackground(Theme.surface)

                PairingSettingsSection()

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

                Section {
                    Picker("Font", selection: $fontChoice) {
                        ForEach(Theme.FontChoice.allCases) { choice in
                            Text(choice.label).tag(choice.rawValue)
                        }
                    }
                } header: {
                    Text("Appearance")
                } footer: {
                    Text("System uses SF Pro, with SF Mono for positions, BPM and times.")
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

                Section("About") {
                    ForEach(Self.aboutLinks, id: \.title) { link in
                        Link(destination: link.url) {
                            HStack {
                                Text(link.title)
                                Spacer()
                                Image(systemName: "arrow.up.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(Theme.muted)
                            }
                        }
                        .foregroundStyle(Theme.ink)
                    }
                    LabeledContent("Version", value: versionLabel)
                    LabeledContent {
                        Text(bundleIdentifier ?? "Unknown")
                            .font(.gnMono(.footnote))
                            .textSelection(.enabled)
                    } label: {
                        Text("Bundle ID")
                    }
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
            .pairingAlerts()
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
