import GroovenetAPI
import SwiftUI

/// "Plays well with": the suggestions for a track, or why there are none. It loads and fails on
/// its own, so the rest of the track page is never blanked by it.
struct PlaysWellWithList: View {
    @ObservedObject var model: PlaysWellWithModel
    let serverURL: URL?
    let playNext: (Track) -> Void
    let play: (Track) -> Void
    let addToPlaylist: (Track) -> Void

    var body: some View {
        switch model.state {
        case .loading:
            SectionPlaceholder(height: 120)
        case let .failed(message):
            SectionError(section: "suggestions", message: message)
        case let .loaded(tracks):
            if tracks.isEmpty {
                SectionNote(text: "No suggestions yet.")
            } else {
                VStack(spacing: 14) {
                    ForEach(tracks) { suggestion in
                        PlaysWellWithRow(track: suggestion, serverURL: serverURL, playNext: playNext, play: play, addToPlaylist: addToPlaylist)
                    }
                }
            }
        }
    }
}

private struct PlaysWellWithRow: View {
    let track: Track
    let serverURL: URL?
    let playNext: (Track) -> Void
    let play: (Track) -> Void
    let addToPlaylist: (Track) -> Void
    @State private var showTrack = false

    var body: some View {
        HStack(spacing: 12) {
            NavigationLink {
                TrackDetailView(track: track)
            } label: {
                HStack(spacing: 12) {
                    GNCover(url: track.albumArtURL(relativeTo: serverURL), size: .small)
                        .frame(width: 48, height: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(track.displayTitle)
                            .font(.gn(.subheadline, weight: .semibold))
                            .lineLimit(1)
                        Text(track.displayArtist)
                            .font(.gn(.footnote))
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                        if let id = track.displayPhysicalIdentifier {
                            GNLibraryID(text: id)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Menu {
                Button("Play", systemImage: "play.fill") { play(track) }
                    .disabled(!track.isPlayable)
                Button("Play Next", systemImage: "text.line.first.and.arrowtriangle.forward") { playNext(track) }
                    .disabled(!track.isPlayable)
                Button("Add to Playlist", systemImage: "text.badge.plus") { addToPlaylist(track) }
                Button("View Track", systemImage: "music.note") { showTrack = true }
            } label: {
                Image(systemName: "ellipsis")
                    .foregroundStyle(Theme.muted)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("More")
        }
        .navigationDestination(isPresented: $showTrack) { TrackDetailView(track: track) }
    }
}

/// A quiet one-line note for a section with nothing to show.
struct SectionNote: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.gn(.footnote)).monospacedDigit()
            .foregroundStyle(Theme.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Tags that wrap onto as many lines as they need.
struct TagFlow: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(in: proposal.width ?? .infinity, subviews: subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (index, origin) in arrange(in: bounds.width, subviews: subviews).origins.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + origin.x, y: bounds.minY + origin.y), proposal: .unspecified)
        }
    }

    private func arrange(in width: CGFloat, subviews: Subviews) -> (origins: [CGPoint], size: CGSize) {
        var origins: [CGPoint] = []
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0, maxX: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            origins.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
            maxX = max(maxX, x - spacing)
        }
        return (origins, CGSize(width: maxX, height: y + rowHeight))
    }
}
