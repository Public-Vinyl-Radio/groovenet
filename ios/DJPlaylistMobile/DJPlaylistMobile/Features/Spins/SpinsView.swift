import GroovenetAPI
import SwiftUI

/// Where Home's "This month ›" and the `groovenet://spins` link (#1506) lead.
struct SpinsRoute: Hashable {
    var month: String?
    /// nil is the app's current library.
    var friendID: Int?
}

/// The Spins screen (#1505): the phone web's `/spins`, in the iOS-native style.
struct SpinsView: View {
    @EnvironmentObject private var appState: AppState
    @StateObject private var model: SpinsModel
    @State private var selectedKey: SpinSheetKey?
    @State private var expanded: Set<String> = []
    @State private var pushedAlbum: Album?
    @State private var pushedTrack: Track?
    private let client: APIClient
    private let friendID: Int

    init(client: APIClient, friendID: Int, month: String? = nil) {
        self.client = client
        self.friendID = friendID
        _model = StateObject(wrappedValue: SpinsModel(
            service: PlaylistService(client: client), friendID: friendID, month: month
        ))
    }

    var body: some View {
        let days = model.days
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 20, pinnedViews: []) {
                SpinRecapCard(model: model)
                sourcePicker
                logContent(days)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .padding(.bottom, 24)
        }
        .background(Theme.ground)
        .navigationTitle("Spins")
        .toolbarTitleDisplayMode(.inlineLarge)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { monthSwitcher } }
        .refreshable { await model.load() }
        .task { await model.load() }
        .sheet(item: $selectedKey) { key in
            if let selection = SpinSelection.find(key: key.value, in: days) {
                SpinDetailSheet(
                    selection: selection, model: model, client: client, friendID: friendID,
                    select: { selectedKey = SpinSheetKey(value: $0) },
                    openTrack: { openTrack($0) },
                    openAlbum: { openAlbum($0) },
                    close: { selectedKey = nil }
                )
                .presentationDetents([.medium, .large])
            }
        }
        .navigationDestination(item: $pushedAlbum) { AlbumDetailView(album: $0) }
        .navigationDestination(item: $pushedTrack) { TrackDetailView(track: $0) }
    }

    // MARK: Toolbar

    private var monthSwitcher: some View {
        HStack(spacing: 2) {
            Button { Task { await model.shift(by: -1) } } label: { Image(systemName: "chevron.left") }
                .accessibilityLabel("Previous month")
            Text(SpinLog.monthLabel(model.month, short: true))
                .font(.gn(.footnote, weight: .semibold)).monospacedDigit()
                .monospacedDigit()
                .accessibilityLabel(SpinLog.monthLabel(model.month).capitalized)
            Button { Task { await model.shift(by: 1) } } label: { Image(systemName: "chevron.right") }
                .disabled(!model.canGoForward)
                .accessibilityLabel("Next month")
        }
    }

    // MARK: Filter

    private var sourcePicker: some View {
        Picker("Source", selection: Binding(
            get: { model.source },
            set: { next in Task { await model.select(source: next) } }
        )) {
            ForEach(SpinSourceFilter.allCases) { Text($0.title).tag($0) }
        }
        .pickerStyle(.segmented)
    }

    // MARK: Log

    @ViewBuilder private func logContent(_ days: [ListeningLogDay]) -> some View {
        switch model.logState {
        case .loading where model.entries.isEmpty:
            ProgressView().frame(maxWidth: .infinity, minHeight: 96)
        case let .failed(message):
            VStack(spacing: 8) {
                Text("Couldn’t load spins · \(message)")
                    .font(.gn(.footnote)).monospacedDigit()
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                Button("Try again") { Task { await model.loadLog() } }
                    .buttonStyle(.bordered)
            }
            .frame(maxWidth: .infinity, minHeight: 96)
        default:
            if model.isEmpty {
                emptyState
            } else {
                ForEach(days) { day in dayView(day) }
                footer
            }
        }
    }

    private var emptyState: some View {
        ContentUnavailableView {
            Label(SpinLog.emptyTitle(month: model.month, medium: model.source.medium), systemImage: "opticaldisc")
        } description: {
            Text("Log a spin from an album page, or pick another month.")
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var footer: some View {
        if let message = model.moreError {
            VStack(spacing: 8) {
                Text("Couldn’t load older days · \(message)")
                    .font(.gn(.footnote)).monospacedDigit()
                    .foregroundStyle(Theme.muted)
                Button("Try again") { Task { await model.loadMore() } }.buttonStyle(.bordered)
            }
            .frame(maxWidth: .infinity)
        } else if model.hasMore {
            HStack(spacing: 8) {
                ProgressView()
                Text("Loading older days…").font(.gn(.caption)).monospacedDigit().foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity)
            .onAppear { Task { await model.loadMore() } }
        } else {
            Text("Start of \(SpinLog.monthName(model.month).capitalized)")
                .font(.gn(.caption)).monospacedDigit()
                .foregroundStyle(Theme.muted)
                .frame(maxWidth: .infinity)
        }
    }

    private func dayView(_ day: ListeningLogDay) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(day.label).font(.gn(.title3, weight: .semibold))
                    Text(day.date).font(.gn(.caption)).monospacedDigit().foregroundStyle(Theme.muted)
                    Spacer(minLength: 8)
                    Text(SpinLog.countLine(spins: day.spinCount, records: day.recordCount))
                        .font(.gn(.caption2)).monospacedDigit()
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            ForEach(day.sessions) { session in sessionCard(session) }
        }
    }

    private func sessionCard(_ session: ListeningSession) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Session · \(SpinLog.timeRange(session.start, session.end, timeZone: model.timeZone))")
                    .font(.gn(.caption, weight: .semibold)).monospacedDigit()
                Text("\(SpinLog.countLine(spins: session.plays.count, records: session.recordCount)) · \(session.medium.label)")
                    .font(.gn(.caption2)).monospacedDigit()
                    .foregroundStyle(Theme.muted)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            ForEach(session.records) { group in
                Divider().padding(.leading, 12)
                recordRows(group)
            }
        }
        .gnCard()
    }

    @ViewBuilder private func recordRows(_ group: SpinRecordGroup) -> some View {
        if group.plays.count == 1, let play = group.plays.first {
            trackRow(play, indent: false)
        } else {
            let isOpen = expanded.contains(group.key)
            Button {
                withAnimation(.snappy) {
                    if isOpen { expanded.remove(group.key) } else { expanded.insert(group.key) }
                }
            } label: {
                HStack(spacing: 12) {
                    cover(group.thumbnail)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(group.record ?? "Unknown record").font(.gn(.callout, weight: .semibold)).lineLimit(1)
                        Text(group.artist ?? "Unknown artist").font(.gn(.footnote)).foregroundStyle(Theme.muted).lineLimit(1)
                        Text(groupMeta(group))
                            .font(.gn(.caption2)).monospacedDigit()
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Theme.muted)
                        .rotationEffect(.degrees(isOpen ? 90 : 0))
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(isOpen ? "Expanded" : "Collapsed")
            if isOpen {
                ForEach(group.plays) { play in
                    Divider().padding(.leading, 68)
                    trackRow(play, indent: true)
                }
            }
        }
    }

    /// "A1–A3 · 3 TRACKS · 7:28 PM–7:38 PM".
    private func groupMeta(_ group: SpinRecordGroup) -> String {
        let end = group.plays.first?.playedAt ?? .distantPast
        let start = group.plays.last?.playedAt ?? end
        return [
            SpinLog.positionRange(group.plays),
            "\(group.plays.count) TRACKS",
            SpinLog.timeRange(start, end, timeZone: model.timeZone),
        ].compactMap { $0 }.joined(separator: " · ")
    }

    private func trackRow(_ play: SpinPlay, indent: Bool) -> some View {
        Button { selectedKey = SpinSheetKey(value: play.key) } label: {
            HStack(spacing: 12) {
                if !indent { cover(play.thumbnail) } else { Color.clear.frame(width: 44, height: 1) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(play.title).font(.gn(.callout, weight: .semibold)).lineLimit(1)
                    if !indent || play.artist != nil {
                        Text(play.artist ?? "Unknown artist").font(.gn(.footnote)).foregroundStyle(Theme.muted).lineLimit(1)
                    }
                    Text([play.position, SpinLog.clockTime(play.playedAt, timeZone: model.timeZone)]
                        .compactMap { $0 }.joined(separator: " · "))
                        .font(.gn(.caption2)).monospacedDigit()
                        .foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 0)
                GNTag(text: play.medium.rawValue)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func cover(_ thumbnail: String?) -> some View {
        GNCover(url: coverURL(thumbnail))
            .frame(width: 44, height: 44)
    }

    private func coverURL(_ thumbnail: String?) -> URL? {
        SpinCover.url(thumbnail, serverURL: appState.normalizedServerURL)
    }

    // MARK: Navigation out of the sheet

    private func openAlbum(_ play: SpinPlay) {
        selectedKey = nil
        pushedAlbum = SpinCover.album(for: play)
    }

    private func openTrack(_ play: SpinPlay) {
        guard let trackID = play.trackID else { return }
        selectedKey = nil
        Task {
            let service = PlaylistService(client: client)
            pushedTrack = try? await service.fetchTrackDetail(trackID: trackID, friendID: play.friendID)
        }
    }
}

struct SpinSheetKey: Identifiable, Hashable {
    let value: String
    var id: String { value }
}

/// A play found in the loaded log, with where it sits in its session.
struct SpinSelection {
    let play: SpinPlay
    let session: ListeningSession
    /// The play's index in `session.plays`, which are newest first.
    let index: Int

    static func find(key: String, in days: [ListeningLogDay]) -> SpinSelection? {
        for day in days {
            for session in day.sessions {
                if let index = session.plays.firstIndex(where: { $0.key == key }) {
                    return SpinSelection(play: session.plays[index], session: session, index: index)
                }
            }
        }
        return nil
    }

    /// The play just before this one, or nil for the session's first.
    var before: SpinPlay? { session.plays.indices.contains(index + 1) ? session.plays[index + 1] : nil }
    /// The play just after this one, or nil for the session's last.
    var after: SpinPlay? { index > 0 ? session.plays[index - 1] : nil }
}

enum SpinCover {
    static func album(for play: SpinPlay) -> Album {
        Album(
            rawID: nil, releaseID: play.releaseID, friendID: play.friendID,
            artist: play.artist, name: play.record, physicalIdentifier: nil,
            coverURLString: play.thumbnail, year: nil, label: nil, format: nil,
            genres: nil, styles: nil, trackCount: nil, albumRating: nil
        )
    }

    static func url(_ thumbnail: String?, serverURL: URL?) -> URL? {
        Album(
            rawID: nil, releaseID: nil, friendID: nil, artist: nil, name: nil,
            physicalIdentifier: nil, coverURLString: thumbnail, year: nil, label: nil,
            format: nil, genres: nil, styles: nil, trackCount: nil, albumRating: nil
        ).coverArtURL(relativeTo: serverURL)
    }
}
