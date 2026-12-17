import GroovenetAPI
import SwiftUI

/// Home's "Playing in Lounge" (#1540): one card per live house player, swipeable when
/// there are several, most recently changed first. Read-only; `trailing` is where #1541
/// puts Join and play/pause.
struct PlayingElsewhereSection: View {
    let model: PlayingElsewhereModel

    var body: some View {
        if model.cards.count == 1, let card = model.cards.first {
            PlayingElsewhereCard<EmptyView>(card: card)
        } else if model.cards.count > 1 {
            TabView {
                ForEach(model.cards) { card in
                    PlayingElsewhereCard<EmptyView>(card: card)
                        .padding(.bottom, 28)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .always))
            .frame(height: PlayingElsewhereCard<EmptyView>.minHeight + 40)
            .accessibilityHint("Swipe for the other players")
        }
    }
}

struct PlayingElsewhereCard<Trailing: View>: View {
    static var minHeight: CGFloat { 120 }

    let card: PlayingElsewhereModel.Card
    private let trailing: Trailing

    init(card: PlayingElsewhereModel.Card, @ViewBuilder trailing: () -> Trailing) {
        self.card = card
        self.trailing = trailing()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "hifispeaker.fill")
                    .foregroundStyle(Theme.accentForeground)
                    .accessibilityHidden(true)
                Text(PlayingElsewhereText.heading(card))
                    .font(.gnMono(.caption, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            HStack(spacing: 12) {
                GNCover(url: card.artworkURL)
                    .frame(width: 56, height: 56)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.title)
                        .font(.gn(.callout, weight: .semibold))
                        .lineLimit(2)
                    Text(card.artist)
                        .font(.gn(.footnote))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                trailing
            }
            if let fraction = card.progress?.fraction {
                ProgressView(value: fraction)
                    .tint(Theme.accent)
                    .accessibilityHidden(true)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, minHeight: Self.minHeight, alignment: .topLeading)
        .gnCard()
        .accessibilityElement(children: .combine)
        .accessibilityLabel(PlayingElsewhereText.spoken(card))
    }
}

extension PlayingElsewhereCard where Trailing == EmptyView {
    init(card: PlayingElsewhereModel.Card) {
        self.init(card: card) { EmptyView() }
    }
}

enum PlayingElsewhereText {
    static func heading(_ card: PlayingElsewhereModel.Card) -> String {
        "PLAYING IN \(card.playerName.uppercased())"
    }

    static func spoken(_ card: PlayingElsewhereModel.Card) -> String {
        let state = card.status == .paused ? "Paused" : "Playing"
        var text = "\(state) in \(card.playerName): \(card.title) by \(card.artist)"
        if let fraction = card.progress?.fraction {
            text += ", \(Int((fraction * 100).rounded())) percent through"
        }
        return text
    }
}
