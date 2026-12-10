import GroovenetAPI
import SwiftUI

/// Home: the library at a glance. Every section loads and fails on its own.
struct HomeView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        NavigationStack {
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
            .miniPlayerSpacer()
        }
    }
}

private struct HomeNotice: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.gnMono(.footnote))
            .foregroundStyle(Theme.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
    }
}

private struct HomeContent: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var offlinePlaylists: OfflinePlaylistStore
    @Environment(\.openPlaylists) private var openPlaylists
    @StateObject private var model: HomeModel
    private let friendID: Int

    init(client: APIClient, friendID: Int) {
        self.friendID = friendID
        _model = StateObject(wrappedValue: HomeModel(client: client, friendID: friendID))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let counts = model.summary.value?.counts {
                    Text(HomeFormat.counts(counts))
                        .font(.gnMono(.footnote))
                        .foregroundStyle(Theme.muted)
                }
                if model.summary.value?.counts.albums == 0 {
                    // The same one-line empty state as the web: nothing else would ever fill.
                    HomeNotice(text: "Your library is empty. Import it from Discogs in the web app.")
                } else {
                    arrivals
                    monthCard
                    playlists
                }
            }
            .padding()
        }
        .refreshable { await model.load() }
        .task { await model.load() }
        .navigationDestination(for: Album.self) { AlbumDetailView(album: $0) }
        .navigationDestination(for: Playlist.self) { PlaylistDetailView(playlist: $0) }
    }

    // MARK: New arrivals

    @ViewBuilder private var arrivals: some View {
        VStack(alignment: .leading, spacing: 12) {
            GNSectionLabel(title: "New arrivals")
            switch model.summary {
            case .loading:
                SectionPlaceholder(height: 190)
            case let .failed(message):
                SectionError(section: "new arrivals", message: message)
            case let .loaded(home):
                if home.newArrivals.items.isEmpty {
                    HomeNotice(text: "Nothing new in the last \(home.newArrivals.windowDays) days.")
                        .padding(0)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(alignment: .top, spacing: 14) {
                            ForEach(home.newArrivals.items) { item in
                                NavigationLink(value: album(for: item)) {
                                    ArrivalTile(item: item, coverURL: album(for: item).coverArtURL(relativeTo: appState.normalizedServerURL))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.trailing, 6)
                        .padding(.bottom, 6)
                    }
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
            // The app has no recap screen, so the header carries no link.
            GNSectionLabel(title: "This month")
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
                            if index > 0 { Divider().overlay(Theme.border) }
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
        VStack(alignment: .leading, spacing: 4) {
            GNCover(url: coverURL, size: .small)
                .frame(width: 140, height: 140)
            Text(item.title)
                .font(.gn(.subheadline, weight: .semibold))
                .lineLimit(1)
            Text(item.artist)
                .font(.gn(.caption))
                .foregroundStyle(Theme.muted)
                .lineLimit(1)
            HStack(spacing: 6) {
                Text(HomeFormat.plays(item.playCount))
                    .font(.gnMono(.caption2, weight: .semibold))
                    .lineLimit(1)
                if item.isUnrated {
                    GNTag(text: "Unrated")
                }
            }
        }
        .frame(width: 140, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct MonthStats: View {
    let title: String
    let stats: SpinRecapStats

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.gnMono(.caption, weight: .semibold))
                .foregroundStyle(Theme.muted)
            LazyVGrid(columns: [GridItem(.flexible(), alignment: .leading), GridItem(.flexible(), alignment: .leading)], spacing: 14) {
                stat("Spins", "\(Int(stats.spins.value))")
                stat("Hours", HomeFormat.hours(stats.hours.value, knownShare: stats.hoursKnownShare))
                stat("Records pulled", "\(Int(stats.recordsPulled.value))")
                stat("New to rotation", "\(Int(stats.newToRotation.value))")
            }
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .gnCard()
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label.uppercased())
                .font(.gnMono(.caption2))
                .foregroundStyle(Theme.muted)
            Text(value)
                .font(.gnMono(.title2, weight: .semibold))
        }
        .accessibilityElement(children: .combine)
    }
}

private struct PlaylistRowView: View {
    let playlist: HomeResponse.RecentPlaylist
    let isOffline: Bool

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(playlist.name)
                    .font(.gn(.headline))
                    .lineLimit(1)
                Text("\(HomeFormat.tracks(playlist.trackCount)) · \(HomeFormat.duration(seconds: playlist.durationSeconds, knownShare: playlist.durationKnownShare))")
                    .font(.gnMono(.caption))
                    .foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 0)
            if isOffline {
                GNTag(text: "Offline", status: .success, systemImage: "arrow.down.circle.fill")
            }
            Image(systemName: "chevron.right")
                .font(.caption)
                .foregroundStyle(Theme.muted)
        }
        .padding(.horizontal)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}

private struct SectionPlaceholder: View {
    let height: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous)
            .fill(Theme.surface)
            .frame(height: height)
            .accessibilityHidden(true)
    }
}

private struct SectionError: View {
    let section: String
    let message: String

    var body: some View {
        Text("Couldn’t load \(section) · \(message)")
            .font(.gnMono(.footnote))
            .foregroundStyle(Theme.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isStaticText)
    }
}
