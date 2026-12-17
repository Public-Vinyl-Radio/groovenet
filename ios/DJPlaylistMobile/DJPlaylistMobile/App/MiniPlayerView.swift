import GroovenetAPI
import SwiftUI
import UIKit

/// Mini player shown in the tab bar's bottom accessory (system Liquid Glass).
/// The system supplies the glass; this view only lays out content and adapts
/// to the inline (collapsed into the tab bar) placement. It drives whichever
/// target plays: this iPhone, or a music server (#1541).
struct MiniPlayerView: View {
    @EnvironmentObject private var appState: AppState
    /// Read so local changes redraw; what shows comes from `target`.
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @Environment(PlaybackTargetModel.self) private var target
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement
    @State private var artworkImage: UIImage?

    let namespace: Namespace.ID
    let onOpen: () -> Void

    private var isInline: Bool { placement == .inline }

    /// Changes whenever the cover should: the local track, or the server's current entry.
    private var artworkKey: String {
        target.isRemote ? "remote:\(target.remoteEntry?.trackID ?? "")#\(target.remoteEntry?.friendID ?? 0)" : "local:\(audioPlayer.currentTrack?.id ?? "")"
    }

    var body: some View {
        HStack(spacing: 12) {
            HStack(spacing: 12) {
                artwork
                    .frame(width: 36, height: 36)
                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .task(id: artworkKey) { await loadArtwork() }

                VStack(alignment: .leading, spacing: 1) {
                    Text(target.title)
                        .font(.gn(.subheadline, weight: .semibold))
                        .lineLimit(1)

                    if !isInline {
                        subtitle
                    }
                }

                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
            .onTapGesture(perform: onOpen)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel("Open Now Playing")
            .accessibilityValue(target.isRemote ? "\(target.title), playing on \(target.remoteName)" : target.title)

            if !isInline || target.isRemote {
                // Collapsed, the tinted glyph alone says the audio is elsewhere.
                OutputButton()
            }

            Button {
                target.togglePlayPause()
            } label: {
                Image(systemName: target.isPlaying ? "pause.fill" : "play.fill")
                    .font(.gn(.title3))
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(.plain)
            .disabled(!target.controlsEnabled)
            .opacity(target.controlsEnabled ? 1 : 0.35)
            .accessibilityLabel(target.isPlaying ? "Pause" : "Play")

            if target.hasNext {
                Button {
                    target.next()
                } label: {
                    Image(systemName: "forward.fill")
                        .font(.gn(.subheadline))
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .disabled(!target.controlsEnabled)
                .opacity(target.controlsEnabled ? 1 : 0.35)
                .accessibilityLabel("Next")
            }
        }
        .padding(.horizontal, 16)
        .matchedTransitionSource(id: "nowPlaying", in: namespace)
        .contextMenu {
            if target.isRemote {
                Button {
                    target.playHere()
                } label: {
                    Label("Play Here", systemImage: "iphone")
                }
            } else {
                Button(role: .destructive) {
                    audioPlayer.stop()
                } label: {
                    Label("Clear Playback", systemImage: "xmark.circle")
                }
            }
        }
    }

    /// The artist here; on a server, its name beside the accent speaker glyph.
    @ViewBuilder private var subtitle: some View {
        if target.isRemote {
            HStack(spacing: 4) {
                Image(systemName: target.notice?.tone == .error ? "exclamationmark.triangle.fill" : "hifispeaker.fill")
                    .font(.gn(.caption2))
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
                Text(target.connectionStatus.map { "\(target.remoteName) · \($0)" } ?? target.remoteName)
                    .font(.gn(.caption, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                    .lineLimit(1)
            }
        } else {
            Text(target.artist)
                .font(.gn(.caption))
                .foregroundStyle(.secondary)
                .lineLimit(1)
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
                Image(systemName: target.isRemote ? "hifispeaker" : "music.note")
                    .font(.gn(.caption))
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func loadArtwork() async {
        artworkImage = nil
        let url: URL?
        if target.isRemote {
            guard let entry = target.remoteEntry else { return }
            url = await target.artworkURL(for: entry)
        } else {
            url = audioPlayer.currentTrack?.albumArtURL(relativeTo: appState.normalizedServerURL)
        }
        guard let url else { return }
        do {
            let (data, _) = try await URLSession.shared.data(from: url)
            if !Task.isCancelled {
                artworkImage = UIImage(data: data)
            }
        } catch {}
    }
}
