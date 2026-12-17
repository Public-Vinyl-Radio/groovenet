import GroovenetAPI
import SwiftUI
import UIKit

struct NowPlayingView: View {
    @AppStorage(Theme.FontChoice.storageKey, store: SharedSettings.defaults) private var fontChoice = Theme.FontChoice.system.rawValue
    @EnvironmentObject private var appState: AppState
    @EnvironmentObject private var audioPlayer: AudioPlayerService
    @EnvironmentObject private var progress: PlaybackProgress
    @Environment(PlaybackTargetModel.self) private var target
    @Environment(RemoteNowPlayingModel.self) private var lockScreen
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @State private var backdrop: UIImage?
    @State private var showQueue = false
    @State private var trackToShow: Track?
    @State private var isScrubbing = false
    @State private var scrubbedTime: Double = 0
    @State private var remoteArtwork: URL?
    @State private var volume: Double = 0
    @State private var isChangingVolume = false

    /// Local track or the server's entry: what the cover and backdrop follow.
    private var artworkKey: String {
        target.isRemote ? "remote:\(target.remoteEntry?.id ?? "")" : "local:\(audioPlayer.currentTrack?.id ?? "")"
    }

    private var artworkURL: URL? {
        target.isRemote ? remoteArtwork : audioPlayer.currentTrack?.albumArtURL(relativeTo: appState.normalizedServerURL)
    }

    private var elapsed: Double { target.isRemote ? target.remotePosition : progress.elapsedTime }
    private var duration: Double { target.isRemote ? target.remoteDuration : progress.totalDuration }

