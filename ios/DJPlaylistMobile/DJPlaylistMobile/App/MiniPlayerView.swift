import AVKit
import GroovenetAPI
import SwiftUI
import UIKit

struct AirPlayRoutePickerView: UIViewRepresentable {
    var tint: UIColor = .label

    func makeUIView(context: Context) -> AVRoutePickerView {
        let routePicker = AVRoutePickerView()
        routePicker.prioritizesVideoDevices = false
        routePicker.tintColor = tint
        routePicker.activeTintColor = UIColor(Theme.accent)
        return routePicker
    }

    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {
        uiView.tintColor = tint
    }
}

/// Mini player shown in the tab bar's bottom accessory (system Liquid Glass).
/// The system supplies the glass; this view only lays out content and adapts
/// to the inline (collapsed into the tab bar) placement.
struct MiniPlayerView: View {
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement
    @State private var artworkImage: UIImage?

    let namespace: Namespace.ID
    let onOpen: () -> Void

    private var isInline: Bool { placement == .inline }

    var body: some View {
        HStack(spacing: 12) {
            HStack(spacing: 12) {
                artwork
                    .frame(width: 36, height: 36)
                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .task(id: audioPlayer.currentTrack?.id) { await loadArtwork() }

                VStack(alignment: .leading, spacing: 1) {
                    Text(audioPlayer.currentTrack?.displayTitle ?? "")
                        .font(.gn(.subheadline, weight: .semibold))
                        .lineLimit(1)

                    if !isInline {
                        Text(audioPlayer.currentTrack?.displayArtist ?? "")
                            .font(.gn(.caption))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
            .onTapGesture(perform: onOpen)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel("Open Now Playing")
            .accessibilityValue(audioPlayer.currentTrack?.displayTitle ?? "")

            if !isInline {
                AirPlayRoutePickerView()
                    .frame(width: 32, height: 32)
            }

            Button {
                if audioPlayer.isPlaying {
                    audioPlayer.pause()
                } else {
                    audioPlayer.resume()
                }
            } label: {
                Image(systemName: audioPlayer.isPlaying ? "pause.fill" : "play.fill")
                    .font(.gn(.title3))
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(audioPlayer.isPlaying ? "Pause" : "Play")

            if audioPlayer.hasNext {
                Button {
                    audioPlayer.skipToNext()
                } label: {
                    Image(systemName: "forward.fill")
                        .font(.gn(.subheadline))
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Next")
            }
        }
        .padding(.horizontal, 16)
        .matchedTransitionSource(id: "nowPlaying", in: namespace)
        .contextMenu {
            Button(role: .destructive) {
                audioPlayer.stop()
            } label: {
                Label("Clear Playback", systemImage: "xmark.circle")
            }
        }
    }

    @ViewBuilder
    private var artwork: some View {
        if let artworkImage {
            Image(uiImage: artworkImage)
                .resizable()
                .scaledToFill()
        } else {
            ZStack {
                Rectangle().fill(.quaternary)
                Image(systemName: "music.note")
                    .font(.gn(.caption))
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func loadArtwork() async {
        artworkImage = nil
        guard let url = audioPlayer.currentTrack?.albumArtURL(relativeTo: appState.normalizedServerURL) else { return }
        do {
            let (data, _) = try await URLSession.shared.data(from: url)
            if !Task.isCancelled {
                artworkImage = UIImage(data: data)
            }
        } catch {}
    }
}
