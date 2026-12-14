import SwiftUI
import UIKit
import WidgetKit

struct SpinsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: SpinsWidgetKind.id, provider: SpinsTimelineProvider()) { entry in
            SpinsWidgetView(entry: entry)
                .widgetURL(SpinsWidgetKind.url)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Spins")
        .description("This month's spins, and the last few records you played.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

extension SpinsWidgetEntry: TimelineEntry {}

struct SpinsTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> SpinsWidgetEntry {
        SpinsWidgetEntry(date: Date(), state: .data(.sample))
    }

    func getSnapshot(in context: Context, completion: @escaping (SpinsWidgetEntry) -> Void) {
        if context.isPreview {
            completion(placeholder(in: context))
            return
        }
        Task { completion(await entry()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SpinsWidgetEntry>) -> Void) {
        Task {
            let entry = await entry()
            completion(Timeline(entries: [entry], policy: .after(SpinsWidgetLoader.live().timelineDate())))
        }
    }

    private func entry() async -> SpinsWidgetEntry {
        let loader = SpinsWidgetLoader.live()
        return SpinsWidgetEntry(date: loader.now(), state: await loader.load())
    }
}

extension SpinsWidgetLoader {
    /// The loader the widget runs with: the shared settings, and covers shrunk to fit a widget.
    static func live() -> SpinsWidgetLoader {
        var loader = SpinsWidgetLoader()
        loader.fetchCover = { url in
            guard let (data, _) = try? await URLSession.shared.data(from: url),
                  let image = UIImage(data: data) else { return nil }
            let side: CGFloat = 120
            let scale = min(1, side / max(image.size.width, image.size.height))
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let renderer = UIGraphicsImageRenderer(size: size)
            return renderer.jpegData(withCompressionQuality: 0.8) { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        }
        return loader
    }
}

// MARK: Views

struct SpinsWidgetView: View {
    let entry: SpinsWidgetEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch entry.state {
        case let .data(snapshot):
            content(snapshot, staleSince: nil)
        case let .stale(snapshot):
            content(snapshot, staleSince: snapshot.fetchedAt)
        case let .empty(month):
            message("No spins yet this month", detail: SpinLog.monthName(month).capitalized, symbol: "opticaldisc")
        case let .offline(lastGood):
            message("Can't reach Groovenet", detail: lastGood.map { "Last updated \($0.formatted(date: .omitted, time: .shortened))" }, symbol: "wifi.slash")
        case .notConfigured:
            message("Open Groovenet to get started", detail: nil, symbol: "opticaldisc")
        }
    }

    @ViewBuilder
    private func content(_ snapshot: SpinsWidgetSnapshot, staleSince: Date?) -> some View {
        if family == .systemMedium {
            HStack(alignment: .top, spacing: 16) {
                stats(snapshot, staleSince: staleSince)
                    .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(snapshot.latest.prefix(3)) { SpinRow(spin: $0) }
                    if snapshot.latest.isEmpty { Spacer(minLength: 0) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            stats(snapshot, staleSince: staleSince)
        }
    }

    private func stats(_ snapshot: SpinsWidgetSnapshot, staleSince: Date?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Spins this month")
                .font(.gn(.caption, weight: .semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text("\(snapshot.spins)")
                .font(.gn(.largeTitle, weight: .semibold))
                .minimumScaleFactor(0.6)
                .lineLimit(1)
            Text("\(snapshot.hours) hrs")
                .font(.gn(.subheadline))
                .lineLimit(1)
            Text(SpinLog.monthName(snapshot.month).capitalized)
                .font(.gn(.subheadline))
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
            if let staleSince {
                Label("Updated \(staleSince.formatted(date: .omitted, time: .shortened))", systemImage: "wifi.slash")
                    .font(.gn(.caption2))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
        }
    }

    private func message(_ title: String, detail: String?, symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: symbol).font(.title2).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            Text(title).font(.gn(.headline)).lineLimit(2).minimumScaleFactor(0.8)
            if let detail {
                Text(detail).font(.gn(.caption)).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

private struct SpinRow: View {
    let spin: SpinsWidgetSnapshot.Spin

    var body: some View {
        HStack(spacing: 8) {
            cover
                .frame(width: 32, height: 32)
                .clipShape(RoundedRectangle(cornerRadius: 5))
            VStack(alignment: .leading, spacing: 0) {
                Text(spin.title).font(.gn(.caption, weight: .semibold)).lineLimit(1)
                Text([spin.artist].compactMap { $0 }.joined())
                    .font(.gn(.caption2)).foregroundStyle(.secondary).lineLimit(1)
                Text(spin.playedAt, format: .relative(presentation: .named, unitsStyle: .abbreviated))
                    .font(.gn(.caption2)).foregroundStyle(.secondary).lineLimit(1)
            }
        }
    }

    @ViewBuilder
    private var cover: some View {
        if let data = spin.cover, let image = UIImage(data: data) {
            Image(uiImage: image).resizable().scaledToFill()
        } else {
            Rectangle().fill(.quaternary).overlay { Image(systemName: "opticaldisc").foregroundStyle(.secondary) }
        }
    }
}
