import Combine
import Foundation
import GroovenetAPI

@MainActor
final class OfflinePlaylistStore: ObservableObject {
    static let shared = OfflinePlaylistStore(
        directory: URL.applicationSupportDirectory.appendingPathComponent("OfflinePlaylists"),
        enqueue: { OfflineAudioSession.shared.download(from: $0, key: $1) },
        cancel: { OfflineAudioSession.shared.cancel(transferID: $0) }
    )

    @Published private var playlists: [SavedPlaylist] = []
    @Published private var downloadProgress: Double?
    @Published private(set) var loadError: Error?
    @Published private var transferError: Error?
    @Published private var reconnecting = true
    @Published private var preparation: Preparation?

    var isBusy: Bool { reconnecting || preparation != nil || downloadProgress != nil }

    private struct Preparation {
        let id: UUID
        let playlist: SavedPlaylist
    }

    private struct Transfer: Codable {
        let id: UUID
        let candidate: SavedPlaylist
        let previous: SavedPlaylist?
    }

    private struct Audio {
        let track: Track
        let source: URL
        let destination: URL
    }

    private let snapshots: OfflinePlaylistSnapshots
    private let journal: URL
    private let enqueue: (URL, String) -> Int
    private let cancel: (UUID) -> Void
    private var playbackFiles: Set<URL> = []
    private var transfer: Transfer?
    private var remaining: [String: Audio] = [:]
    private var audioCount = 0
    private var active: [String: OfflineAudioTask] = [:]
    private var completedWhileReconnecting: Set<Int> = []
    private var refreshingPinnedPlaylists = false
    private var idleWaiter: CheckedContinuation<Void, Never>?

    init(directory: URL, enqueue: @escaping (URL, String) -> Int, cancel: @escaping (UUID) -> Void) {
        snapshots = OfflinePlaylistSnapshots(directory: directory)
        journal = directory.appendingPathComponent("pending-audio.json")
        self.enqueue = enqueue
        self.cancel = cancel
        loadPlaylists()
        if loadError == nil, let data = try? Data(contentsOf: journal),
           let pending = try? JSONDecoder().decode(Transfer.self, from: data),
           let current = latestCopy(of: pending.candidate),
           current == pending.candidate || current == pending.previous {
            restore(pending)
        }
    }

    func loadPlaylists() {
        do {
            playlists = try snapshots.load()
            loadError = nil
        } catch {
            loadError = error
        }
    }

    func savedPlaylists(serverURL: URL?) -> [SavedPlaylist] {
        snapshots.playlists(on: serverURL, from: playlists)
    }

    func latestCopy(of playlist: SavedPlaylist) -> SavedPlaylist? {
        playlists.last { $0.matchesScope(of: playlist) }
    }

    func progress(for playlist: SavedPlaylist) -> Double? {
        if preparation?.playlist.matchesScope(of: playlist) == true { return 0 }
        return transfer?.candidate.matchesScope(of: playlist) == true ? downloadProgress : nil
    }

    func error(for playlist: SavedPlaylist) -> Error? {
        transfer?.candidate.matchesScope(of: playlist) == true ? transferError : nil
    }

    func save(_ playlist: Playlist, tracks: [Track], serverURL: URL) throws {
        guard !isBusy else { return }
        // A copy kept with bare references would show and play nothing for them offline (#1618).
        let unavailable = tracks.filter(\.isUnavailable).count
        guard unavailable == 0 else { throw OfflineSaveError.unavailableTracks(unavailable) }
        let saved = SavedPlaylist(id: playlist.id, name: playlist.name, serverURL: serverURL, tracks: tracks)
        if let existing = latestCopy(of: saved) {
            try downloadMissingAudio(for: existing)
            return
        }
        // Before re-pinning, clear any ignored journal left by an interrupted removal.
        if transfer == nil { try clearJournal() }
        playlists = try snapshots.save(saved)
        loadError = nil
        try start(Transfer(id: UUID(), candidate: saved, previous: nil))
    }

