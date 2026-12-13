import AVKit
import GroovenetAPI
import SwiftUI
import UIKit

private struct MiniPlayerSpacerModifier: ViewModifier {
    @EnvironmentObject var audioPlayer: AudioPlayerService

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if audioPlayer.currentTrack != nil {
                    Color.clear.frame(height: 76)
                }
            }
    }
}

extension View {
    func miniPlayerSpacer() -> some View {
        modifier(MiniPlayerSpacerModifier())
    }
}

struct AirPlayRoutePickerView: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let routePicker = AVRoutePickerView()
        routePicker.prioritizesVideoDevices = false
        routePicker.tintColor = UIColor(Theme.ink)
        routePicker.activeTintColor = UIColor(Theme.accent)
        return routePicker
    }

    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {}
}

struct MiniPlayerView: View {
    @AppStorage(Theme.FontChoice.storageKey) private var fontChoice = Theme.FontChoice.system.rawValue
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @EnvironmentObject private var progress: PlaybackProgress
    @State private var showNowPlaying = false
    @State private var artworkImage: UIImage?

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                HStack(spacing: 12) {
                    Group {
                        if let artworkImage {
                            Image(uiImage: artworkImage)
                                .resizable()
                                .scaledToFill()
                        } else {
                            ZStack {
                                Theme.surface
                                Image(systemName: "music.note")
                                    .font(.gn(.caption))
                                    .foregroundStyle(Theme.muted)
                            }
                        }
                    }
                    .frame(width: 42, height: 42)
                    .gnCover(.small)
                    .task(id: audioPlayer.currentTrack?.id) {
                        artworkImage = nil
                        guard let url = audioPlayer.currentTrack?.albumArtURL(relativeTo: appState.normalizedServerURL) else { return }
                        do {
                            let (data, _) = try await URLSession.shared.data(from: url)
                            if !Task.isCancelled {
                                artworkImage = UIImage(data: data)
                            }
                        } catch {}
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text(audioPlayer.currentTrack?.displayTitle ?? "")
                            .font(.gn(.subheadline, weight: .semibold))
                            .lineLimit(1)

                        Text(audioPlayer.currentTrack?.displayArtist ?? "")
                            .font(.gn(.caption))
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                    }

                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
                .onTapGesture {
                    showNowPlaying = true
                }

                AirPlayRoutePickerView()
                    .frame(width: 36, height: 36)

                Button {
                    if audioPlayer.isPlaying {
                        audioPlayer.pause()
                    } else {
                        audioPlayer.resume()
                    }
                } label: {
                    Image(systemName: audioPlayer.isPlaying ? "pause.fill" : "play.fill")
                        .font(.gn(.title2))
                        .frame(width: 36, height: 36)
                }
                .buttonStyle(.plain)

                if audioPlayer.hasNext {
                    Button {
                        audioPlayer.skipToNext()
                    } label: {
                        Image(systemName: "forward.fill")
                            .font(.gn(.subheadline))
                            .frame(width: 36, height: 36)
                    }
                    .buttonStyle(.plain)
                }

                Button {
                    audioPlayer.stop()
                } label: {
                    Image(systemName: "xmark")
                        .font(.gn(.caption, weight: .semibold))
                        .frame(width: 28, height: 28)
                        .foregroundStyle(Theme.muted)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)

            if progress.totalDuration > 0 {
                GeometryReader { geo in
                    Rectangle()
                        .fill(Theme.accent)
                        .frame(width: geo.size.width * min(progress.elapsedTime / progress.totalDuration, 1))
                }
                .frame(height: 2)
            }
        }
        .foregroundStyle(Theme.ink)
        .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
        .gnCard()
        .padding(.horizontal, 12)
        .fullScreenCover(isPresented: $showNowPlaying) {
            NowPlayingView()
                .environmentObject(audioPlayer)
                .environmentObject(progress)
        }
    }
}
