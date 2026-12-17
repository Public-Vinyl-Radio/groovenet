import GroovenetAPI
import SwiftUI

/// Home's "Playing in Lounge" (#1540): one card per live house player, swipeable when
/// there are several, most recently changed first. Each card has play/pause and Join (#1541).
struct PlayingElsewhereSection: View {
    let model: PlayingElsewhereModel
    @Environment(PlaybackTargetModel.self) private var target

    var body: some View {
        if model.cards.count == 1, let card = model.cards.first {
            controlledCard(card)
        } else if model.cards.count > 1 {
            TabView {
                ForEach(model.cards) { card in
                    controlledCard(card)
                        .padding(.bottom, 28)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .always))
            .frame(height: PlayingElsewhereCard<EmptyView>.minHeight + 40)
            .accessibilityHint("Swipe for the other players")
        }
        // A one-off command from a card that failed, while this iPhone is the target.
        if !model.cards.isEmpty, !target.isRemote, let problem = target.problem {
            HStack {
                Text(problem).font(.gn(.footnote))
                Spacer()
                Button("Dismiss") { target.problem = nil }.buttonStyle(.borderless)
            }
        }
    }

    private func controlledCard(_ card: PlayingElsewhereModel.Card) -> some View {
        PlayingElsewhereCard(card: card) {
            PlayingElsewhereControls(card: card)
        }
    }
}

/// Play/pause and Join for one card. Joining from this iPhone with tracks queued goes
/// through the picker, so moving the queue onto the server never happens behind a tap.
struct PlayingElsewhereControls: View {
    let card: PlayingElsewhereModel.Card
    @Environment(PlaybackTargetModel.self) private var target

    var body: some View {
        VStack(spacing: 8) {
            Button {
                let command: ServerPlayerCommand = card.status == .paused ? .resume() : .pause
                target.send(command, to: card.id, name: card.playerName)
            } label: {
                Image(systemName: card.status == .paused ? "play.fill" : "pause.fill")
                    .font(.gn(.title3))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(card.status == .paused ? "Play \(card.playerName)" : "Pause \(card.playerName)")

            if target.target != card.id {
                Button("Join") {
                    if !target.isRemote, !target.upcomingLocalTracks.isEmpty {
                        target.openPicker(preselecting: card.id)
                    } else {
                        target.join(card.id)
                    }
                }
                .buttonStyle(GNCompactButtonStyle())
                .accessibilityLabel("Join \(card.playerName)")
            }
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
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(PlayingElsewhereText.spoken(card))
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
