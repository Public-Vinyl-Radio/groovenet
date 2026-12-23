import GroovenetAPI
import SwiftUI

/// Today's picks (#1644): the three records to play, headline first, each with the physical
/// identifier to find it on the shelf. Opened by the daily banner through
/// `groovenet://albums/of-the-day?date=`, or from Home.
struct PicksRouteView: View {
    @EnvironmentObject private var appState: AppState
    let route: PicksRoute

    var body: some View {
        if let url = appState.normalizedServerURL {
            PicksView(client: APIClient(serverURL: url), date: route.date)
                .id("\(url.absoluteString)#\(route.date ?? "today")")
        } else {
            ContentUnavailableView("No Server", systemImage: "server.rack", description: Text("Choose a library in Settings."))
                .background(Theme.ground)
        }
    }
}

struct PicksView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var router: DeepLinkRouter
    @StateObject private var model: PicksModel

    init(client: APIClient, date: String?) {
        _model = StateObject(wrappedValue: PicksModel(client: client, date: date))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                switch model.state {
                case .loading:
                    SectionPlaceholder(height: 260)
                case let .failed(message):
                    VStack(alignment: .leading, spacing: 8) {
                        SectionError(section: "today’s picks", message: message)
                        Button("Try again") { Task { await model.load() } }.buttonStyle(.bordered)
                    }
                case let .loaded(screen):
                    PicksContentView(
                        screen: screen,
                        serverURL: appState.normalizedServerURL,
                        openSettings: { router.showSettings = true },
                        opened: { date, slot in Task { await model.opened(date: date, slot: slot) } }
                    )
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .padding(.bottom, 24)
        }
        .background(Theme.ground)
        .navigationTitle("Today’s picks")
        .toolbarTitleDisplayMode(.inlineLarge)
        .refreshable { await model.load() }
        .task { await model.load() }
    }
}

/// The loaded screen: the shown day's cards, a notice when there is nothing to show, and the
/// last 7 days. Plain inputs, so it renders without a server.
struct PicksContentView: View {
    let screen: PicksScreen
    let serverURL: URL?
    let openSettings: () -> Void
    let opened: (_ date: String, _ slot: Int) -> Void

    var body: some View {
        if let notice = screen.notice { noticeRow(notice) }
        if let day = screen.focus {
            VStack(alignment: .leading, spacing: 12) {
                if !screen.showsToday {
                    Text(PicksFormat.dayTitle(day.date))
                        .font(.gn(.title3, weight: .semibold))
                        .accessibilityAddTraits(.isHeader)
                }
                ForEach(day.cards) { card in
                    PickCardView(card: card, serverURL: serverURL) { opened(day.date, card.slot) }
                }
            }
        }
        if !screen.history.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                GNSectionLabel(title: "Last 7 days")
                VStack(spacing: 0) {
                    ForEach(Array(screen.history.enumerated()), id: \.element.id) { index, day in
                        if index > 0 { Divider().padding(.leading, 12) }
                        HistoryDayView(day: day) { slot in opened(day.date, slot) }
                    }
                }
                .gnCard()
            }
        }
    }

    @ViewBuilder private func noticeRow(_ notice: PicksNotice) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(notice.text)
                .font(.gn(.subheadline))
                .foregroundStyle(Theme.muted)
            if notice == .categoryOff {
                Button("Open notification settings", action: openSettings)
                    .font(.gn(.subheadline, weight: .semibold))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .gnCard()
        .accessibilityElement(children: .combine)
    }
}

/// One card: cover, title and artist, then the ID large enough to read across the room.
/// The whole card opens the album page, where a missing ID can be set.
private struct PickCardView: View {
    let card: PickCard
    let serverURL: URL?
    let onOpen: () -> Void

    var body: some View {
        NavigationLink(value: AlbumRoute(releaseID: card.releaseID, friendID: card.friendID)) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 14) {
                    GNCover(url: coverURL, size: .large)
                        .frame(width: 88, height: 88)
                    VStack(alignment: .leading, spacing: 4) {
                        identifier
                        Text(card.title)
                            .font(.gn(.headline))
                            .foregroundStyle(Theme.ink)
                            .lineLimit(2)
                        Text(card.artist)
                            .font(.gn(.subheadline))
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                        HStack(spacing: 6) {
                            GNTag(text: card.sideChip)
                            if card.isPlayed {
                                GNTag(text: "Played", status: .success, systemImage: "checkmark")
                            }
                        }
                        .padding(.top, 2)
                    }
                    Spacer(minLength: 0)
                }
                Text(card.reason)
                    .font(.gn(.subheadline))
                    .foregroundStyle(Theme.ink)
                    .multilineTextAlignment(.leading)
                if let engine = card.engineLabel {
                    Text(engine)
                        .font(.gn(.caption))
                        .foregroundStyle(Theme.muted)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .gnCard()
        .simultaneousGesture(TapGesture().onEnded(onOpen))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the album")
    }

    @ViewBuilder private var identifier: some View {
        if let id = card.identifier {
            GNLibraryID(text: id, style: .title3)
        } else {
            Text("No ID · add one on the album page")
                .font(.gn(.caption))
                .foregroundStyle(Theme.muted)
        }
    }

    private var coverURL: URL? {
        card.coverURLString.flatMap { ArtworkURL.normalized(from: $0, relativeTo: serverURL) }
    }
}

/// A past day: its date and outcome, then each pick as a line that opens the album.
private struct HistoryDayView: View {
    let day: PicksDay
    let onOpen: (Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(PicksFormat.dayTitle(day.date))
                    .font(.gn(.subheadline, weight: .semibold))
                Spacer(minLength: 8)
                Text(day.playedSummary)
                    .font(.gn(.caption))
                    .foregroundStyle(day.playedCount > 0 ? Theme.Status.success.foreground : Theme.muted)
            }
            ForEach(day.cards) { card in
                NavigationLink(value: AlbumRoute(releaseID: card.releaseID, friendID: card.friendID)) {
                    HStack(spacing: 8) {
                        Image(systemName: card.isPlayed ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(card.isPlayed ? Theme.Status.success.foreground : Theme.muted)
                            .accessibilityHidden(true)
                        Text("\(card.title) · \(card.artist)")
                            .font(.gn(.footnote))
                            .foregroundStyle(Theme.ink)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                        if let id = card.identifier { GNLibraryID(text: id) }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .simultaneousGesture(TapGesture().onEnded { onOpen(card.slot) })
                .accessibilityLabel("\(card.title), \(card.artist)\(card.isPlayed ? ", played" : "")")
            }
        }
        .padding(12)
    }
}

enum PicksFormat {
    /// "Tue, Dec 22" from "2026-12-22", in the user's language.
    static func dayTitle(_ date: String) -> String {
        let parser = DateFormatter()
        parser.calendar = Calendar(identifier: .gregorian)
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = TimeZone(identifier: "UTC")
        parser.dateFormat = "yyyy-MM-dd"
        guard let parsed = parser.date(from: date) else { return date }
        let formatter = DateFormatter()
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.setLocalizedDateFormatFromTemplate("EEEMMMd")
        return formatter.string(from: parsed)
    }
}