    var body: some View {
        VStack(spacing: 0) {
            header
            if target.isRemote {
                // The queue's own strip carries the name and Play here.
                if !showQueue { playingOn }
                if let notice = target.notice {
                    ServerNoticeView(notice: notice)
                        .padding(10)
                        .background(.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .padding(.top, 8)
                }
                if let problem = lockScreen.reachabilityProblem {
                    Label(problem, systemImage: "lock.slash")
                        .font(.gn(.footnote))
                        .foregroundStyle(.white.opacity(0.8))
                        .multilineTextAlignment(.leading)
                        .padding(.top, 8)
                        .accessibilityIdentifier("lockScreenReachability")
                }
            }
            if showQueue {
                // The queue replaces the cover; the transport stays within reach.
                nowPlayingRow
                QueueView(onShowTrack: { trackToShow = $0 })
                    .padding(.top, 8)
                controls.padding(.top, 8)
            } else {
                Spacer(minLength: 12)
                artwork
                Spacer(minLength: 12)
                trackInfo
                progressBar
                controls
                if target.isRemote { volumeSlider }
                bottomBar
            }
        }
        .padding()
        .foregroundStyle(.white)
        .background { background }
        .preferredColorScheme(.dark)
        .task(id: artworkKey) { await loadBackdrop() }
        .sheet(isPresented: Binding(get: { target.isPickerPresented }, set: { target.isPickerPresented = $0 })) {
            PlayOnPicker()
        }
        .serverConfirmations(enabled: !target.isPickerPresented)
        .sheet(item: $trackToShow) { track in
            NavigationStack { TrackDetailView(track: track) }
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
                    .id(artworkKey)
                    .transition(.opacity)
                Color.black.opacity(0.45)
            }
        }
        .ignoresSafeArea()
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.6), value: backdrop)
    }

    private func loadBackdrop() async {
        if target.isRemote {
            remoteArtwork = nil
            if let entry = target.remoteEntry { remoteArtwork = await target.artworkURL(for: entry) }
        }
        guard let url = artworkURL else {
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
                        OutputButton(size: 36, tint: .white)
                            .frame(width: 44, height: 36)

                        Button {
                            showQueue.toggle()
                        } label: {
                            Image(systemName: showQueue ? "list.bullet.circle.fill" : "list.bullet")
                                .font(.gn(.title3))
                                .frame(width: 44, height: 36)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Queue")
                        .accessibilityAddTraits(showQueue ? .isSelected : [])
                    }
                }
            }
        }
    }

    private var artwork: some View {
        GNCover(url: artworkURL, size: .large)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .shadow(color: .black.opacity(0.35), radius: 24, y: 10)
            .frame(maxWidth: 360, maxHeight: 360)
            .aspectRatio(1, contentMode: .fit)
    }

    private var trackInfo: some View {
        VStack(spacing: 4) {
            Text(target.title)
                .font(.gn(.title3, weight: .bold))
                .lineLimit(2)
                .multilineTextAlignment(.center)

            Text(target.artist)
                .font(.gn(.subheadline))
                .foregroundStyle(.white.opacity(0.75))
                .lineLimit(1)

            if !target.isRemote, let albumName = audioPlayer.currentTrack?.albumName,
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
        let displayElapsedTime = isScrubbing ? scrubbedTime : elapsed

        return VStack(spacing: 4) {
            GeometryReader { geo in
                let duration = duration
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
                            // On a server too, the seek goes once, on release.
                            target.seek(to: scrubbedTime)
                            isScrubbing = false
                        }
                )
                .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: isScrubbing)
                .accessibilityElement()
                .accessibilityLabel("Playback position")
                .accessibilityValue("\(formatTime(displayElapsedTime)) of \(formatTime(duration))")
                .allowsHitTesting(target.controlsEnabled)
            }
            .frame(height: 28)

            HStack {
                Text(formatTime(displayElapsedTime))
                    .font(.gn(.caption2))
                    .foregroundStyle(.white.opacity(0.65))
                    .monospacedDigit()

                Spacer()

                Text(formatTime(duration))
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
                target.previous()
            } label: {
                Image(systemName: "backward.fill")
                    .font(.system(size: 28))
                    .frame(width: 52, height: 52)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Previous")

            Button {
                target.togglePlayPause()
            } label: {
                Image(systemName: target.isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: 44))
                    .frame(width: 64, height: 64)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(target.isPlaying ? "Pause" : "Play")

            Button {
                target.next()
            } label: {
                Image(systemName: "forward.fill")
                    .font(.system(size: 28))
                    .frame(width: 52, height: 52)
            }
            .buttonStyle(.plain)
            .opacity(target.hasNext ? 1 : 0.35)
            .disabled(!target.hasNext)
            .accessibilityLabel("Next")
        }
        // A dropped stream greys every control; the server keeps playing meanwhile.
        .disabled(!target.controlsEnabled)
        .opacity(target.controlsEnabled ? 1 : 0.4)
        .padding(.bottom, 20)
    }

    private var bottomBar: some View {
        HStack {
            if !target.isRemote, let bpm = audioPlayer.currentTrack?.bpm {
                glassCapsule {
                    Text("\(String(format: "%.0f", bpm)) BPM")
                        .font(.gn(.caption))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                }
            }

            Spacer()

            if target.isRemote, let player = target.remotePlayer, player.state.queue.count > 1,
               let index = player.state.queue.firstIndex(where: { $0.id == player.state.currentEntryID }) {
                glassCapsule {
                    Text("\(index + 1) of \(player.state.queue.count)")
                        .font(.gn(.caption))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                }
            } else if !target.isRemote, audioPlayer.queueTracks.count > 1 {
                glassCapsule {
                    Text("\(audioPlayer.currentQueueIndex + 1) of \(audioPlayer.queueTracks.count)")
                        .font(.gn(.caption))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                }
            }
        }
    }

    /// "Playing on Lounge": the remote target, unmissable, with Play here beside it.
    private var playingOn: some View {
        HStack(spacing: 8) {
            glassCapsule {
                HStack(spacing: 6) {
                    Image(systemName: "hifispeaker.fill").accessibilityHidden(true)
                    Text("Playing on \(target.remoteName)")
                        .font(.gn(.footnote, weight: .semibold))
                    if let status = target.connectionStatus {
                        Text("· \(status)").font(.gn(.footnote))
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
            }
            .onTapGesture { target.openPicker() }
            .accessibilityAddTraits(.isButton)
            glassCapsule {
                Button("Play here") { target.playHere() }
                    .font(.gn(.footnote))
                    .buttonStyle(.plain)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
            }
        }
        .padding(.top, 10)
    }

    /// The server's volume, 0–100; sent as it moves, latest wins.
    private var volumeSlider: some View {
        HStack(spacing: 10) {
            Image(systemName: "speaker.fill").font(.gn(.caption)).accessibilityHidden(true)
            Slider(value: $volume, in: 0 ... 100, step: 1) { editing in
                isChangingVolume = editing
                if !editing { target.setVolume(volume) }
            }
            .onChange(of: volume) { _, value in
                if isChangingVolume { target.setVolume(value) }
            }
            .tint(.white)
            .accessibilityLabel("\(target.remoteName) volume")
            .accessibilityValue("\(Int(volume))")
            Image(systemName: "speaker.wave.3.fill").font(.gn(.caption)).accessibilityHidden(true)
        }
        .disabled(!target.controlsEnabled)
        .opacity(target.controlsEnabled ? 1 : 0.4)
        .padding(.bottom, 16)
        .onAppear { volume = target.remoteVolume }
        .onChange(of: target.remoteVolume) { _, value in
            if !isChangingVolume { volume = value }
        }
    }

    /// The cover shrunk to a row while the queue is open.
    private var nowPlayingRow: some View {
        HStack(spacing: 12) {
            GNCover(url: artworkURL, size: .small)
                .frame(width: 56, height: 56)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(target.title).font(.gn(.subheadline, weight: .semibold)).lineLimit(1)
                Text(target.artist)
                    .font(.gn(.caption))
                    .foregroundStyle(.white.opacity(0.7))
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.top, 12)
        .accessibilityElement(children: .combine)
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
