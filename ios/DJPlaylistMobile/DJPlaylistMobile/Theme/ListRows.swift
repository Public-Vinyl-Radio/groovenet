import GroovenetAPI
import SwiftUI

// The album and track rows shared by the Albums and Tracks tabs, playlists and search, so a
// record reads the same everywhere. Type follows the app rule: the chosen font for text,
// `.monospacedDigit()` where numbers line up, mono only through `GNLibraryID`.

/// The Wanted / Passed tag: text and a symbol, never colour alone.
struct GNOwnershipTag: View {
    let ownership: Ownership

    var body: some View {
        if let label = ownership.tagLabel {
            GNTag(text: label, systemImage: ownership.tagSymbol)
                .fixedSize()
        }
    }
}

/// An album row: title, artist, a muted meta line, the ID and counts, and a tag line for wanted albums.
struct AlbumRow: View {
    let album: Album
    let coverURL: URL?

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            GNCover(url: coverURL, size: .small)
                .frame(width: 64, height: 64)

            VStack(alignment: .leading, spacing: 2) {
                Text(album.displayName)
                    .font(.gn(.headline))
                    .lineLimit(2)
                Text(album.displayArtist)
                    .font(.gn(.subheadline))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                if let meta = album.metaLine {
                    Text(meta)
                        .font(.gn(.caption))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
                countLine
                tagLine
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(album.rowAccessibilityLabel)
    }

    @ViewBuilder private var countLine: some View {
        let id = album.physicalIdentifier?.trimmedNonEmpty
        let counts = album.countItems
        if id != nil || !counts.isEmpty {
            HStack(spacing: 8) {
                if let id { GNLibraryID(text: id) }
                if !counts.isEmpty {
                    Text(counts.joined(separator: " · "))
                        .font(.gn(.caption))
                        .monospacedDigit()
                        .foregroundStyle(Theme.muted)
                }
            }
            .lineLimit(1)
        }
    }

    /// One line, no wrapping: the market tag is dropped when it does not fit beside Wanted.
    @ViewBuilder private var tagLine: some View {
        let tags = album.rowTags
        if !tags.isEmpty {
            ViewThatFits(in: .horizontal) {
                tagStack(tags)
                tagStack(Array(tags.prefix(1)))
            }
            .padding(.top, 2)
        }
    }

    private func tagStack(_ tags: [RowTag]) -> some View {
        HStack(spacing: 6) {
            ForEach(tags, id: \.self) { tag in
                switch tag.kind {
                case .ownership(let ownership): GNOwnershipTag(ownership: ownership)
                case .market: GNTag(text: tag.text, status: .analysis).fixedSize()
                }
            }
        }
    }
}

/// A track row: title and artist, `Album (Year)`, the meta line, and a tag for tracks of wanted albums.
struct TrackRow: View {
    let track: Track
    let coverURL: URL?
    var isOffline = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            GNCover(url: coverURL, size: .small)
                .frame(width: 64, height: 64)

            VStack(alignment: .leading, spacing: 2) {
                Text(track.rowTitle)
                    .font(.gn(.headline))
                    .foregroundStyle(track.isUnavailable ? AnyShapeStyle(Theme.muted) : AnyShapeStyle(.primary))
                    .lineLimit(2)
                if let artist = track.rowArtist {
                    Text(artist)
                        .font(.gn(.subheadline))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
                if let album = track.albumLine {
                    Text(album)
                        .font(.gn(.caption))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
                metaLine
                if track.rowOwnership != .owned {
                    GNOwnershipTag(ownership: track.rowOwnership).padding(.top, 2)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(track.rowAccessibilityLabel(offline: isOffline))
    }

    @ViewBuilder private var metaLine: some View {
        let items = track.metaItems + (isOffline ? [.offline] : [])
        let variants = TrackMetaItem.variants(of: items)
        if !variants.isEmpty {
            ViewThatFits(in: .horizontal) {
                ForEach(Array(variants.enumerated()), id: \.offset) { _, variant in
                    metaStack(variant)
                }
            }
        }
    }

    private func metaStack(_ items: [TrackMetaItem]) -> some View {
        HStack(spacing: 8) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                metaItem(item)
            }
        }
        .font(.gn(.caption))
        .monospacedDigit()
        .foregroundStyle(Theme.muted)
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)
    }

    @ViewBuilder private func metaItem(_ item: TrackMetaItem) -> some View {
        switch item {
        case .libraryID(let id):
            GNLibraryID(text: id)
        case .position(let position):
            Text(position)
        case .duration(let duration):
            Text(duration)
        case .bpm(let text, let low):
            HStack(spacing: 2) {
                Text(text)
                if low { Text("!").fontWeight(.bold).foregroundStyle(Theme.Status.analysis.foreground) }
            }
        case .key(let camelot, let name, let low):
            HStack(spacing: 4) {
                Circle().fill(Self.dotColor(camelot)).frame(width: 8, height: 8)
                Text(camelot).fontWeight(.semibold).foregroundStyle(Theme.ink)
                if let name { Text(name) }
                if low { Text("!").fontWeight(.bold).foregroundStyle(Theme.Status.analysis.foreground) }
            }
        case .offline:
            Label("Offline", systemImage: "checkmark.circle.fill")
                .foregroundStyle(Theme.Status.success.foreground)
        }
    }

    /// One hue per position on the Camelot wheel, as the web's key dot.
    static func dotColor(_ camelot: String) -> Color {
        let number = Int(camelot.prefix { $0.isNumber }) ?? 0
        let hue = Double((number * 30 + 150) % 360) / 360
        return Color(hue: hue, saturation: 0.7, brightness: 0.85)
    }
}
