import AVKit
import GroovenetAPI
import SwiftUI

/// The output button: one speaker glyph that opens the Play on sheet. Tinted with the
/// accent while a music server is the target, so remote mode is never missed.
struct OutputButton: View {
    @Environment(PlaybackTargetModel.self) private var target
    var size: CGFloat = 32
    var tint: Color = .primary

    var body: some View {
        Button {
            target.openPicker()
        } label: {
            Image(systemName: target.isRemote ? "hifispeaker.fill" : "hifispeaker")
                .font(.gn(.body))
                .foregroundStyle(target.isRemote ? Theme.accent : tint)
                .frame(width: size, height: size)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Play on")
        .accessibilityValue(target.isRemote ? target.remoteName : "This iPhone")
    }
}

/// AirPlay only carries this iPhone's own audio. The system picker opens from a hidden
/// route button, triggered by the sheet's "Use AirPlay…" row.
private struct AirPlayTrigger: UIViewRepresentable {
    let trigger: Int

    func makeUIView(context: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.prioritizesVideoDevices = false
        return view
    }

    func updateUIView(_ view: AVRoutePickerView, context: Context) {
        guard context.coordinator.last != trigger else { return }
        context.coordinator.last = trigger
        DispatchQueue.main.async {
            view.subviews.compactMap { $0 as? UIButton }.first?.sendActions(for: .touchUpInside)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(last: trigger) }

    final class Coordinator {
        var last: Int
        init(last: Int) { self.last = last }
    }
}

/// Play on (#1541): where audio plays. This iPhone (with AirPlay under it) or a music
/// server. Choosing a server previews what joining does; closing sends nothing.
struct PlayOnPicker: View {
    @Environment(PlaybackTargetModel.self) private var target
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openSettings) private var openSettings
    @State private var selected = PlaybackTargetModel.local
    @State private var airPlay = 0
    @State private var airPlayAfterDismiss = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row(id: PlaybackTargetModel.local, name: "This iPhone", description: "Plays here", status: nil, glyph: "iphone")
                    Button {
                        // AirPlay only carries this iPhone's audio: come back here first.
                        if target.isRemote { target.playHere() }
                        selected = PlaybackTargetModel.local
                        airPlay += 1
                    } label: {
                        Label("Use AirPlay…", systemImage: "airplayaudio")
                            .font(.gn(.subheadline))
                    }
                    .background(AirPlayTrigger(trigger: airPlay).frame(width: 0, height: 0).opacity(0))
                }

                Section {
                    servers
                } header: {
                    Text("Music servers")
                }

                preview

                if let chosen, selected == target.target, target.isRemote, chosen.id == target.target {
                    currentServer
                }
            }
            .navigationTitle("Play on")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
            .safeAreaBar(edge: .bottom) {
                // Only when it does something; "Close" already dismisses an unchanged selection.
                if let label = PlayOnText.confirmLabel(selected: selected, isCurrent: isCurrent, name: chosen?.name) {
                    Button {
                        target.select(selected)
                        dismiss()
                    } label: {
                        Text(label).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(GNPrimaryButtonStyle())
                    .disabled(selected != PlaybackTargetModel.local && chosen == nil)
                    .padding(.horizontal)
                    .padding(.vertical, 8)
                }
            }
        }
        .onAppear {
            selected = target.pickerPreselection ?? target.target
            target.pickerPreselection = nil
        }
        .serverConfirmations()
    }

    private var isCurrent: Bool { selected == target.target }
    private var chosen: ServerPlayer? { target.players.first { $0.id == selected } }
    private var upcoming: Int { target.isRemote ? 0 : target.upcomingLocalTracks.count }

    @ViewBuilder private var servers: some View {
        if !target.paired {
            VStack(alignment: .leading, spacing: 8) {
                Text("Pair this iPhone to see the music servers in this house.")
                    .font(.gn(.subheadline))
                Button("Pair in Settings") {
                    dismiss()
                    openSettings()
                }
                .buttonStyle(GNSecondaryButtonStyle())
            }
        } else {
            ForEach(target.players) { player in
                row(
                    id: player.id,
                    name: player.name,
                    description: PlayOnText.rowDescription(player, isCurrent: player.id == target.target),
                    status: player.isLive ? "Live" : "Idle",
                    glyph: "hifispeaker"
                )
            }
            if let problem = target.playersProblem {
                HStack {
                    Text(problem).font(.gn(.footnote))
                    Spacer()
                    Button("Retry") { Task { await target.loadPlayers() } }
                        .buttonStyle(.borderless)
                }
            } else if target.players.isEmpty {
                Text("No music servers are configured yet.").font(.gn(.footnote)).foregroundStyle(Theme.muted)
            }
        }
    }

    private func row(id: String, name: String, description: String, status: String?, glyph: String) -> some View {
        Button {
            selected = id
        } label: {
            HStack(spacing: 12) {
                Image(systemName: glyph)
                    .font(.gn(.title3))
                    .frame(width: 28)
                    .foregroundStyle(id == target.target ? Theme.accent : Theme.muted)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(.gn(.body, weight: .semibold))
                    Text(description).font(.gn(.footnote)).foregroundStyle(Theme.muted).lineLimit(1)
                }
                Spacer(minLength: 8)
                if let status { GNTag(text: status) }
                Image(systemName: selected == id ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected == id ? Theme.accent : Theme.muted)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected == id ? [.isSelected] : [])
    }

    @ViewBuilder private var preview: some View {
        if selected == PlaybackTargetModel.local, !target.players.isEmpty {
            Section { Text(PlayOnText.localPreview).font(.gn(.footnote)) }
        } else if let chosen {
            let fromLocal = !target.isRemote
            Section {
                if chosen.isLive {
                    LivePreview(player: chosen)
                    Text(PlayOnText.joinLine(chosen, isCurrent: isCurrent, fromLocal: fromLocal, upcoming: upcoming))
                        .font(.gn(.footnote))
                } else {
                    Text(PlayOnText.idleLine(chosen, isCurrent: isCurrent, fromLocal: fromLocal, upcoming: upcoming))
                        .font(.gn(.footnote))
                }
            } header: {
                Text(chosen.isLive ? "Active session · \(chosen.name)" : chosen.name)
            }
        }
    }

    /// The joined server: its notice, and its speakers (where "Choose speaker" lands).
    @ViewBuilder private var currentServer: some View {
        if let notice = target.notice {
            Section { ServerNoticeView(notice: notice) }
        }
        if let session = target.session, !session.view.devices.isEmpty {
            Section {
                ForEach(session.view.devices) { device in
                    let current = device.id == session.view.player?.state.desiredOutput
                    Button {
                        target.chooseSpeaker(device.id)
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(device.name).font(.gn(.body))
                                Text(PlayOnText.availability(device)).font(.gn(.footnote)).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            if current { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(current || !target.controlsEnabled)
                }
            } header: {
                Text("Speakers")
            }
        }
    }
}

/// What's playing on a live server, and how many tracks are up next.
private struct LivePreview: View {
    @Environment(PlaybackTargetModel.self) private var target
    let player: ServerPlayer
    @State private var artwork: URL?

    private var entry: ServerQueueEntry? { player.state.queue.first { $0.id == player.state.currentEntryID } }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let entry {
                HStack(spacing: 10) {
                    GNCover(url: artwork).frame(width: 40, height: 40)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(entry.title).font(.gn(.subheadline, weight: .semibold)).lineLimit(1)
                        Text(entry.artist).font(.gn(.footnote)).foregroundStyle(Theme.muted).lineLimit(1)
                    }
                }
                .task(id: entry.id) { artwork = await target.artworkURL(for: entry) }
            }
            Text("\(PlayOnText.upNext(player)) up next")
                .font(.gn(.caption)).monospacedDigit()
                .foregroundStyle(Theme.muted)
        }
    }
}

