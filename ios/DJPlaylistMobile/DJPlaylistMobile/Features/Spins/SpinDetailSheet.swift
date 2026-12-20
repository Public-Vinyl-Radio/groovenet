import GroovenetAPI
import SwiftUI

/// A play's detail (#1505): how it was logged, where it sits in its session,
/// its track's history, and delete. Fixing a spin stays on the web.
struct SpinDetailSheet: View {
    @EnvironmentObject private var appState: AppState
    let selection: SpinSelection
    @ObservedObject var model: SpinsModel
    let client: APIClient
    let friendID: Int
    let select: (String) -> Void
    let openTrack: (SpinPlay) -> Void
    let openAlbum: (SpinPlay) -> Void
    let close: () -> Void

    @State private var stats: SpinTrackStats?
    @State private var confirmDelete = false
    @State private var isDeleting = false

    private var play: SpinPlay { selection.play }

    var body: some View {
        NavigationStack {
            List {
                header
                howLogged
                sessionSection
                trackSection
                Section {
                    Button("Delete spin", role: .destructive) { confirmDelete = true }
                        .disabled(isDeleting)
                }
                if let error = model.deleteError {
                    Section { Text(error).foregroundStyle(Theme.muted).font(.gn(.footnote)).monospacedDigit() }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.ground)
            .navigationTitle("Spin")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done", action: close) } }
            .confirmationDialog("Delete this spin?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete spin", role: .destructive) { Task { await delete() } }
            } message: {
                Text("This removes the whole logged session, not just this track.")
            }
            .task(id: play.key) { await loadStats() }
        }
    }

    private var header: some View {
        Section {
            HStack(spacing: 12) {
                GNCover(url: SpinCover.url(play.thumbnail, serverURL: appState.normalizedServerURL))
                    .frame(width: 56, height: 56)
                VStack(alignment: .leading, spacing: 2) {
                    if let tag = SpinLog.headlineTag(play) {
                        Text(tag).font(.gn(.caption2)).monospacedDigit().foregroundStyle(Theme.muted)
                    }
                    Text(play.title).font(.gn(.callout, weight: .semibold))
                    Text([play.artist, play.record].compactMap { $0 }.joined(separator: " · "))
                        .font(.gn(.footnote)).foregroundStyle(Theme.muted)
                }
            }
        }
    }

    private var howLogged: some View {
        let logging = SpinLog.describeLogging(play)
        let session = play.item.session
        var facts: [(String, String)] = [("Source", logging.source), ("Logged by", logging.loggedBy)]
        if play.medium == .digital, let output = session.outputName, !output.isEmpty {
            facts.append(("Output", output))
        }
        facts.append(("Logged at", SpinLog.loggedAt(play.playedAt, timeZone: model.timeZone)))
        return Section("How it was logged") {
            ForEach(facts, id: \.0) { fact in
                LabeledContent(fact.0, value: fact.1)
            }
            if let note = logging.note {
                Text(note).font(.gn(.footnote)).foregroundStyle(Theme.muted)
            }
        }
    }

    private var sessionSection: some View {
        Section("Session") {
            Text(SpinLog.describeSessionPosition(index: selection.index, of: selection.session))
            if let before = selection.before {
                neighbour("Before", before)
            }
            if let after = selection.after {
                neighbour("After", after)
            }
        }
    }

    private func neighbour(_ title: String, _ other: SpinPlay) -> some View {
        Button { select(other.key) } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.gn(.caption)).monospacedDigit().foregroundStyle(Theme.muted)
                    Text(SpinLog.trackLine(position: other.position, title: other.title)).lineLimit(1)
                    Text(SpinLog.clockTime(other.playedAt, timeZone: model.timeZone))
                        .font(.gn(.caption2)).monospacedDigit().foregroundStyle(Theme.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(Theme.muted)
            }
        }
    }

    @ViewBuilder private var trackSection: some View {
        Section("This track") {
            if let stats {
                Text(SpinLog.describeTrackPlays(stats, timeZone: model.timeZone))
                    .font(.gn(.footnote)).monospacedDigit()
            }
            if play.trackID != nil {
                Button("Track") { openTrack(play) }
            }
            if play.inLibrary {
                Button("Album") { openAlbum(play) }
            }
        }
    }

    private func loadStats() async {
        stats = nil
        guard let trackID = play.trackID else { return }
        stats = try? await PlaylistService(client: client).fetchSpinTrackStats(friendID: friendID, trackID: trackID)
    }

    private func delete() async {
        isDeleting = true
        defer { isDeleting = false }
        if await model.delete(selection.play.item) { close() }
    }
}
