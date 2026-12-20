import SwiftUI

/// Settings → Server: the household token (#1538). Paired state, Unpair, and a paste fallback
/// for when the QR can't be scanned.
struct PairingSettingsSection: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var pairing: PairingModel
    @State private var pastedToken = ""
    @State private var confirmingUnpair = false

    var body: some View {
        Section {
            if appState.needsRepair {
                Label("The server rejected this token. Pair again.", systemImage: "exclamationmark.triangle")
                    .font(.gn(.footnote))
                    .foregroundStyle(Theme.Status.missing.foreground)
            }
            if appState.isPaired {
                LabeledContent("Paired as", value: appState.pairedProfileName ?? "Unknown profile")
                if !appState.tokenAppliesToCurrentServer, let server = appState.pairedServerURLString {
                    Text("The token is for \(server) and isn't sent to this server.")
                        .font(.gn(.footnote))
                        .foregroundStyle(Theme.muted)
                }
                Button("Unpair", role: .destructive) { confirmingUnpair = true }
            }
            if !appState.isPaired || appState.needsRepair {
                SecureField("Paste token", text: $pastedToken)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button(pairing.isChecking ? "Checking…" : (appState.needsRepair ? "Pair again" : "Pair")) {
                    submit()
                }
                .disabled(pairing.isChecking || pastedToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        } header: {
            GNSectionHeader("Household Token")
        } footer: {
            // Help only while there is something to do; once paired the section is just who and Unpair.
            if !appState.isPaired || appState.needsRepair {
                GNSectionFooter("Create a token in Settings → API tokens on the web, then scan its QR code or paste it.")
            }
        }
        .listRowBackground(Theme.surface)
        .confirmationDialog("Unpair this device?", isPresented: $confirmingUnpair, titleVisibility: .visible) {
            Button("Unpair", role: .destructive) { appState.unpair() }
        } message: {
            Text("This iPhone will stop using the household token until you pair it again.")
        }
    }

    private func submit() {
        guard let link = PairingLink.parse(pasted: pastedToken, fallbackServer: appState.normalizedServerURL) else {
            pairing.errorMessage = "That isn't a token or a pairing link, or no server is set yet."
            return
        }
        pastedToken = ""
        Task { await pairing.begin(link) }
    }
}
