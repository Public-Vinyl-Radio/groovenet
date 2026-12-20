import GroovenetAPI
import AVFoundation
import Combine
import Foundation
import MediaPlayer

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

@MainActor
final class PlaybackProgress: ObservableObject {
    @Published var elapsedTime: Double = 0
    @Published var totalDuration: Double = 0

    func reset() {
        elapsedTime = 0
        totalDuration = 0
    }
}

/// Decides whether a playback failure is a dropped connection worth
/// resuming (#1478) rather than a decode or file error, which fail at once.
enum StreamRetryPolicy {
    static let maxAttempts = 2
    static let baseDelay: TimeInterval = 1

    static func isRetryable(_ error: Error?, url: URL?) -> Bool {
        guard let url, !url.isFileURL, let error else { return false }
        var current: NSError? = error as NSError
        // AVFoundation wraps the URL loading error as an underlying error.
        while let ns = current {
            if ns.domain == NSURLErrorDomain { return true }
            current = ns.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        return false
    }

    static func delay(forAttempt attempt: Int) -> TimeInterval {
        baseDelay * pow(2, Double(attempt))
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
    /// When the queue ends, start it again from the top.
    @Published var repeatsQueue = false

    let progress = PlaybackProgress()

    private let fileManager = FileManager.default
    private let player = AVQueuePlayer()
    private let onPlaybackFilesChanged: (Set<URL>) -> Void
    private let onPlay: (ListenedPlay) -> Void
    /// Counts listening per queue entry with the shared play rule (#1434).
    private var listeningTracker = ListeningTracker()
    private var queue = PlaybackQueue()
    private var playbackEndedObserver: NSObjectProtocol?
    private var playbackFailedObserver: NSObjectProtocol?
    private var playerItemStatusObservation: NSKeyValueObservation?
    private var currentItemObservation: NSKeyValueObservation?
    private var timeControlStatusObservation: NSKeyValueObservation?
    private var timeObserverToken: Any?
    private let nowPlaying = NowPlayingController()
    private let streamRetry = StreamRetryController()
    private var pendingServerURL: URL?
    private var preparationTask: Task<Void, Never>?
    private var isPlayingOffline = false
    private var interruptionObserver: NSObjectProtocol?
    private var resumptionObserver: NSObjectProtocol?
    private var wasPlayingBeforeInterruption = false

    init(
        onPlaybackFilesChanged: @escaping (Set<URL>) -> Void = { _ in },
        onPlay: @escaping (ListenedPlay) -> Void = { _ in }
    ) {
        self.onPlaybackFilesChanged = onPlaybackFilesChanged
        self.onPlay = onPlay
        configurePlayerObservers()
        nowPlaying.onArtworkLoaded = { [weak self] in self?.refreshNowPlayingInfo() }
        configureRemoteCommands()
        configureInterruptionHandling()
    }

    func togglePlayback(for track: Track, serverURL: URL) async throws {
        errorMessage = nil

        if currentTrackID == track.id, !queue.isEmpty {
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
        queue.setPending(Array(tracks[startIndex...]))
        pendingServerURL = serverURL

        let initialBatch = queue.takePendingBatch()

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
        streamRetry.cancel()
        preparationTask?.cancel()
        preparationTask = nil
        isPlayingOffline = false
        player.pause()
        player.removeAllItems()
        queue.reset()
        queuedTrackIDs = []
        pendingServerURL = nil
        currentTrackID = nil
        currentTrack = nil
        errorMessage = nil
        isPlaying = false
        autoplayTriggerTrack = nil
        progress.reset()
        listeningTracker = ListeningTracker()
        nowPlaying.clear()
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
        queue.replace(with: entries, startAt: startIndex)
        queuedTrackIDs = queue.entryIDs

        player.removeAllItems()
        for entry in queue.remainingEntries {
            player.insert(AVPlayerItem(url: entry.playbackURL), after: nil)
        }

        currentTrackID = entries[startIndex].track.id
        currentTrack = entries[startIndex].track
        reportPlaybackFiles()
    }

    private func reportPlaybackFiles() {
        // Previous tracks can still be replayed while the queue is active.
        onPlaybackFilesChanged(Set(queue.entries.map(\.playbackURL).filter(\.isFileURL)))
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
                if player.timeControlStatus == .playing { self?.streamRetry.resetAttempts() }
                self?.refreshNowPlayingInfo()
            }
        }

        playbackEndedObserver = NotificationCenter.default.addObserver(
            forName: AVPlayerItem.didPlayToEndTimeNotification,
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
            forName: AVPlayerItem.failedToPlayToEndTimeNotification,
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
                    } else if let track = self.queue.current?.track {
                        self.progress.totalDuration = track.playbackDurationSeconds ?? 0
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
        let track = queue.current?.track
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
        nowPlaying.configureRemoteCommands(
            NowPlayingController.Handlers(
                play: { [weak self] in self?.resume() },
                pause: { [weak self] in self?.pause() },
                next: { [weak self] in self?.skipToNextTrack() ?? .commandFailed },
                previous: { [weak self] in self?.skipToPreviousTrack() ?? .commandFailed },
                seek: { [weak self] seconds in self?.seek(to: seconds) }
            )
        )
    }

    func skipToNext() {
        _ = skipToNextTrack()
    }

    func skipToPrevious() {
        _ = skipToPreviousTrack()
    }

    func skipToIndex(_ index: Int) {
        // Past the prepared entries: start a queue from that track, keeping Autoplay's marks.
        if index >= queue.entries.count, !isPlayingOffline, queue.allTracks.indices.contains(index),
           let serverURL = pendingServerURL {
            let rest = Array(queue.allTracks[index...])
            let autoplay = queue.autoplayIDs
            Task {
                try? await play(tracks: rest, serverURL: serverURL)
                queue.markAutoplay(rest.filter { autoplay.contains($0.id) })
            }
            return
        }
        guard queue.jump(to: index) else { return }
        reloadPlayerItemsFromCurrent()
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
        prepareMoreIfNeeded()
    }

    private func reloadPlayerItemsFromCurrent() {
        player.removeAllItems()
        for entry in queue.remainingEntries {
            player.insert(AVPlayerItem(url: entry.playbackURL), after: nil)
        }
        currentTrackID = queue.current?.track.id
        currentTrack = queue.current?.track
    }

    private func skipToNextTrack() -> MPRemoteCommandHandlerStatus {
        if queue.advance() {
            player.advanceToNextItem()
            currentTrackID = queue.current?.track.id
            currentTrack = queue.current?.track
            player.play()
            updatePlaybackState()
            refreshNowPlayingInfo()
            prepareMoreIfNeeded()
            return .success
        } else if !queue.pending.isEmpty {
            prepareMoreIfNeeded()
            return .success
        }
        return .commandFailed
    }

    private func skipToPreviousTrack() -> MPRemoteCommandHandlerStatus {
        guard !queue.isEmpty else { return .commandFailed }

        if player.currentTime().seconds > 3 || !queue.stepBack() {
            player.seek(to: .zero)
            refreshNowPlayingInfo()
            return .success
        }

        reloadPlayerItemsFromCurrent()
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
        return .success
    }

    private func synchronizeCurrentTrack(with item: AVPlayerItem?) {
        guard item != nil else {
            if queue.isEmpty {
                currentTrackID = nil
                currentTrack = nil
            }
            refreshNowPlayingInfo()
            return
        }

        guard let expected = queue.current?.track else { return }
        if currentTrackID != expected.id {
            currentTrackID = expected.id
            currentTrack = expected
        }
        refreshNowPlayingInfo()
    }

    private func handlePlaybackEnded() {
        if queue.advance() {
            currentTrackID = queue.current?.track.id
            currentTrack = queue.current?.track
            updatePlaybackState()
            refreshNowPlayingInfo()
            prepareMoreIfNeeded()
        } else if !queue.pending.isEmpty {
            queue.advancePastPrepared()
            prepareMoreIfNeeded()
        } else if repeatsQueue, !queue.isEmpty {
            _ = queue.jump(to: 0)
            reloadPlayerItemsFromCurrent()
            player.play()
            updatePlaybackState()
            refreshNowPlayingInfo()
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

    func appendPendingTracks(_ tracks: [Track], serverURL: URL, isAutoplay: Bool = false) {
        guard !isPlayingOffline else { return }
        autoplayTriggerTrack = nil
        guard !tracks.isEmpty else { return }

        if currentTrack == nil, queue.isEmpty {
            Task {
                try? await play(tracks: tracks, startingAt: 0, serverURL: serverURL)
            }
        } else {
            let newTracks = queue.newTracks(from: tracks)
            guard !newTracks.isEmpty else { return }
            if isAutoplay { queue.markAutoplay(newTracks) }
            queue.appendPending(newTracks)
            pendingServerURL = serverURL
            prepareMoreIfNeeded()
        }
    }

    private func prepareMoreIfNeeded() {
        guard !isPlayingOffline else { return }
        guard queue.needsMoreEntries else { return }

        guard !queue.pending.isEmpty else {
            if queue.itemsAhead <= 1, autoplayTriggerTrack == nil, let seed = currentTrack {
                autoplayTriggerTrack = seed
            }
            return
        }

        guard preparationTask == nil, let serverURL = pendingServerURL else { return }
        let batch = queue.takePendingBatch()

        preparationTask = Task {
            guard !Task.isCancelled else { return }
            let entries = (try? await prepareQueueEntries(for: batch, serverURL: serverURL)) ?? []
            guard !Task.isCancelled else { return }
            defer { if !Task.isCancelled { preparationTask = nil } }
            queue.append(entries)
            queuedTrackIDs = queue.entryIDs
            for entry in entries {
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
        if retryDroppedStream(after: error) { return }
        let message = error?.localizedDescription ?? "Playback failed."
        stop()
        errorMessage = AudioPlayerError.playbackFailed(message).localizedDescription
    }

    /// Reloads the current streamed track and seeks back to where it dropped;
    /// AVPlayer then issues a Range request. Returns false when the failure
    /// is not a network one or the retries are spent.
    private func retryDroppedStream(after error: Error?) -> Bool {
        guard let entry = queue.current else { return false }
        let position = progress.elapsedTime
        return streamRetry.retry(
            after: error,
            url: entry.playbackURL,
            pause: { player.pause() },
            resume: { [weak self] in
                guard let self, self.queue.current?.id == entry.id else { return }
                self.player.removeAllItems()
                for queued in self.queue.remainingEntries {
                    self.player.insert(AVPlayerItem(url: queued.playbackURL), after: nil)
                }
                let target = CMTime(seconds: position, preferredTimescale: 600)
                await self.player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero)
                self.player.play()
                self.updatePlaybackState()
                self.refreshNowPlayingInfo()
            }
        )
    }

    private func refreshNowPlayingInfo() {
        nowPlaying.refresh(
            queue.current.map { entry in
                NowPlayingController.Snapshot(
                    entry: entry,
                    index: queue.currentIndex,
                    count: queue.entries.count,
                    isPlaying: isPlaying,
                    elapsed: player.currentTime().seconds,
                    artworkURL: isPlayingOffline ? nil : entry.track.albumArtURL(relativeTo: pendingServerURL),
                    loadsArtwork: !isPlayingOffline
                )
            }
        )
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
        queue.hasNext
    }

    var queueTracks: [Track] {
        queue.allTracks
    }

    var currentQueueIndex: Int {
        queue.currentIndex
    }

    func resume() {
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
    }

    /// What Autoplay fetched and the queue still holds.
    var autoplayTrackIDs: Set<String> { queue.autoplayIDs }

    /// Before an edit: an unfinished preparation goes back to pending, so positions hold.
    private func cancelPreparation() {
        preparationTask?.cancel()
        preparationTask = nil
        queue.cancelPreparation()
    }

    /// Rebuilds the player items after the current one from the queue, and prepares more.
    private func resyncAhead() {
        for item in player.items().dropFirst() { player.remove(item) }
        for entry in queue.entries.dropFirst(queue.currentIndex + 1) {
            player.insert(AVPlayerItem(url: entry.playbackURL), after: nil)
        }
        queuedTrackIDs = queue.entryIDs
        prepareMoreIfNeeded()
    }

    /// Queues tracks to play right after the current one.
    func playNext(_ tracks: [Track], serverURL: URL) {
        guard !isPlayingOffline else { return }
        guard currentTrack != nil || !queue.isEmpty else {
            Task { try? await play(tracks: tracks, startingAt: 0, serverURL: serverURL) }
            return
        }
        autoplayTriggerTrack = nil
        cancelPreparation()
        guard queue.insertNext(tracks) else { return }
        pendingServerURL = serverURL
        resyncAhead()
    }

    /// Reorders upcoming tracks: `from` and `to` are positions in `queueTracks`.
    func moveInQueue(from: Int, to: Int) {
        cancelPreparation()
        guard queue.move(from: from, to: to) else {
            prepareMoreIfNeeded()
            return
        }
        resyncAhead()
    }

    /// Reshuffles what is still to play; the current track stays.
    func shuffleUpcoming() {
        guard !isPlayingOffline else { return }
        cancelPreparation()
        queue.shuffleAhead()
        resyncAhead()
    }

    func removeFromQueue(at index: Int) {
        cancelPreparation()
        defer { prepareMoreIfNeeded() }
        let (removed, itemOffset) = queue.remove(at: index)
        guard removed else { return }
        guard let itemOffset else { return }
        let items = player.items()
        if itemOffset < items.count {
            player.remove(items[itemOffset])
        }
        queuedTrackIDs = queue.entryIDs
        reportPlaybackFiles()
    }

    func seek(to seconds: Double) {
        guard seconds.isFinite, seconds >= 0 else { return }

        let duration = progress.totalDuration
        let targetSeconds = duration > 0 ? min(seconds, duration) : seconds
        let targetTime = CMTime(seconds: targetSeconds, preferredTimescale: 600)
        progress.elapsedTime = targetSeconds

        player.seek(to: targetTime, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.refreshNowPlayingInfo()
            }
        }
    }

    /// The session going inactive because another app took over is the start of an
    /// interruption; the system later recommends whether to resume.
    private func configureInterruptionHandling() {
        let session = AVAudioSession.sharedInstance()
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.didBecomeInactiveNotification,
            object: session,
            queue: .main
        ) { [weak self] notification in
            MainActor.assumeIsolated {
                self?.handleSessionInactive(notification)
            }
        }
        resumptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.resumptionRecommendationNotification,
            object: session,
            queue: .main
        ) { [weak self] notification in
            MainActor.assumeIsolated {
                self?.handleResumptionRecommendation(notification)
            }
        }
    }

    private func handleSessionInactive(_ notification: Notification) {
        guard let context = notification.userInfo?[AVAudioSession.deactivationContextKey] as? AVAudioSession.DeactivationContext,
              context.source == .system,
              context.interruptionContext != nil else {
            return
        }
        wasPlayingBeforeInterruption = isPlaying
    }

    private func handleResumptionRecommendation(_ notification: Notification) {
        guard wasPlayingBeforeInterruption else { return }
        wasPlayingBeforeInterruption = false

        guard let context = notification.userInfo?[AVAudioSession.resumptionContextKey] as? AVAudioSession.ResumptionContext,
              context.recommendation == .shouldResume else {
            return
        }
        player.play()
        updatePlaybackState()
        refreshNowPlayingInfo()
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
        if let resumptionObserver {
            NotificationCenter.default.removeObserver(resumptionObserver)
        }
        if let timeObserverToken {
            player.removeTimeObserver(timeObserverToken)
        }
    }
}
