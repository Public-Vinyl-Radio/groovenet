import GroovenetAPI
import SwiftUI

/// The month at a glance: four stats, the vinyl/digital split and the genre mix.
/// The web equivalent is `SpinRecapStrip`; "Full recap" waits for the recap screen.
struct SpinRecapCard: View {
    @ObservedObject var model: SpinsModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(model.recapTitle)
                .font(.gn(.footnote, weight: .semibold))
                .foregroundStyle(Theme.muted)
                .padding(12)
                .accessibilityAddTraits(.isHeader)
            switch model.recap {
            case .loading:
                SectionPlaceholder(height: 220).opacity(0.5)
            case let .failed(message):
                SectionError(section: "the recap", message: message).padding(12)
            case let .loaded(recap):
                content(recap)
            }
        }
        .gnCard()
    }

    private func content(_ recap: SpinRecap) -> some View {
        let stats = recap.stats
        return VStack(alignment: .leading, spacing: 0) {
            Grid(horizontalSpacing: 0, verticalSpacing: 0) {
                GridRow {
                    stat("Spins", "\(Int(stats.spins.value))")
                    stat("Hours", HomeFormat.hours(stats.hours.value, knownShare: stats.hoursKnownShare))
                }
                GridRow {
                    stat("Records pulled", "\(Int(stats.recordsPulled.value))")
                    stat("New to rotation", "\(Int(stats.newToRotation.value))")
                }
            }
            Divider()
            VStack(alignment: .leading, spacing: 6) {
                label("Vinyl / digital")
                SplitBar(vinyl: recap.split.vinyl, digital: recap.split.digital)
                Text("VINYL \(recap.split.vinyl) · DIGITAL \(recap.split.digital)")
                    .font(.gnMono(.caption2)).foregroundStyle(Theme.muted)
            }
            .padding(12)
            Divider()
            VStack(alignment: .leading, spacing: 6) {
                label("Genre mix")
                if recap.genres.isEmpty {
                    Text("No genres yet.").font(.gn(.footnote)).foregroundStyle(Theme.muted)
                } else {
                    GenreBar(genres: recap.genres)
                    Text(SpinLog.summarizeGenres(recap.genres.map(\.name)))
                        .font(.gnMono(.caption2)).foregroundStyle(Theme.muted)
                }
            }
            .padding(12)
        }
    }

    private func label(_ text: String) -> some View {
        Text(text.uppercased()).font(.gnMono(.caption2)).tracking(0.8).foregroundStyle(Theme.muted)
    }

    private func stat(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title.uppercased())
                .font(.gnMono(.caption2)).tracking(0.8).foregroundStyle(Theme.muted)
                .lineLimit(1).minimumScaleFactor(0.8)
            Text(value).font(.gnMono(.title2, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.6)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct SplitBar: View {
    let vinyl: Int
    let digital: Int

    var body: some View {
        let total = max(vinyl + digital, 1)
        GeometryReader { proxy in
            HStack(spacing: 1) {
                if vinyl > 0 {
                    Rectangle().fill(Theme.ink).frame(width: proxy.size.width * CGFloat(vinyl) / CGFloat(total))
                }
                if digital > 0 {
                    Rectangle().fill(Theme.accentEmphasized)
                }
            }
            .background(Theme.accentSubtle)
        }
        .frame(height: 10)
        .clipShape(Capsule())
        .accessibilityElement()
        .accessibilityLabel("Vinyl \(vinyl) spins, digital \(digital) spins")
    }
}

private struct GenreBar: View {
    let genres: [SpinRecap.Genre]

    var body: some View {
        GeometryReader { proxy in
            HStack(spacing: 1) {
                ForEach(Array(genres.enumerated()), id: \.offset) { index, genre in
                    Rectangle()
                        .fill(Theme.ink.opacity(max(0.2, 1 - Double(index) * 0.18)))
                        .frame(width: max(2, proxy.size.width * CGFloat(genre.share)))
                }
            }
        }
        .frame(height: 10)
        .clipShape(Capsule())
        .accessibilityElement()
        .accessibilityLabel(genres.map { "\($0.name) \(Int(($0.share * 100).rounded()))%" }.joined(separator: ", "))
    }
}
