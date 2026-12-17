import GroovenetAPI
import SwiftUI

/// The queue inside Now Playing, over the same blurred cover (#1502, #1543). One layout
/// for both targets: the sections come from `PlaybackTargetModel.queueLayout`, and every
/// edit goes back through the model, so on a server nothing is applied here by guesswork:
/// the next snapshot redraws the list.
///
/// Where the issue left details to a mockup, this follows Apple Music: Now playing, then
/// Up next, then Autoplay; what already played sits above, out of view until you scroll up;
/// Shuffle, Repeat and Autoplay are glass toggles; Clear lives in a menu; one album's queue
/// shows numbered rows without repeating the cover.
struct QueueView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @Environment(PlaybackTargetModel.self) private var target
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @State private var isReordering = false
    @State private var confirmingClear = false

    /// Opens a local track's page.
    var onShowTrack: (Track) -> Void

    private var layout: QueueLayout { target.queueLayout }

    var body: some View {
        let layout = layout
        VStack(spacing: 10) {
            if target.isRemote { sessionStrip }
            toolbar(layout)
            if layout.isEmpty {
                Spacer()
                Text("Nothing in the queue")
                    .font(.gn(.subheadline))
                    .foregroundStyle(.white.opacity(0.7))
                Spacer()
            } else {
                list(layout)
            }
        }
        .confirmationDialog("Clear the queue?", isPresented: $confirmingClear, titleVisibility: .visible) {
            Button("Clear Queue", role: .destructive) { target.clearQueue() }
        } message: {
            Text(target.isRemote ? "This empties \(target.remoteName)'s shared queue." : "Playback on this iPhone stops.")
        }
    }

    // MARK: Header

    /// The web's `ServerSessionStrip`: whose queue this is, and Play here.
    private var sessionStrip: some View {
        HStack(spacing: 8) {
            Image(systemName: "hifispeaker.fill").accessibilityHidden(true)
            Text("\(target.remoteName) · shared queue")
                .font(.gn(.footnote, weight: .semibold))
                .lineLimit(1)
            Spacer(minLength: 8)
            Button("Play here") { target.playHere() }
                .font(.gn(.footnote))
                .buttonStyle(.plain)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .modifier(Glass(shape: Capsule(), reduceTransparency: reduceTransparency))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .modifier(Glass(shape: Capsule(), reduceTransparency: reduceTransparency))
        .accessibilityElement(children: .contain)
    }

    private func toolbar(_ layout: QueueLayout) -> some View {
        HStack(spacing: 8) {
            // A server has no shuffle, repeat or Autoplay: those act on this iPhone's queue.
            if !target.isRemote {
                toggle("Shuffle", systemImage: "shuffle", isOn: false) { audioPlayer.shuffleUpcoming() }
                    .disabled(layout.upNext.count + layout.autoplay.count < 2)
                toggle("Repeat", systemImage: "repeat", isOn: audioPlayer.repeatsQueue) {
                    audioPlayer.repeatsQueue.toggle()
                }
                toggle("Autoplay", systemImage: "sparkles", isOn: appState.autoplayEnabled) {
                    appState.autoplayEnabled.toggle()
                }
            }
            Spacer(minLength: 0)
            if isReordering {
                Button("Done") { isReordering = false }
                    .font(.gn(.footnote, weight: .semibold))
                    .buttonStyle(.plain)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .modifier(Glass(shape: Capsule(), reduceTransparency: reduceTransparency))
            }
            Menu {
                Button {
                    isReordering.toggle()
                } label: {
                    Label(isReordering ? "Done Reordering" : "Reorder", systemImage: "arrow.up.arrow.down")
                }
                .disabled(layout.upNext.count < 2)
                Button(role: .destructive) {
                    confirmingClear = true
                } label: {
                    Label("Clear Queue", systemImage: "trash")
                }
                .disabled(layout.isEmpty)
            } label: {
                Image(systemName: "ellipsis")
                    .font(.gn(.body))
                    .frame(width: 38, height: 34)
                    .contentShape(Rectangle())
                    .modifier(Glass(shape: Capsule(), reduceTransparency: reduceTransparency))
            }
            .accessibilityLabel("Queue options")
        }
        .disabled(!target.controlsEnabled)
        .opacity(target.controlsEnabled ? 1 : 0.4)
    }

    private func toggle(_ title: String, systemImage: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.gn(.body))
                .frame(width: 42, height: 34)
                .foregroundStyle(isOn ? Color.black : Color.white)
                .background(isOn ? Color.white : Color.clear, in: Capsule())
                .modifier(Glass(shape: Capsule(), reduceTransparency: reduceTransparency))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(isOn ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
    }

    // MARK: List

    private func list(_ layout: QueueLayout) -> some View {
        let compact = layout.isSingleAlbum
        return ScrollViewReader { proxy in
            List {
                if !layout.played.isEmpty {
                    Section("Played") {
                        ForEach(layout.played) { row in
                            rowView(row, current: false, compact: compact, removable: target.isRemote)
                        }
                    }
                }
                if let current = layout.current {
                    Section("Now playing") {
                        rowView(current, current: true, compact: compact, removable: false)
                    }
                    .id("now-playing")
                }
                if !layout.upNext.isEmpty {
                    Section("Up next") {
                        ForEach(layout.upNext) { row in
                            rowView(row, current: false, compact: compact, removable: true)
                        }
                        .onMove { target.moveUpNext(from: $0, to: $1) }
                    }
                }
                if !layout.autoplay.isEmpty {
                    Section("Autoplay") {
                        ForEach(layout.autoplay) { row in
                            rowView(row, current: false, compact: compact, removable: true)
                        }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.editMode, .constant(isReordering ? .active : .inactive))
            .onAppear { proxy.scrollTo("now-playing", anchor: .top) }
        }
    }

    private func rowView(_ row: QueueRow, current: Bool, compact: Bool, removable: Bool) -> some View {
        QueueRowView(row: row, isCurrent: current, compact: compact, serverURL: appState.normalizedServerURL)
            .listRowBackground(current ? Color.white.opacity(0.14) : Color.clear)
            .listRowSeparator(.hidden)
            .contentShape(Rectangle())
            .onTapGesture {
                if !isReordering, !current { target.playQueueRow(row) }
            }
            .moveDisabled(current || !target.controlsEnabled)
            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                if removable {
                    Button(role: .destructive) {
                        target.removeQueueRow(row)
                    } label: {
                        Label("Remove", systemImage: "minus.circle")
                    }
                }
            }
            .contextMenu {
                if !current {
                    Button { target.playQueueRow(row) } label: { Label("Play Now", systemImage: "play.fill") }
                }
                if let track = row.track {
                    Button { onShowTrack(track) } label: { Label("Go to Track", systemImage: "music.note") }
                }
                if removable {
                    Divider()
                    Button(role: .destructive) {
                        target.removeQueueRow(row)
                    } label: {
                        Label("Remove from Queue", systemImage: "minus.circle")
                    }
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(current ? .isSelected : [])
    }
}

/// One queue row: a cover, or just a number when the queue is a single album.
struct QueueRowView: View {
    let row: QueueRow
    let isCurrent: Bool
    let compact: Bool
    let serverURL: URL?
    @Environment(PlaybackTargetModel.self) private var target
    @State private var remoteCover: URL?

    var body: some View {
        HStack(spacing: 12) {
            leading
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title)
                    .font(.gn(.subheadline, weight: isCurrent ? .semibold : .regular))
                    .lineLimit(1)
                if !compact {
                    Text(row.artist)
                        .font(.gn(.caption))
                        .foregroundStyle(.white.opacity(0.65))
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if let duration = row.duration {
                Text(duration)
                    .font(.gn(.caption))
                    .foregroundStyle(.white.opacity(0.65))
                    .monospacedDigit()
            }
        }
        .padding(.vertical, compact ? 0 : 2)
    }

    @ViewBuilder private var leading: some View {
        if compact {
            Group {
                if isCurrent {
                    Image(systemName: "waveform").foregroundStyle(Theme.accent)
                } else {
                    Text("\(row.index + 1)").foregroundStyle(.white.opacity(0.65)).monospacedDigit()
                }
            }
            .font(.gn(.caption))
            .frame(width: 24)
        } else if let track = row.track {
            GNCover(url: track.albumArtURL(relativeTo: serverURL), size: .small)
                .frame(width: 40, height: 40)
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        } else {
            GNCover(url: remoteCover, size: .small)
                .frame(width: 40, height: 40)
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                .task(id: row.id) {
                    if let entry = row.entry { remoteCover = await target.artworkURL(for: entry) }
                }
        }
    }
}

/// A glass capsule, or a flat translucent fill under Reduce Transparency.
private struct Glass<S: Shape>: ViewModifier {
    let shape: S
    let reduceTransparency: Bool

    func body(content: Content) -> some View {
        if reduceTransparency {
            content.background(Color.white.opacity(0.18), in: shape)
        } else {
            content.glassEffect(.regular, in: shape)
        }
    }
}
