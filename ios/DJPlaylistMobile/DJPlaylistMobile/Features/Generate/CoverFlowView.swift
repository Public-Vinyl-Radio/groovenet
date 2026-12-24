import GroovenetAPI
import SwiftUI

/// The Albums list as Cover Flow, shown in landscape. It shows exactly the albums the list
/// shows, and `position` is the list's scroll position, so rotating either way keeps your place.
struct CoverFlowView: View {
    let albums: [Album]
    @Binding var position: String?
    let serverURL: URL?
    let loadTracks: (Album) async -> [Track]
    let loadMore: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var model = CoverFlowModel()
    @State private var tracks: [String: [Track]] = [:]

    private var motion: CoverFlowMotion { CoverFlowMotion(reduceMotion: reduceMotion) }

    var body: some View {
        GeometryReader { proxy in
            let cover = max(100, min(proxy.size.height - 92, proxy.size.width * 0.42))
            let step = cover * 0.36
            ZStack(alignment: .bottom) {
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 0) {
                        ForEach(Array(albums.enumerated()), id: \.element.id) { index, album in
                            item(album, index: index, cover: cover, step: step, height: proxy.size.height - 10)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollIndicators(.hidden)
                .scrollTargetBehavior(.viewAligned)
                .scrollPosition(id: scrollBinding, anchor: .center)
                .safeAreaPadding(.horizontal, max(0, (proxy.size.width - step) / 2))
                .frame(maxHeight: .infinity, alignment: .top)
                .padding(.top, 10)

                // The reflection may run behind the caption.
                caption
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 24)
                    .padding(.bottom, 6)
            }
        }
        .sensoryFeedback(.selection, trigger: model.centreID) { old, new in old != nil && new != nil }
        .onAppear {
            model = CoverFlowModel(albumIDs: albums.map(\.id), centreID: position)
            model.centreID = model.centreIndex.flatMap { CoverFlowModel.listPosition(forCentreIndex: $0, in: model.albumIDs) }
        }
        #if DEBUG
        .task {
            // Screenshot and recording aids, launch-argument only.
            guard CoverFlowFixtures.isEnabled else { return }
            if CoverFlowFixtures.has("-GroovenetCoverFlowAutoplay") {
                try? await Task.sleep(for: .seconds(2))
                for _ in 0..<12 {
                    if let i = model.centreIndex, i + 1 < albums.count {
                        withAnimation(.smooth(duration: 0.5)) { model.centreChanged(to: albums[i + 1].id) }
                    }
                    try? await Task.sleep(for: .milliseconds(900))
                }
            }
            if CoverFlowFixtures.has("-GroovenetCoverFlowFlipped"), let id = model.centreID {
                try? await Task.sleep(for: .seconds(1))
                if let album = albums.first(where: { $0.id == id }) {
                    tap(album)
                }
            }
        }
        #endif
        .onChange(of: albums.map(\.id)) { _, ids in
            model.update(albumIDs: ids)
            if model.isNearEnd() { loadMore() }
        }
        .onChange(of: model.centreID) { _, id in
            if position != id { position = id }
            if model.isNearEnd() { loadMore() }
        }
    }

    /// The scroll binding; writes go through the model so a flipped cover turns back.
    private var scrollBinding: Binding<String?> {
        Binding(
            get: { model.centreID },
            set: { if let id = $0 { model.centreChanged(to: id) } }
        )
    }

    private var centreAlbum: Album? {
        model.centreIndex.map { albums[min($0, albums.count - 1)] }
    }

    // MARK: Items

