import GroovenetAPI
import AVFoundation
import Combine
import Foundation
import MediaPlayer
import UIKit

enum AudioPlayerError: LocalizedError {
    case missingAudioURL
    case invalidAudioURL
    case playbackFailed(String)

    var errorDescription: String? {
        switch self {
        case .missingAudioURL:
            return "This track does not have an audio file."
        case .invalidAudioURL:
            return "Could not build a playable audio URL."
        case let .playbackFailed(message):
            return message
        }
    }
}

private struct QueueEntry: Identifiable {
    let track: Track
    let playbackURL: URL

    var id: String { track.id }
}

@MainActor
final class PlaybackProgress: ObservableObject {
    @Published var elapsedTime: Double = 0
    @Published var totalDuration: Double = 0

    func reset() {
        elapsedTime = 0
        totalDuration = 0
    }
}

@MainActor
final class AudioPlayerService: ObservableObject {
    @Published private(set) var currentTrackID: String?
    @Published private(set) var currentTrack: Track?
    @Published private(set) var isPlaying = false
    @Published private(set) var errorMessage: String?
    @Published private(set) var queuedTrackIDs: [String] = []
    @Published private(set) var autoplayTriggerTrack: Track?

    let progress = PlaybackProgress()

    private let fileManager = FileManager.default
    private let player = AVQueuePlayer()
    private let onPlaybackFilesChanged: (Set<URL>) -> Void
    private let onPlay: (ListenedPlay) -> Void
    /// Counts listening per queue entry with the shared play rule (#1434).
    private var listeningTracker = ListeningTracker()
    private var queueEntries: [QueueEntry] = []
    private var currentIndex = 0
    private var playbackEndedObserver: NSObjectProtocol?
    private var playbackFailedObserver: NSObjectProtocol?
    private var playerItemStatusObservation: NSKeyValueObservation?
    private var currentItemObservation: NSKeyValueObservation?
    private var timeControlStatusObservation: NSKeyValueObservation?
    private var timeObserverToken: Any?
    private var artworkLoadTask: Task<Void, Never>?
    private var cachedArtwork: MPMediaItemArtwork?
    private var cachedArtworkTrackID: String?
    private var pendingTracks: [Track] = []
    private var pendingServerURL: URL?
    private var preparationTask: Task<Void, Never>?
    private var isPlayingOffline = false
    private let lookAheadCount = 3
    private var interruptionObserver: NSObjectProtocol?
    private var wasPlayingBeforeInterruption = false

    init(
        onPlaybackFilesChanged: @escaping (Set<URL>) -> Void = { _ in },
        onPlay: @escaping (ListenedPlay) -> Void = { _ in }
    ) {
        self.onPlaybackFilesChanged = onPlaybackFilesChanged
        self.onPlay = onPlay
        configurePlayerObservers()
        configureRemoteCommands()
        configureInterruptionHandling()
    }

    func togglePlayback(for track: Track, serverURL: URL) async throws {
        errorMessage = nil

        if currentTrackID == track.id, !queueEntries.isEmpty {
            if isPlaying {
                pause()
            } else {
                player.play()
                updatePlaybackState()
                refreshNowPlayingInfo()
            }
            return
        }

        try await play(tracks: [track], startingAt: 0, serverURL: serverURL)
    }

    func play(tracks: [Track], startingAt startIndex: Int = 0, serverURL: URL) async throws {
        errorMessage = nil
        autoplayTriggerTrack = nil
        guard !tracks.isEmpty else { return }
        guard tracks.indices.contains(startIndex) else {
            throw AudioPlayerError.invalidAudioURL
        }

        try configureAudioSession()

        preparationTask?.cancel()
        preparationTask = nil
        isPlayingOffline = false
        pendingTracks = Array(tracks[startIndex...])
        pendingServerURL = serverURL

        let initialBatch = Array(pendingTracks.prefix(lookAheadCount))
        pendingTracks.removeFirst(min(lookAheadCount, pendingTracks.count))

        let preparedEntries = try await prepareQueueEntries(for: initialBatch, serverURL: serverURL)
        guard !preparedEntries.isEmpty else {
            throw AudioPlayerError.playbackFailed("No playable tracks were found in this playlist.")
        }

        replaceQueue(with: preparedEntries, startAt: 0)
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
    }

    func pause() {
        player.pause()
        updatePlaybackState()
        refreshNowPlayingInfo()
    }

    func stop() {
        clearQueue()
        reportPlaybackFiles()
    }

