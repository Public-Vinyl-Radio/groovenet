import GroovenetAPI
import SwiftUI
import UIKit

struct NowPlayingView: View {
    @AppStorage(Theme.FontChoice.storageKey, store: SharedSettings.defaults) private var fontChoice = Theme.FontChoice.system.rawValue
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @EnvironmentObject private var progress: PlaybackProgress
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @State private var backdrop: UIImage?
    @State private var showQueue = false
    @State private var queueNavigationPath = NavigationPath()
    @State private var isScrubbing = false
    @State private var scrubbedTime: Double = 0

    var body: some View {
        VStack(spacing: 0) {
            header
            Spacer(minLength: 12)
            artwork
            Spacer(minLength: 12)
            trackInfo
            progressBar
            controls
            bottomBar
        }
        .padding()
        .foregroundStyle(.white)
        .background { background }
        .preferredColorScheme(.dark)
        .task(id: audioPlayer.currentTrack?.id) { await loadBackdrop() }
        .sheet(isPresented: $showQueue, onDismiss: { queueNavigationPath = NavigationPath() }) {
            queueSheet
        }
    }

    /// Blurred, darkened cover that cross-fades on track change. Falls back to
    /// a neutral gradient, and to a flat fill under Reduce Transparency.
    private var background: some View {
        ZStack {
            LinearGradient(
                colors: [Color(white: 0.22), Color(white: 0.06)],
                startPoint: .top,
                endPoint: .bottom
            )
            if !reduceTransparency, let backdrop {
                Image(uiImage: backdrop)
                    .resizable()
                    .scaledToFill()
                    .blur(radius: 60)
                    .scaleEffect(1.4)
                    .id(audioPlayer.currentTrack?.id)
                    .transition(.opacity)
                Color.black.opacity(0.45)
            }
        }
        .ignoresSafeArea()
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.6), value: backdrop)
    }

    private func loadBackdrop() async {
        guard let url = audioPlayer.currentTrack?.albumArtURL(relativeTo: appState.normalizedServerURL) else {
            backdrop = nil
            return
        }
        do {
            let (data, _) = try await URLSession.shared.data(from: url)
            if !Task.isCancelled { backdrop = UIImage(data: data) }
        } catch {
            if !Task.isCancelled { backdrop = nil }
        }
    }

    @ViewBuilder
    private func glassCapsule<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        if reduceTransparency {
            content().background(Color.white.opacity(0.18), in: Capsule())
        } else {
            content().glassEffect(.regular, in: Capsule())
        }
    }

    private var header: some View {
        ZStack {
            Text("Now Playing")
                .font(.gn(.subheadline, weight: .semibold))

            HStack {
                glassCapsule {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "chevron.down")
                            .font(.gn(.title3))
                            .frame(width: 44, height: 36)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Close Now Playing")
                }

                Spacer()

                glassCapsule {
                    HStack(spacing: 0) {
                        AirPlayRoutePickerView(tint: .white)
                            .frame(width: 44, height: 36)

                        Button {
                            showQueue = true
                        } label: {
                            Image(systemName: "list.bullet")
                                .font(.gn(.title3))
                                .frame(width: 44, height: 36)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Queue")
                    }
                }
            }
        }
    }

    private var artwork: some View {
        GNCover(url: audioPlayer.currentTrack?.albumArtURL(relativeTo: appState.normalizedServerURL), size: .large)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .shadow(color: .black.opacity(0.35), radius: 24, y: 10)
            .frame(maxWidth: 360, maxHeight: 360)
            .aspectRatio(1, contentMode: .fit)
    }

    private var trackInfo: some View {
        VStack(spacing: 4) {
            Text(audioPlayer.currentTrack?.displayTitle ?? "")
                .font(.gn(.title3, weight: .bold))
                .lineLimit(2)
                .multilineTextAlignment(.center)

            Text(audioPlayer.currentTrack?.displayArtist ?? "")
                .font(.gn(.subheadline))
                .foregroundStyle(.white.opacity(0.75))
                .lineLimit(1)

            if let albumName = audioPlayer.currentTrack?.albumName,
               !albumName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text(albumName)
                    .font(.gn(.caption))
                    .foregroundStyle(.white.opacity(0.6))
                    .lineLimit(1)
            }
        }
        .padding(.bottom, 16)
    }

    private var progressBar: some View {
        let displayElapsedTime = isScrubbing ? scrubbedTime : progress.elapsedTime

        return VStack(spacing: 4) {
            GeometryReader { geo in
                let duration = progress.totalDuration
                let progressFraction = playbackFraction(for: displayElapsedTime, duration: duration)

                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(.white.opacity(0.25))
                        .frame(height: isScrubbing ? 6 : 4)

                    Capsule()
                        .fill(.white)
                        .frame(width: geo.size.width * progressFraction, height: isScrubbing ? 6 : 4)
                }
                .frame(height: 28)
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { value in
                            updateScrubbedTime(for: value.location.x, width: geo.size.width)
                        }
                        .onEnded { value in
                            updateScrubbedTime(for: value.location.x, width: geo.size.width)
                            audioPlayer.seek(to: scrubbedTime)
                            isScrubbing = false
                        }
                )
                .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: isScrubbing)
                .accessibilityElement()
                .accessibilityLabel("Playback position")
                .accessibilityValue("\(formatTime(displayElapsedTime)) of \(formatTime(duration))")
            }
            .frame(height: 28)

            HStack {
                Text(formatTime(displayElapsedTime))
                    .font(.gn(.caption2))
                    .foregroundStyle(.white.opacity(0.65))
                    .monospacedDigit()

                Spacer()

                Text(formatTime(progress.totalDuration))
                    .font(.gn(.caption2))
                    .foregroundStyle(.white.opacity(0.65))
                    .monospacedDigit()
            }
        }
        .padding(.bottom, 16)
    }

    private var controls: some View {
        HStack(spacing: 48) {
            Button {
                audioPlayer.skipToPrevious()
            } label: {
                Image(systemName: "backward.fill")
                    .font(.system(size: 28))
                    .frame(width: 52, height: 52)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Previous")

            Button {
                if audioPlayer.isPlaying {
                    audioPlayer.pause()
                } else {
                    audioPlayer.resume()
                }
            } label: {
                Image(systemName: audioPlayer.isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: 44))
                    .frame(width: 64, height: 64)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(audioPlayer.isPlaying ? "Pause" : "Play")

            Button {
                audioPlayer.skipToNext()
            } label: {
                Image(systemName: "forward.fill")
                    .font(.system(size: 28))
                    .frame(width: 52, height: 52)
            }
            .buttonStyle(.plain)
            .opacity(audioPlayer.hasNext ? 1 : 0.35)
            .disabled(!audioPlayer.hasNext)
            .accessibilityLabel("Next")
        }
        .padding(.bottom, 20)
    }

    private var bottomBar: some View {
        HStack {
            if let bpm = audioPlayer.currentTrack?.bpm {
                glassCapsule {
                    Text("\(String(format: "%.0f", bpm)) BPM")
                        .font(.gn(.caption))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                }
            }

            Spacer()

            if audioPlayer.queueTracks.count > 1 {
                glassCapsule {
                    Text("\(audioPlayer.currentQueueIndex + 1) of \(audioPlayer.queueTracks.count)")
                        .font(.gn(.caption))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                }
            }
        }
    }

    private var queueSheet: some View {
        NavigationStack(path: $queueNavigationPath) {
            List {
                ForEach(Array(audioPlayer.queueTracks.enumerated()), id: \.element.id) { index, track in
                    HStack(spacing: 12) {
                        if index == audioPlayer.currentQueueIndex {
                            Image(systemName: "waveform")
                                .font(.gn(.caption))
                                .foregroundStyle(Theme.accent)
                                .frame(width: 20)
                        } else {
                            Text("\(index + 1)")
                                .font(.gn(.caption))
                                .foregroundStyle(Theme.muted)
                                .frame(width: 20)
                        }

                        GNCover(url: track.albumArtURL(relativeTo: appState.normalizedServerURL), size: .small)
.frame(width: 40, height: 40)

                        VStack(alignment: .leading, spacing: 2) {
                            Text(track.displayTitle)
                                .font(.gn(.subheadline, weight: index == audioPlayer.currentQueueIndex ? .semibold : .regular))
                                .lineLimit(1)

                            Text(track.displayArtist)
                                .font(.gn(.caption))
                                .foregroundStyle(Theme.muted)
                                .lineLimit(1)
                        }

                        Spacer()

                        if let duration = track.displayDuration {
                            Text(duration)
                                .font(.gn(.caption))
                                .foregroundStyle(Theme.muted)
                        }
                    }
                    .listRowBackground(index == audioPlayer.currentQueueIndex ? Theme.accentSubtle : Color.clear)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        audioPlayer.skipToIndex(index)
                    }
                    .contextMenu {
                        if index != audioPlayer.currentQueueIndex {
                            Button {
                                audioPlayer.skipToIndex(index)
                            } label: {
                                Label("Play Now", systemImage: "play.fill")
                            }
                        }

                        Button {
                            queueNavigationPath.append(track)
                        } label: {
                            Label("Go to Track", systemImage: "music.note")
                        }

                        if index > audioPlayer.currentQueueIndex {
                            Divider()
                            Button(role: .destructive) {
                                audioPlayer.removeFromQueue(at: index)
                            } label: {
                                Label("Remove from Queue", systemImage: "minus.circle")
                            }
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(.ultraThinMaterial)
            .navigationTitle("Queue")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: Track.self) { track in
                TrackDetailView(track: track)
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { showQueue = false }
                }
                ToolbarItem(placement: .destructiveAction) {
                    Button("Clear", role: .destructive) {
                        audioPlayer.stop()
                        showQueue = false
                    }
                }
            }
        }
    }

    private func playbackFraction(for elapsedTime: Double, duration: Double) -> Double {
        guard duration > 0, duration.isFinite else { return 0 }
        return min(max(elapsedTime / duration, 0), 1)
    }

    private func updateScrubbedTime(for xPosition: CGFloat, width: CGFloat) {
        guard progress.totalDuration > 0, width > 0 else { return }

        let fraction = min(max(xPosition / width, 0), 1)
        scrubbedTime = progress.totalDuration * fraction
        isScrubbing = true
    }

    private func formatTime(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "0:00" }
        let total = Int(seconds)
        let mins = total / 60
        let secs = total % 60
        return String(format: "%d:%02d", mins, secs)
    }
}
