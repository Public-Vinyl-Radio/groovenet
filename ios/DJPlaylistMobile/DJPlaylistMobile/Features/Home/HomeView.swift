import GroovenetAPI
import SwiftUI
import UIKit

/// Home: the library at a glance. Every section loads and fails on its own.
struct HomeView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var router: DeepLinkRouter

    var body: some View {
        NavigationStack(path: router.binding(for: .home)) {
            Group {
                if let client = appState.normalizedServerURL.map({ APIClient(serverURL: $0) }),
                   let friendID = appState.defaultFriendID {
                    HomeContent(client: client, friendID: friendID)
                        .id("\(client.baseURL.absoluteString)#\(friendID)")
                } else {
                    HomeNotice(text: "Choose a library in Settings to see Home.")
                }
            }
            .background(Theme.ground)
            .navigationTitle("Home")
            .settingsAvatar()
            .linkedDestinations()
        }
    }
}

private struct HomeNotice: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.gn(.footnote))
            .foregroundStyle(Theme.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
    }
}

private struct HomeContent: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var offlinePlaylists: OfflinePlaylistStore
    @Environment(\.openPlaylists) private var openPlaylists
    @Environment(\.openAlbums) private var openAlbums
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var model: HomeModel
    @State private var playing: PlayingElsewhereModel
    private let friendID: Int
    private let client: APIClient
    private static let margin: CGFloat = 16

    init(client: APIClient, friendID: Int) {
        self.friendID = friendID
        self.client = client
        _model = StateObject(wrappedValue: HomeModel(client: client, friendID: friendID))
        _playing = State(initialValue: PlayingElsewhereModel.live(client: client))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                PlayingElsewhereSection(model: playing)
                if let counts = model.summary.value?.counts {
                    Text(HomeFormat.counts(counts))
                        .font(.gn(.footnote))
                        .monospacedDigit()
                        .foregroundStyle(Theme.muted)
                        .padding(.top, -16)
                }
                if model.summary.value?.counts.albums == 0 {
                    // The same one-line empty state as the web: nothing else would ever fill.
                    HomeNotice(text: "Your library is empty. Import it from Discogs in the web app.")
                } else {
                    picksRow
                    arrivals
                    monthCard
                    playlists
                }
            }
            .padding(.vertical)
            .padding(.horizontal, Self.margin)
        }
        .refreshable { await model.load() }
        .task { await model.load() }
        .onAppear {
            playing.isEligible = appState.tokenAppliesToCurrentServer && !appState.needsRepair
            playing.isForeground = scenePhase == .active
            playing.isVisible = true
        }
        .onDisappear { playing.isVisible = false }
        .onChange(of: scenePhase) { _, phase in playing.isForeground = phase == .active }
        .onChange(of: appState.tokenAppliesToCurrentServer) { _, applies in
            playing.isEligible = applies && !appState.needsRepair
        }
        .onChange(of: appState.needsRepair) { _, repair in
            playing.isEligible = appState.tokenAppliesToCurrentServer && !repair
        }
        .navigationDestination(for: Album.self) { AlbumDetailView(album: $0) }
        .navigationDestination(for: Playlist.self) { PlaylistDetailView(playlist: $0) }
        .navigationDestination(for: SpinsRoute.self) { SpinsView(client: client, friendID: $0.friendID ?? friendID, month: $0.month) }
    }

    // MARK: Today's picks

    /// A way in to the daily picks (#1644) besides the banner. The screen says what is there.
    private var picksRow: some View {
        NavigationLink(value: PicksRoute()) {
            HStack(spacing: 3) {
                Text("Today’s picks")
                    .font(.gn(.title3, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.muted)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isHeader)
        .accessibilityHint("Opens three records to play")
    }

    // MARK: New arrivals

    @ViewBuilder private var arrivals: some View {
        VStack(alignment: .leading, spacing: 12) {
            GNSectionLabel(title: "New arrivals", allAction: openAlbums)
            switch model.summary {
            case .loading:
                SectionPlaceholder(height: 250)
            case let .failed(message):
                SectionError(section: "new arrivals", message: message)
            case let .loaded(home):
                if home.newArrivals.items.isEmpty {
                    HomeNotice(text: "Nothing new in the last \(home.newArrivals.windowDays) days.")
                        .padding(0)
                } else {
                    // Bleeds to the screen edges; the first card still lines up with the margin.
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(alignment: .top, spacing: 14) {
                            ForEach(home.newArrivals.items) { item in
                                NavigationLink(value: album(for: item)) {
                                    ArrivalTile(item: item, coverURL: album(for: item).coverArtURL(relativeTo: appState.normalizedServerURL))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .scrollTargetLayout()
                    }
                    .contentMargins(.horizontal, Self.margin, for: .scrollContent)
                    .scrollTargetBehavior(.viewAligned)
                    .padding(.horizontal, -Self.margin)
                }
            }
        }
    }

    private func album(for item: HomeResponse.Arrival) -> Album {
        Album(
            rawID: nil,
            releaseID: item.releaseID,
            friendID: friendID,
            artist: item.artist,
            name: item.title,
            physicalIdentifier: nil,
            coverURLString: item.thumbnail,
            year: nil,
            label: nil,
            format: nil,
            genres: nil,
            styles: nil,
            trackCount: nil,
            albumRating: item.albumRating.map(Double.init)
        )
    }

    // MARK: This month

    @ViewBuilder private var monthCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            NavigationLink(value: SpinsRoute()) {
                HStack(spacing: 3) {
                    Text("This month")
                        .font(.gn(.title3, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.muted)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)
            .accessibilityHint("Opens Spins")
            Group {
                switch model.month {
                case .loading:
                    SectionPlaceholder(height: 120)
                case let .failed(message):
                    SectionError(section: "the recap", message: message)
                case let .loaded(stats):
                    MonthStats(title: model.monthTitle, stats: stats)
                }
            }
        }
    }

    // MARK: Playlists & sets

    @ViewBuilder private var playlists: some View {
        VStack(alignment: .leading, spacing: 12) {
            GNSectionLabel(title: "Playlists & sets", allAction: openPlaylists)
            switch model.summary {
            case .loading:
                SectionPlaceholder(height: 160)
            case let .failed(message):
                SectionError(section: "playlists", message: message)
            case let .loaded(home):
                if home.playlists.recent.isEmpty {
                    HomeNotice(text: "No playlists yet. Build one from Tracks.").padding(0)
                } else {
                    VStack(spacing: 0) {
                        let saved = offlinePlaylists.savedPlaylists(serverURL: appState.normalizedServerURL)
                        ForEach(Array(home.playlists.recent.enumerated()), id: \.element.id) { index, playlist in
                            if index > 0 { Divider().padding(.leading, 12) }
                            NavigationLink(value: Playlist(id: playlist.id, name: playlist.name, createdAt: playlist.createdAt)) {
                                PlaylistRowView(playlist: playlist, isOffline: saved.contains { $0.id == playlist.id })
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .gnCard()
                }
            }
        }
    }
}

// MARK: Pieces

private struct ArrivalTile: View {
    let item: HomeResponse.Arrival
    let coverURL: URL?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Color.clear
                .frame(width: 144, height: 144)
                .overlay { ArrivalCover(url: coverURL) }
                .clipped()
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title)
                    .font(.gn(.footnote, weight: .semibold))
                    .lineLimit(1)
                Text(item.artist)
                    .font(.gn(.caption))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                HStack(spacing: 6) {
                    Text(HomeFormat.plays(item.playCount))
                        .font(.gn(.caption, weight: .semibold))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Spacer(minLength: 0)
                }
                .padding(.top, 6)
            }
            .padding(8)
        }
        .frame(width: 148, alignment: .leading)
        .gnCard(radius: Theme.Radius.button)
        .accessibilityElement(children: .combine)
    }
}

private struct ArrivalCover: View {
    let url: URL?

    var body: some View {
        AsyncImage(url: url) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            ZStack {
                Theme.accentSubtle
                Image(systemName: "opticaldisc").foregroundStyle(Theme.muted)
            }
        }
    }
}

private struct MonthStats: View {
    @Environment(\.displayScale) private var displayScale
    let title: String
    let stats: SpinRecapStats

    var body: some View {
        VStack(spacing: 0) {
            Text(title)
                .font(.gn(.footnote, weight: .semibold))
                .foregroundStyle(Theme.ground)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.horizontal, 12)
                .background { Rectangle().fill(Theme.ink) } // flat bottom edge: only the card clip rounds the top corners
                .accessibilityAddTraits(.isHeader)
            Grid(horizontalSpacing: 0, verticalSpacing: 0) {
                GridRow {
                    stat("Spins", "\(Int(stats.spins.value))")
                    stat("Hours", HomeFormat.hours(stats.hours.value, knownShare: stats.hoursKnownShare)).overlay(alignment: .leading) { rule(vertical: true) }
                }
                Divider()
                GridRow {
                    stat("Records pulled", "\(Int(stats.recordsPulled.value))")
                    stat("New to rotation", "\(Int(stats.newToRotation.value))").overlay(alignment: .leading) { rule(vertical: true) }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .gnCard()
    }

    private func rule(vertical: Bool) -> some View {
        Rectangle().fill(Theme.separator).frame(width: 1 / displayScale)
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.gn(.caption))
                .foregroundStyle(Theme.muted)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Text(value)
                .font(.gn(.title2, weight: .bold))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct PlaylistRowView: View {
    let playlist: HomeResponse.RecentPlaylist
    let isOffline: Bool

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(playlist.name)
                    .font(.gn(.callout, weight: .semibold))
                    .lineLimit(1)
                Text("\(HomeFormat.tracks(playlist.trackCount)) · \(HomeFormat.duration(seconds: playlist.durationSeconds, knownShare: playlist.durationKnownShare))")
                    .font(.gn(.caption))
                    .monospacedDigit()
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            if isOffline {
                Image(systemName: "arrow.down.circle")
                    .foregroundStyle(Theme.accentForeground)
                    .accessibilityLabel("Available offline")
            }
            Image(systemName: "chevron.right")
                .font(.caption.weight(.bold))
                .foregroundStyle(Theme.muted)
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 64)
        .contentShape(Rectangle())
    }
}

struct SectionPlaceholder: View {
    let height: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
            .fill(Theme.surface)
            .frame(height: height)
            .accessibilityHidden(true)
    }
}

struct SectionError: View {
    let section: String
    let message: String

    var body: some View {
        Text("Couldn’t load \(section) · \(message)")
            .font(.gn(.footnote))
            .foregroundStyle(Theme.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isStaticText)
    }
}