    private func clearQueue() {
        preparationTask?.cancel()
        preparationTask = nil
        isPlayingOffline = false
        player.pause()
        player.removeAllItems()
        queueEntries = []
        queuedTrackIDs = []
        pendingTracks = []
        pendingServerURL = nil
        currentTrackID = nil
        currentTrack = nil
        currentIndex = 0
        errorMessage = nil
        isPlaying = false
        autoplayTriggerTrack = nil
        progress.reset()
        listeningTracker = ListeningTracker()
        artworkLoadTask?.cancel()
        cachedArtwork = nil
        cachedArtworkTrackID = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    func playQueuedPlaylist(_ tracks: [Track], serverURL: URL) async throws {
        try await play(tracks: tracks, startingAt: 0, serverURL: serverURL)
    }

    func playDownloadedTracks(_ tracks: [(Track, URL)]) throws {
        guard !tracks.isEmpty else { return }
        try configureAudioSession()
        clearQueue()
        isPlayingOffline = true
        replaceQueue(with: tracks.map { QueueEntry(track: $0.0, playbackURL: $0.1) }, startAt: 0)
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
    }

    private func replaceQueue(with entries: [QueueEntry], startAt startIndex: Int) {
        queueEntries = entries
        queuedTrackIDs = entries.map(\.track.id)
        currentIndex = startIndex

        player.removeAllItems()
        for entry in entries[startIndex...] {
            player.insert(AVPlayerItem(url: entry.playbackURL), after: nil)
        }

        currentTrackID = entries[startIndex].track.id
        currentTrack = entries[startIndex].track
        reportPlaybackFiles()
    }

    private func reportPlaybackFiles() {
        // Previous tracks can still be replayed while the queue is active.
        onPlaybackFilesChanged(Set(queueEntries.map(\.playbackURL).filter(\.isFileURL)))
    }

    private func prepareQueueEntries(for tracks: [Track], serverURL: URL) async throws -> [QueueEntry] {
        var entries: [QueueEntry] = []
        entries.reserveCapacity(tracks.count)

        for track in tracks {
            guard let streamURL = streamURL(for: track, serverURL: serverURL) else { continue }
            let playbackURL = try playbackURL(for: track, streamURL: streamURL)
            entries.append(QueueEntry(track: track, playbackURL: playbackURL))
        }

        return entries
    }

    private func configureAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default)
        try session.setActive(true)
    }

    private func configurePlayerObservers() {
        currentItemObservation = player.observe(\.currentItem, options: [.initial, .new]) { [weak self] player, _ in
            MainActor.assumeIsolated {
                self?.observeStatus(for: player.currentItem)
                self?.synchronizeCurrentTrack(with: player.currentItem)
            }
        }

        timeControlStatusObservation = player.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self] player, _ in
            MainActor.assumeIsolated {
                self?.isPlaying = player.timeControlStatus == .playing
                self?.refreshNowPlayingInfo()
            }
        }

        playbackEndedObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            MainActor.assumeIsolated {
                guard let self else { return }
                guard notification.object as? AVPlayerItem != nil else { return }
                self.handlePlaybackEnded()
            }
        }

        playbackFailedObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemFailedToPlayToEndTime,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            MainActor.assumeIsolated {
                let error = notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
                self?.handlePlaybackFailure(error)
            }
        }

        let interval = CMTime(seconds: 0.5, preferredTimescale: 600)
        timeObserverToken = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.progress.elapsedTime = time.seconds.isFinite ? time.seconds : 0
                if let item = self.player.currentItem {
                    let dur = item.duration.seconds
                    if dur.isFinite {
                        self.progress.totalDuration = dur
                    } else if let track = self.queueEntries[safe: self.currentIndex]?.track {
                        self.progress.totalDuration = self.playbackDurationSeconds(for: track) ?? 0
                    }
                }
                self.trackListening(at: self.progress.elapsedTime)
                self.refreshNowPlayingInfo()
            }
        }
    }

    /// Feeds the play rule. This app only plays on the phone (it never drives
    /// a server player), so every local play is the phone's to log.
    private func trackListening(at position: Double) {
        let track = queueEntries[safe: currentIndex]?.track
        let duration = progress.totalDuration > 0 ? progress.totalDuration : nil
        if let play = listeningTracker.update(
            track: track.map(ListenedTrack.init),
            position: position,
            duration: duration,
            playing: player.timeControlStatus == .playing
        ) {
            onPlay(play)
        }
    }

    private func configureRemoteCommands() {
        let commandCenter = MPRemoteCommandCenter.shared()

        commandCenter.playCommand.removeTarget(nil)
        commandCenter.pauseCommand.removeTarget(nil)
        commandCenter.nextTrackCommand.removeTarget(nil)
        commandCenter.previousTrackCommand.removeTarget(nil)
        commandCenter.changePlaybackPositionCommand.removeTarget(nil)

        commandCenter.playCommand.addTarget { [weak self] _ in
            MainActor.assumeIsolated {
                self?.player.play()
                self?.updatePlaybackState()
                self?.refreshNowPlayingInfo()
            }
            return .success
        }

        commandCenter.pauseCommand.addTarget { [weak self] _ in
            MainActor.assumeIsolated {
                self?.pause()
            }
            return .success
        }

        commandCenter.nextTrackCommand.addTarget { [weak self] _ in
            MainActor.assumeIsolated {
                return self?.skipToNextTrack() ?? .commandFailed
            }
        }

        commandCenter.previousTrackCommand.addTarget { [weak self] _ in
            MainActor.assumeIsolated {
                return self?.skipToPreviousTrack() ?? .commandFailed
            }
        }

        commandCenter.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            MainActor.assumeIsolated {
                self?.seek(to: event.positionTime)
            }
            return .success
        }
    }

    func skipToNext() {
        _ = skipToNextTrack()
    }

    func skipToPrevious() {
        _ = skipToPreviousTrack()
    }

    func skipToIndex(_ index: Int) {
        guard index >= 0, index < queueEntries.count, index != currentIndex else { return }
        currentIndex = index
        let remainingEntries = Array(queueEntries[currentIndex...])
        player.removeAllItems()
        for entry in remainingEntries {
            player.insert(AVPlayerItem(url: entry.playbackURL), after: nil)
        }
        currentTrackID = queueEntries[currentIndex].track.id
        currentTrack = queueEntries[currentIndex].track
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
        prepareMoreIfNeeded()
    }

    private func skipToNextTrack() -> MPRemoteCommandHandlerStatus {
        if currentIndex + 1 < queueEntries.count {
            currentIndex += 1
            player.advanceToNextItem()
            currentTrackID = queueEntries[currentIndex].track.id
            currentTrack = queueEntries[currentIndex].track
            player.play()
            updatePlaybackState()
            refreshNowPlayingInfo()
            prepareMoreIfNeeded()
            return .success
        } else if !pendingTracks.isEmpty {
            prepareMoreIfNeeded()
            return .success
        }
        return .commandFailed
    }

    private func skipToPreviousTrack() -> MPRemoteCommandHandlerStatus {
        guard !queueEntries.isEmpty else { return .commandFailed }

        if player.currentTime().seconds > 3 {
            player.seek(to: .zero)
            refreshNowPlayingInfo()
            return .success
        }

        guard currentIndex > 0 else {
            player.seek(to: .zero)
            refreshNowPlayingInfo()
            return .success
        }

        currentIndex -= 1
        let remainingEntries = Array(queueEntries[currentIndex...])
        player.removeAllItems()
        for entry in remainingEntries {
            player.insert(AVPlayerItem(url: entry.playbackURL), after: nil)
        }
        currentTrackID = queueEntries[currentIndex].track.id
        currentTrack = queueEntries[currentIndex].track
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
        return .success
    }

    private func synchronizeCurrentTrack(with item: AVPlayerItem?) {
        guard item != nil else {
            if queueEntries.isEmpty {
                currentTrackID = nil
                currentTrack = nil
            }
            refreshNowPlayingInfo()
            return
        }

        guard queueEntries.indices.contains(currentIndex) else { return }
        let expected = queueEntries[currentIndex].track
        if currentTrackID != expected.id {
            currentTrackID = expected.id
            currentTrack = expected
        }
        refreshNowPlayingInfo()
    }

    private func handlePlaybackEnded() {
        if currentIndex + 1 < queueEntries.count {
            currentIndex += 1
            currentTrackID = queueEntries[currentIndex].track.id
            currentTrack = queueEntries[currentIndex].track
            updatePlaybackState()
            refreshNowPlayingInfo()
            prepareMoreIfNeeded()
        } else if !pendingTracks.isEmpty {
            currentIndex += 1
            prepareMoreIfNeeded()
        } else {
            let seedTrack = isPlayingOffline ? nil : currentTrack
            stop()
            // Defer trigger so it survives stop() clearing currentTrack
            if let seed = seedTrack {
                Task { @MainActor in
                    self.autoplayTriggerTrack = seed
                }
            }
        }
    }

    func appendPendingTracks(_ tracks: [Track], serverURL: URL) {
        guard !isPlayingOffline else { return }
        autoplayTriggerTrack = nil
        guard !tracks.isEmpty else { return }

        if currentTrack == nil, queueEntries.isEmpty {
            Task {
                try? await play(tracks: tracks, startingAt: 0, serverURL: serverURL)
            }
        } else {
            let queuedIDs = Set(queuedTrackIDs + pendingTracks.map(\.id))
            let newTracks = tracks.filter { !queuedIDs.contains($0.id) }
            guard !newTracks.isEmpty else { return }
            pendingTracks.append(contentsOf: newTracks)
            pendingServerURL = serverURL
            prepareMoreIfNeeded()
        }
    }

    private func prepareMoreIfNeeded() {
        guard !isPlayingOffline else { return }
        let itemsAhead = queueEntries.count - currentIndex - 1
        guard itemsAhead < lookAheadCount else { return }

        guard !pendingTracks.isEmpty else {
            if itemsAhead <= 1, autoplayTriggerTrack == nil, let seed = currentTrack {
                autoplayTriggerTrack = seed
            }
            return
        }

        guard preparationTask == nil, let serverURL = pendingServerURL else { return }
        let batch = Array(pendingTracks.prefix(lookAheadCount))
        pendingTracks.removeFirst(min(lookAheadCount, pendingTracks.count))

        preparationTask = Task {
            guard !Task.isCancelled else { return }
            let entries = (try? await prepareQueueEntries(for: batch, serverURL: serverURL)) ?? []
            guard !Task.isCancelled else { return }
            defer { if !Task.isCancelled { preparationTask = nil } }
            for entry in entries {
                queueEntries.append(entry)
                queuedTrackIDs.append(entry.track.id)
                player.insert(AVPlayerItem(url: entry.playbackURL), after: nil)
            }
            if currentTrackID == nil, let first = entries.first {
                currentTrackID = first.track.id
                currentTrack = first.track
                player.play()
                updatePlaybackState()
                refreshNowPlayingInfo()
            }
        }
    }

    private func updatePlaybackState() {
        isPlaying = player.timeControlStatus == .playing || player.rate > 0
    }

    private func observeStatus(for item: AVPlayerItem?) {
        playerItemStatusObservation = item?.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
            MainActor.assumeIsolated {
                switch item.status {
                case .failed:
                    self?.handlePlaybackFailure(item.error)
                case .readyToPlay:
                    self?.refreshNowPlayingInfo()
                case .unknown:
                    break
                @unknown default:
                    break
                }
            }
        }
    }

    private func handlePlaybackFailure(_ error: Error?) {
        let message = error?.localizedDescription ?? "Playback failed."
        stop()
        errorMessage = AudioPlayerError.playbackFailed(message).localizedDescription
    }

    private func refreshNowPlayingInfo() {
        guard queueEntries.indices.contains(currentIndex) else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }

        let entry = queueEntries[currentIndex]
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: entry.track.displayTitle,
            MPMediaItemPropertyArtist: entry.track.displayArtist,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyPlaybackQueueIndex: currentIndex,
            MPNowPlayingInfoPropertyPlaybackQueueCount: queueEntries.count,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: player.currentTime().seconds
        ]

        if let duration = playbackDurationSeconds(for: entry.track) {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }

        if let artwork = cachedArtwork, cachedArtworkTrackID == entry.track.id {
            info[MPMediaItemPropertyArtwork] = artwork
        }

        MPNowPlayingInfoCenter.default().nowPlayingInfo = info

        if !isPlayingOffline, cachedArtworkTrackID != entry.track.id {
            artworkLoadTask?.cancel()
            cachedArtwork = nil
            cachedArtworkTrackID = entry.track.id
            let trackID = entry.track.id
            if let albumArtURL = entry.track.albumArtURL(relativeTo: pendingServerURL) {
                artworkLoadTask = Task { [weak self] in
                    guard let self else { return }
                    if let artwork = await self.loadArtwork(from: albumArtURL) {
                        guard self.cachedArtworkTrackID == trackID else { return }
                        self.cachedArtwork = artwork
                        self.refreshNowPlayingInfo()
                    }
                }
            }
        }
    }

    private func loadArtwork(from url: URL) async -> MPMediaItemArtwork? {
        do {
            let (data, _) = try await URLSession.shared.data(from: url)
            guard let image = UIImage(data: data) else { return nil }
            return MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        } catch {
            return nil
        }
    }

    private func playbackDurationSeconds(for track: Track) -> Double? {
        if let seconds = track.durationSeconds, seconds > 0 {
            return seconds
        }
        guard let duration = track.displayDuration else { return nil }
        let components = duration.split(separator: ":").map { Int($0) ?? 0 }
        if components.count == 2 {
            return Double((components[0] * 60) + components[1])
        }
        if components.count == 3 {
            return Double((components[0] * 3600) + (components[1] * 60) + components[2])
        }
        return nil
    }

    private func streamURL(for track: Track, serverURL: URL) -> URL? {
        guard let filename = track.audioFilename else { return nil }
        return DownloadService.audioURL(filename: filename, serverURL: serverURL)
    }

    private func playbackURL(for track: Track, streamURL: URL) throws -> URL {
        if let downloadedFileURL = downloadedAudioFileURL(for: track),
           fileManager.fileExists(atPath: downloadedFileURL.path) {
            return downloadedFileURL
        }

        let cachedFileURL = try cachedAudioFileURL(for: track, remoteURL: streamURL)
        if fileManager.fileExists(atPath: cachedFileURL.path) {
            return cachedFileURL
        }

        return streamURL
    }

    private func downloadedAudioFileURL(for track: Track) -> URL? {
        guard let filename = track.audioFilename else { return nil }
        return DownloadService.downloadedFileURL(for: filename)
    }

    private func cachedAudioFileURL(for track: Track, remoteURL: URL) throws -> URL {
        guard let cachesDirectory = fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first else {
            throw AudioPlayerError.invalidAudioURL
        }

        let remoteExtension = remoteURL.pathExtension.trimmingCharacters(in: .whitespacesAndNewlines)
        let localExtension = track.localAudioURL?
            .split(separator: ".")
            .last
            .map(String.init)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let safeExtension = !remoteExtension.isEmpty ? remoteExtension : ((localExtension?.isEmpty == false ? localExtension! : "m4a"))
        let safeTrackID = track.trackID.replacingOccurrences(of: "/", with: "_")
        return cachesDirectory
            .appendingPathComponent("preview-audio", isDirectory: true)
            .appendingPathComponent("\(safeTrackID).\(safeExtension)")
    }

    var hasNext: Bool {
        currentIndex + 1 < queueEntries.count || !pendingTracks.isEmpty
    }

    var queueTracks: [Track] {
        queueEntries.map(\.track) + pendingTracks
    }

    var currentQueueIndex: Int {
        currentIndex
    }

    func resume() {
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
    }

    func removeFromQueue(at index: Int) {
        guard index > currentIndex else { return }

        if index < queueEntries.count {
            let itemOffset = index - currentIndex
            let items = player.items()
            if itemOffset < items.count {
                player.remove(items[itemOffset])
            }
            queueEntries.remove(at: index)
            queuedTrackIDs = queueEntries.map(\.track.id)
            reportPlaybackFiles()
        } else {
            let pendingIndex = index - queueEntries.count
            guard pendingTracks.indices.contains(pendingIndex) else { return }
            pendingTracks.remove(at: pendingIndex)
        }
    }

    func seek(to seconds: Double) {
        guard seconds.isFinite, seconds >= 0 else { return }

        let duration = progress.totalDuration
        let targetSeconds = duration > 0 ? min(seconds, duration) : seconds
        let targetTime = CMTime(seconds: targetSeconds, preferredTimescale: 600)
        progress.elapsedTime = targetSeconds

        player.seek(to: targetTime, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            Task { @MainActor in
                self?.refreshNowPlayingInfo()
            }
        }
    }

    private func configureInterruptionHandling() {
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            MainActor.assumeIsolated {
                self?.handleInterruption(notification)
            }
        }
    }

    private func handleInterruption(_ notification: Notification) {
        guard let userInfo = notification.userInfo,
              let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeValue) else {
            return
        }

        switch type {
        case .began:
            wasPlayingBeforeInterruption = isPlaying
        case .ended:
            guard wasPlayingBeforeInterruption else { return }
            wasPlayingBeforeInterruption = false

            let options = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            if AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) {
                player.play()
                updatePlaybackState()
                refreshNowPlayingInfo()
            }
        @unknown default:
            break
        }
    }

    deinit {
        if let playbackEndedObserver {
            NotificationCenter.default.removeObserver(playbackEndedObserver)
        }
        if let playbackFailedObserver {
            NotificationCenter.default.removeObserver(playbackFailedObserver)
        }
        if let interruptionObserver {
            NotificationCenter.default.removeObserver(interruptionObserver)
        }
        if let timeObserverToken {
            player.removeTimeObserver(timeObserverToken)
        }
    }
}

private extension Array {
    subscript(safe index: Index) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