    func refresh(_ playlist: SavedPlaylist, using client: APIClient? = nil) async throws {
        guard !isBusy, latestCopy(of: playlist) == playlist else { return }
        let id = UUID()
        preparation = Preparation(id: id, playlist: playlist)
        defer {
            if preparation?.id == id {
                preparation = nil
                reclaimAudio()
                resumeRefreshWhenIdle()
            }
        }
        let candidate: SavedPlaylist
        do {
            candidate = try await snapshots.prepareRefresh(
                playlist, using: client ?? APIClient(serverURL: playlist.serverURL)
            )
        } catch {
            guard preparation?.id == id else { return }
            throw error
        }
        guard preparation?.id == id else { return }
        try Task.checkCancellation()
        if candidate == playlist, transfer == nil, candidate.tracks.allSatisfy({
            snapshots.missingAudio(for: $0, in: candidate) == nil
        }) { return }
        try start(Transfer(id: id, candidate: candidate, previous: playlist))
    }

    func refreshPinnedPlaylists(serverURL: URL?, using client: APIClient? = nil) async {
        reclaimAudio()
        guard !refreshingPinnedPlaylists, let serverURL else { return }
        let pinned = savedPlaylists(serverURL: serverURL)
        guard !pinned.isEmpty else { return }

        refreshingPinnedPlaylists = true
        defer { refreshingPinnedPlaylists = false }
        let client = client ?? APIClient(serverURL: serverURL)

        for playlist in pinned {
            await waitUntilIdle()
            guard let current = latestCopy(of: playlist) else { continue }
            do {
                try await refresh(current, using: client)
            } catch APIError.networkError {
                // All remaining playlists use this server. Try again on the next foreground visit.
                return
            } catch {
                // A playlist-specific failure should leave its saved copy playable.
                continue
            }
        }
        // Keep coalescing foreground events until the final transfer finishes.
        await waitUntilIdle()
    }

    private func waitUntilIdle() async {
        while isBusy {
            await withCheckedContinuation { idleWaiter = $0 }
        }
    }

    private func resumeRefreshWhenIdle() {
        guard !isBusy else { return }
        let waiter = idleWaiter
        idleWaiter = nil
        waiter?.resume()
    }

    func downloadMissingAudio(for playlist: SavedPlaylist) throws {
        guard !isBusy, let current = latestCopy(of: playlist) else { return }
        try start(Transfer(id: UUID(), candidate: current, previous: nil))
    }

    func remove(_ playlist: SavedPlaylist) throws {
        // Publish the durable index first. Relaunch can only restore a transfer for a saved copy.
        playlists = try snapshots.remove(playlist)
        loadError = nil
        if preparation?.playlist.matchesScope(of: playlist) == true { preparation = nil }
        if let transfer, transfer.candidate.matchesScope(of: playlist) {
            self.transfer = nil
            remaining = [:]
            active = [:]
            downloadProgress = nil
            transferError = nil
            try? clearJournal()
            cancel(transfer.id)
        }
        reclaimAudio()
        resumeRefreshWhenIdle()
    }

    func playbackQueueChanged(_ files: Set<URL>) {
        guard playbackFiles != files else { return }
        playbackFiles = files
        reclaimAudio()
    }

    private func reclaimAudio() {
        // Until the server responds, a refresh can still reuse any cached file in its scope.
        guard preparation == nil else { return }
        try? snapshots.reclaimUnusedAudio(retaining: playbackFiles, pending: transfer?.candidate)
    }

    func localAudioURL(for track: Track, in playlist: SavedPlaylist) -> URL? {
        snapshots.localAudioURL(for: track, in: playlist)
    }

    /// Reattach to matching tasks, keeping one per file and cancelling stale tasks in the session.
    func reconcile(_ tasks: [OfflineAudioTask]) -> Set<Int> {
        for task in tasks {
            guard let key = task.key, active[key] == nil, matches(task),
                  !completedWhileReconnecting.contains(task.id) else { continue }
            active[key] = task
        }
        completedWhileReconnecting = []
        reconnecting = false
        updateTransfer()
        return Set(active.values.map(\.id))
    }

    func didWrite(_ task: OfflineAudioTask) {
        guard let key = task.key, active[key]?.id == task.id else { return }
        active[key] = task
        let progress = fractionComplete
        if progress > (downloadProgress ?? 0) + 0.01 { downloadProgress = progress }
    }

    func didDownload(_ task: OfflineAudioTask, location: URL, status: Int?) {
        guard let key = task.key, let audio = remaining[key], let transfer, matches(task) else { return }
        do {
            if snapshots.localAudioURL(for: audio.track, in: transfer.candidate) == nil {
                try installAudio(from: location, status: status, at: audio.destination)
            }
            remaining.removeValue(forKey: key)
            if !reconnecting { updateTransfer() }
        } catch {
            transferError = error
        }
    }