/// The notice as a compact strip: text, detail, its action and dismiss.
struct ServerNoticeView: View {
    @Environment(PlaybackTargetModel.self) private var target
    @Environment(\.openSettings) private var openSettings
    @State private var confirmTakeover = false
    let notice: ServerNotice

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: icon)
                .foregroundStyle(notice.tone == .info ? Theme.accent : Theme.Status.missing.foreground)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(notice.text).font(.gn(.footnote))
                if let detail = notice.detail {
                    Text(detail).font(.gn(.caption)).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 4)
            if let label = notice.actionLabel, let action = notice.action {
                Button(label) { run(action) }
                    .buttonStyle(GNCompactButtonStyle())
                    .disabled(notice.actionDisabled)
            }
            if let dismiss = notice.dismiss, let label = notice.dismissLabel {
                Button {
                    target.dismiss(dismiss)
                } label: {
                    if notice.tone == .confirm {
                        Text(label)
                    } else {
                        Image(systemName: "xmark").accessibilityLabel(label)
                    }
                }
                .buttonStyle(.borderless)
            }
        }
        .accessibilityElement(children: .contain)
        .confirmationDialog(ServerNotice.takeOverTitle, isPresented: $confirmTakeover, titleVisibility: .visible) {
            if case let .takeOverEngine(revision)? = notice.action {
                Button(ServerNotice.takeOverButton, role: .destructive) {
                    target.perform(.takeOverEngine(revision: revision))
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(ServerNotice.takeOverMessage(
                player: target.remotePlayer?.name ?? target.remoteName,
                engine: target.remotePlayer?.engineID ?? ""
            ))
        }
    }

    private var icon: String {
        switch notice.tone {
        case .confirm: return "questionmark.circle"
        case .error: return "exclamationmark.triangle"
        case .info: return "checkmark.circle"
        }
    }

    private func run(_ action: ServerNotice.Action) {
        switch action {
        case .takeOverEngine: confirmTakeover = true
        case .pair: openSettings()
        default: target.perform(action)
        }
    }
}

/// The speaker confirm ("Play anyway" / "Take over") as a confirmation dialog, wherever the
/// person is. Each screen that can be on top attaches it; `enabled` keeps one active.
private struct ServerConfirmations: ViewModifier {
    @Environment(PlaybackTargetModel.self) private var target
    let enabled: Bool

    func body(content: Content) -> some View {
        let notice = target.notice
        // Captured now: SwiftUI may close the dialog, clearing the session's copy, before
        // the button's action runs.
        let confirmation = target.confirmation
        let presented = Binding(
            get: { enabled && notice?.tone == .confirm },
            set: { if !$0, target.notice?.tone == .confirm { target.dismiss(.cancelAcknowledgement) } }
        )
        content.confirmationDialog(notice?.text ?? "", isPresented: presented, titleVisibility: .visible) {
            if let notice, let label = notice.actionLabel {
                Button(label) { if let confirmation { target.confirm(confirmation) } }
                    .disabled(notice.actionDisabled)
            }
            Button("Cancel", role: .cancel) { target.dismiss(.cancelAcknowledgement) }
        } message: {
            Text("On \(target.remoteName). Nothing plays until you confirm.")
        }
    }
}

extension View {
    func serverConfirmations(enabled: Bool = true) -> some View {
        modifier(ServerConfirmations(enabled: enabled))
    }
}