    private func item(_ album: Album, index: Int, cover: CGFloat, step: CGFloat, height: CGFloat) -> some View {
        let style = CoverFlowStyle(ownership: album.ownership)
        let flipped = model.isFlipped(album.id)
        let centre = model.centreIndex ?? 0
        return VStack(spacing: 0) {
            CoverFace(
                album: album, coverURL: album.coverArtURL(relativeTo: serverURL), style: style,
                flipped: flipped, motion: motion, size: cover, tracks: tracks[album.id]
            )
            .frame(width: cover, height: cover)
            if !flipped {
                GNCover(url: album.coverArtURL(relativeTo: serverURL), size: .small)
                    .frame(width: cover, height: cover)
                    .overlay {
                        RoundedRectangle(cornerRadius: CoverSize.small.radius, style: .continuous)
                            .fill(Theme.ground.opacity(style.dim))
                    }
                    .scaleEffect(x: 1, y: -1)
                    .frame(height: cover * 0.4, alignment: .top)
                    .clipped()
                    .mask(LinearGradient(colors: [.white.opacity(0.3), .clear], startPoint: .top, endPoint: .bottom))
                    .padding(.top, 2)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .frame(width: step, height: height, alignment: .top)
        .scrollTransition(.interactive, axis: .horizontal) { content, phase in
            let value = phase.value
            return content
                .rotation3DEffect(
                    .degrees(-value * motion.tiltDegrees * min(1, abs(value) * 3)),
                    axis: (0, 1, 0), anchor: value < 0 ? .trailing : .leading, perspective: 0.5
                )
                .scaleEffect(1 - (1 - motion.sideScale) * min(1, abs(value)))
                .offset(x: value == 0 ? 0 : (value < 0 ? -1 : 1) * min(1, abs(value) * 2.5) * cover * 0.22)
        }
        .zIndex(Double(-abs(index - centre)))
        .id(album.id)
        .contentShape(Rectangle())
        .onTapGesture { tap(album) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(album.rowAccessibilityLabel)
        .accessibilityAddTraits(.isButton)
    }

    private func tap(_ album: Album) {
        let animation: Animation = reduceMotion ? .easeInOut(duration: 0.2) : .smooth(duration: 0.45)
        var next = model
        let result = next.tap(album.id)
        withAnimation(animation) { model = next }
        if result == .flipped, tracks[album.id] == nil {
            Task { tracks[album.id] = await loadTracks(album) }
        }
    }

    // MARK: Caption

    @ViewBuilder private var caption: some View {
        if let album = centreAlbum {
            VStack(spacing: 3) {
                Text(album.displayName)
                    .font(.gn(.headline))
                    .lineLimit(1)
                Text(album.displayArtist)
                    .font(.gn(.subheadline))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                HStack(spacing: 8) {
                    if let year = album.originalYear.map(String.init) ?? album.year?.trimmedNonEmpty {
                        Text(year)
                            .font(.gn(.caption)).monospacedDigit()
                            .foregroundStyle(Theme.muted)
                    }
                    if let id = album.physicalIdentifier?.trimmedNonEmpty {
                        GNLibraryID(text: id)
                    }
                    GNOwnershipTag(ownership: album.ownership)
                }
                .lineLimit(1)
            }
            .id(album.id)
            .transition(.opacity)
            .accessibilityHidden(true)
        } else {
            EmptyView()
        }
    }
}

// MARK: Cover face

/// A cover with its tracklist on the back.
private struct CoverFace: View {
    let album: Album
    let coverURL: URL?
    let style: CoverFlowStyle
    let flipped: Bool
    let motion: CoverFlowMotion
    let size: CGFloat
    let tracks: [Track]?

    var body: some View {
        ZStack {
            front
                .opacity(flipped ? 0 : 1)
            back
                .opacity(flipped ? 1 : 0)
                .rotation3DEffect(.degrees(motion.flipsInThreeD ? 180 : 0), axis: (0, 1, 0))
                .allowsHitTesting(flipped)
        }
        .rotation3DEffect(
            .degrees(motion.flipsInThreeD && flipped ? 180 : 0), axis: (0, 1, 0), perspective: 0.6
        )
    }

    private var front: some View {
        GNCover(url: coverURL, size: .small)
            .overlay { scrim }
    }

    private var scrim: some View {
        RoundedRectangle(cornerRadius: CoverSize.small.radius, style: .continuous)
            .fill(Theme.ground.opacity(style.dim))
    }

    private var back: some View {
        let shape = RoundedRectangle(cornerRadius: CoverSize.small.radius, style: .continuous)
        return VStack(alignment: .leading, spacing: 0) {
            Group {
                if let tracks {
                    if tracks.isEmpty {
                        Text("No tracks found.")
                            .font(.gn(.caption))
                            .foregroundStyle(Theme.muted)
                    } else {
                        trackList(tracks)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

            NavigationLink(value: album) {
                Label("Open album", systemImage: "chevron.right")
                    .labelStyle(.titleAndIcon)
                    .font(.gn(.footnote, weight: .semibold))
                    .foregroundStyle(Theme.accentContrast)
                    .frame(maxWidth: .infinity, minHeight: 32)
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.accent)
        }
        .padding(10)
        .background(Theme.surface, in: shape)
        .overlay(shape.strokeBorder(Theme.separator, lineWidth: Theme.Stroke.hairline))
    }

    private func trackList(_ tracks: [Track]) -> some View {
        let sides = AlbumSides.group(tracks, position: \.displayPosition)
        let headers = AlbumSides.hasSides(sides)
        return ScrollView {
            VStack(alignment: .leading, spacing: 3) {
                ForEach(Array(sides.enumerated()), id: \.offset) { sideIndex, side in
                    if headers {
                        Text(side.label)
                            .font(.gn(.caption2, weight: .semibold))
                            .foregroundStyle(Theme.muted)
                            .padding(.top, sideIndex == 0 ? 0 : 4)
                    }
                    ForEach(Array(side.items.enumerated()), id: \.element.id) { index, track in
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(headers ? (track.displayPosition ?? "") : "\(index + 1)")
                                .font(.gn(.caption2)).monospacedDigit()
                                .foregroundStyle(Theme.muted)
                                .frame(width: 22, alignment: .leading)
                            Text(track.displayTitle)
                                .font(.gn(.caption))
                                .lineLimit(1)
                            Spacer(minLength: 2)
                            if let duration = track.displayDuration {
                                Text(duration)
                                    .font(.gn(.caption2)).monospacedDigit()
                                    .foregroundStyle(Theme.muted)
                            }
                        }
                    }
                }
            }
        }
        .scrollIndicators(.hidden)
    }
}