    private func installAudio(from location: URL, status: Int?, at url: URL) throws {
        guard let status, (200 ..< 300).contains(status) else { throw APIError.invalidResponse }
        let values = try location.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true, (values.fileSize ?? 0) > 0 else { throw TransferError.incomplete }

        let files = FileManager.default
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        if files.fileExists(atPath: url.path) { try files.removeItem(at: url) }
        try files.moveItem(at: location, to: url)
        try? files.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                                 ofItemAtPath: url.path)
        var destination = url
        var backup = URLResourceValues()
        backup.isExcludedFromBackup = true
        try? destination.setResourceValues(backup)
    }

    func didComplete(_ task: OfflineAudioTask, error: Error?) {
        guard let key = task.key, active[key]?.id == task.id || (reconnecting && matches(task)) else { return }
        if reconnecting { completedWhileReconnecting.insert(task.id) }
        if remaining[key] != nil, let error { transferError = error }
        active.removeValue(forKey: key)
        if !reconnecting { updateTransfer() }
    }

    private func matches(_ task: OfflineAudioTask) -> Bool {
        guard let key = task.key, let audio = remaining[key], audio.source == task.source else { return false }
        return active[key].map { $0.id == task.id } ?? true
    }

    private func start(_ pending: Transfer) throws {
        try FileManager.default.createDirectory(at: journal.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(pending).write(to: journal, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        restore(pending)
        transferError = nil
        for (key, audio) in remaining {
            let id = enqueue(audio.source, key)
            active[key] = OfflineAudioTask(id: id, key: key, source: audio.source, fraction: 0)
        }
        updateTransfer()
    }

    private func clearJournal() throws {
        do {
            try FileManager.default.removeItem(at: journal)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            // There is no pending transfer.
        }
    }

    private func restore(_ pending: Transfer) {
        transfer = pending
        remaining = [:]
        var seen: Set<String> = []
        for (index, track) in pending.candidate.tracks.enumerated() {
            guard let filename = track.audioFilename, seen.insert(filename).inserted,
                  let audio = snapshots.missingAudio(for: track, in: pending.candidate),
                  let source = DownloadService.audioURL(filename: filename, serverURL: pending.candidate.serverURL) else { continue }
            // The key follows the journal's track order and survives app container relocation.
            remaining["\(pending.id.uuidString)/\(index)"] = Audio(
                track: track, source: source, destination: audio.destination
            )
        }
        audioCount = seen.count
    }

    private var fractionComplete: Double {
        guard audioCount > 0 else { return 1 }
        let partial = active.reduce(0.0) { sum, entry in
            sum + (remaining[entry.key] == nil ? 0 : entry.value.fraction)
        }
        return (Double(audioCount - remaining.count) + partial) / Double(audioCount)
    }

    private func updateTransfer() {
        defer { resumeRefreshWhenIdle() }
        guard let transfer else {
            reclaimAudio()
            return
        }
        if !active.isEmpty {
            downloadProgress = fractionComplete
            return
        }

        downloadProgress = nil
        do {
            guard transfer.candidate.tracks.allSatisfy({
                snapshots.missingAudio(for: $0, in: transfer.candidate) == nil
            }) else { throw transferError ?? TransferError.incomplete }

            if let previous = transfer.previous {
                playlists = try snapshots.commitRefresh(transfer.candidate, replacing: previous)
                loadError = nil
            }
            try clearJournal()
            self.transfer = nil
            transferError = nil
        } catch {
            // Keep the journal so even a late completion can finish after reconciliation.
            transferError = error
        }
        reclaimAudio()
    }

    private enum TransferError: LocalizedError {
        case incomplete

        var errorDescription: String? {
            "Some playlist audio could not be downloaded."
        }
    }
}

/// Why a playlist can't be kept offline yet.
enum OfflineSaveError: LocalizedError, Equatable {
    /// Some entries' details did not load, so the copy would be incomplete.
    case unavailableTracks(Int)

    var errorDescription: String? {
        switch self {
        case let .unavailableTracks(count):
            let tracks = count == 1 ? "1 track" : "\(count) tracks"
            return "\(tracks) in this playlist could not be loaded. Try again in a moment."
        }
    }
}
