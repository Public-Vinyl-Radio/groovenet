import GroovenetAPI
import SwiftUI

struct ServerSetupView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var pairing: PairingModel
    @State private var urlText: String = ""
    @State private var tokenText: String = ""
    @State private var isTesting = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Groovenet is the companion app for a Groovenet server you run yourself: your own record collection, on your own network. You need a server to use it.")
                        .font(.gn(.footnote))
                        .foregroundStyle(Theme.muted)
                    Link("How to set up a server", destination: Self.installGuideURL)
                        .font(.gn(.footnote))
                }
                .listRowBackground(Theme.surface)

                Section("Server") {
                    TextField("http://100.x.x.x:3000", text: $urlText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)

                    if urlText.lowercased().hasPrefix("http://") {
                        Text("Warning: Using plain HTTP. Recommended only on trusted networks like Tailscale.")
                            .font(.gn(.footnote))
                            .foregroundStyle(Theme.Status.missing.foreground)
                    }
                }
                .listRowBackground(Theme.surface)

                Section {
                    SecureField("Household token (optional)", text: $tokenText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    GNSectionHeader("Household Token")
                } footer: {
                    GNSectionFooter("Create one under Settings → API tokens on the web app, or leave this empty to browse without one. You can also scan its QR code with the camera.")
                }
                .listRowBackground(Theme.surface)

                Section {
                    Button(isTesting || pairing.isChecking ? "Testing..." : "Test Connection") {
                        Task { await testAndSave() }
                    }
                    .disabled(isTesting || pairing.isChecking)
                }
                .listRowBackground(Theme.surface)
            }
            .navigationTitle("Server Setup")
            .onAppear {
                urlText = appState.serverURLString
            }
            .alert("Connection Failed", isPresented: errorIsPresented) {
                Button("OK") { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "Unknown error")
            }
        }
    }

    private var errorIsPresented: Binding<Bool> {
        Binding(
            get: { errorMessage != nil },
            set: { isPresented in
                if !isPresented {
                    errorMessage = nil
                }
            }
        )
    }

    /// The project's site, which carries the install guide.
    static let installGuideURL = URL(string: "https://groovenet.publicvinylradio.com")!

    private func testAndSave() async {
        errorMessage = nil
        isTesting = true
        defer { isTesting = false }

        let url: URL
        switch ServerSetupInput.resolve(url: urlText, token: tokenText) {
        case let .invalid(message):
            errorMessage = message
            return
        case let .pair(link):
            // Verified against the server, confirmed by the user, then both are saved.
            tokenText = ""
            await pairing.begin(link)
            return
        case let .connect(resolved):
            url = resolved
        }

        do {
            let service = PlaylistService(client: APIClient(serverURL: url))
            try await service.testConnection()
            appState.updateServerURL(url.absoluteString)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
