import CoreGraphics
import Foundation
import GroovenetAPI
import NowPlaying
import Observation
import os

nonisolated let lockScreenLog = Logger(subsystem: "groovenet.DJPlaylist-Mobile", category: "lock-screen")

/// Finds and loads a session's cover. The extension looks the cover up itself when the
/// attributes have none, which happens after a skip from the lock screen with the app suspended.
nonisolated struct PlayerSessionArtwork: Sendable {
    let resolve: @Sendable (_ server: URL, _ trackID: String, _ friendID: Int) async throws -> URL?
    let load: @Sendable (URL) async throws -> Data
    /// Covers the app prepared; read before anything is decoded here.
    var thumbnails = CoverThumbnails(directory: nil)

    /// Where a session's cover is: what the app resolved, or a lookup.
    func coverURL(for attributes: PlayerSessionAttributes) async throws -> URL {
        let url: URL?
        if let known = attributes.artworkURL.flatMap(URL.init(string:)) {
            url = known
        } else if let server = URL(string: attributes.serverURL) {
            url = try await resolve(server, attributes.trackID, attributes.friendID)
        } else {
            url = nil
        }
        guard let url else {
            lockScreenLog.error("lock-screen cover for \(attributes.trackID, privacy: .public): no URL")
            throw ArtworkRepresentation.ArtworkRepresentationError.noRepresentationAvailable
        }
        return url
    }

    /// What the system gets. The thumbnail the app prepared when there is one: reading it takes
    /// no memory worth counting. Otherwise the cover is downloaded and decoded here, which the
    /// extension's ~2 MB of headroom may not survive.
    func cover(for attributes: PlayerSessionAttributes, size: CGSize) async throws -> ArtworkRepresentation {
        do {
            let url = try await coverURL(for: attributes)
            if let thumbnail = thumbnails.read(url) {
                lockScreenLog.info("lock-screen cover \(url.absoluteString, privacy: .public): thumbnail \(thumbnail.count) bytes for \(Int(size.width))x\(Int(size.height))")
                return try ArtworkRepresentation(data: thumbnail)
            }
            lockScreenLog.info("lock-screen cover \(url.absoluteString, privacy: .public): no thumbnail, decoding here")
            // JPEG data, not the CGImage: `ArtworkRepresentation(cgImage:)` threw
            // `noRepresentationAvailable` for the decoded thumbnail, and PNG data did too.
            let image = try await image(at: url, for: attributes, size: size)
            return try ArtworkRepresentation(data: try ArtworkDownscaler.jpegData(from: image))
        } catch {
            lockScreenLog.error("lock-screen cover for \(attributes.trackID, privacy: .public) failed: \(String(describing: error), privacy: .public)")
            throw error
        }
    }

    /// The cover downloaded and shrunk here, for a size the system asked for.
    func image(for attributes: PlayerSessionAttributes, size: CGSize) async throws -> CGImage {
        try await image(at: try await coverURL(for: attributes), for: attributes, size: size)
    }

    private func image(at url: URL, for attributes: PlayerSessionAttributes, size: CGSize) async throws -> CGImage {
        let data = try await load(url)
        let limit = ArtworkDownscaler.maxPixels(for: size, availableBytes: Int(os_proc_available_memory()))
        // If the extension is killed mid-decode nothing else gets logged: this says how close to its limit it was.
        lockScreenLog.info("lock-screen cover decode start: \(data.count) bytes, source \(ArtworkDownscaler.pixelSize(of: data).map { "\(Int($0.width))x\(Int($0.height))" } ?? "unreadable", privacy: .public), asked \(Int(size.width))x\(Int(size.height)), limit \(limit), memory left \(os_proc_available_memory() / 1024) KB")
        let image = try ArtworkDownscaler.downscale(data, maxPixels: limit)
        lockScreenLog.info("lock-screen cover \(url.absoluteString, privacy: .public): \(image.width)x\(image.height) for \(Int(size.width))x\(Int(size.height))")
        return image
    }

    /// Remembers the covers it found. The system asks again at every size (Control Center zoom)
    /// and the extension is relaunched often; a lookup and a 500 KB download each time leave the
    /// card blank while they run (#1551). Misses aren't remembered.
    static func memoizing(
        _ resolve: @escaping @Sendable (URL, String, Int) async throws -> URL?
    ) -> @Sendable (URL, String, Int) async throws -> URL? {
        let found = LockedCache<String, URL>()
        return { server, trackID, friendID in
            let key = "\(server.absoluteString)|\(trackID)#\(friendID)"
            if let hit = found[key] { return hit }
            let url = try await resolve(server, trackID, friendID)
            if let url { found[key] = url }
            return url
        }
    }

    /// Downloads go through a disk cache, so a cover is fetched once however often it's asked for.
    static func makeCoverSession() -> URLSession {
        let configuration = URLSessionConfiguration.default
        // Disk only: the extension has about 2 MB to spare, so nothing is kept in memory.
        configuration.urlCache = URLCache(memoryCapacity: 0, diskCapacity: 64 << 20)
        configuration.requestCachePolicy = .returnCacheDataElseLoad
        configuration.timeoutIntervalForRequest = 20
        return URLSession(configuration: configuration)
    }

    static func live(credentials: PairedCredentials = PairedCredentials()) -> PlayerSessionArtwork {
        let session = makeCoverSession()
        var artwork = PlayerSessionArtwork(
            resolve: memoizing { server, trackID, friendID in
                guard credentials.token(for: server) != nil else { return nil }
                let track = try await APIClient(serverURL: server).fetchTrackDetail(trackID: trackID, friendID: friendID)
                return track.albumArtURL(relativeTo: server)
            },
            load: { url in
                let (data, response) = try await session.data(from: url)
                let status = (response as? HTTPURLResponse)?.statusCode
                lockScreenLog.info("lock-screen cover \(url.absoluteString, privacy: .public): HTTP \(status ?? -1), \(data.count) bytes")
                guard status.map({ (200..<300).contains($0) }) ?? true else { throw PlayerSessionError.artworkUnavailable(status: status) }
                return data
            }
        )
        artwork.thumbnails = CoverThumbnails()
        return artwork
    }
}

nonisolated final class LockedCache<Key: Hashable & Sendable, Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [Key: Value] = [:]

    subscript(key: Key) -> Value? {
        get { lock.withLock { values[key] } }
        set { lock.withLock { values[key] = newValue } }
    }
}

/// One house player on the lock screen and in Control Center (#1542), as the extension hands
/// it to the system. The app and (from #1550) pushes update it; its commands go straight to
/// the player, and each reply refreshes the card.
@Observable
final class PlayerRemoteSession: RemoteMediaSessionRepresentable {
    let id: String
    private(set) var attributes: PlayerSessionAttributes
    @ObservationIgnored private let commander: PlayerSessionCommander
    @ObservationIgnored private let artwork: PlayerSessionArtwork
    @ObservationIgnored private let tokens: any NowPlayingPushTokenSink
    @ObservationIgnored private var tokenTask: Task<Void, Never>?

    init(
        attributes: PlayerSessionAttributes,
        commander: PlayerSessionCommander,
        artwork: PlayerSessionArtwork,
        tokens: any NowPlayingPushTokenSink
    ) {
        id = attributes.id
        self.attributes = attributes
        self.commander = commander
        self.artwork = artwork
        self.tokens = tokens
    }

    deinit { tokenTask?.cancel() }

    /// Reports this session's update token, now and whenever it changes (#1550 uses it).
    func observePushTokens() {
        guard tokenTask == nil else { return }
        let tokens = tokens
        let sessionID = id
        let playerID = attributes.playerID
        tokenTask = Task { [weak self] in
            if let token = self?.pushToken { await tokens.sessionTokenChanged(token, sessionID: sessionID, playerID: playerID) }
            guard let updates = self?.pushTokenUpdates else { return }
            for await token in updates {
                await tokens.sessionTokenChanged(token, sessionID: sessionID, playerID: playerID)
            }
        }
    }

    /// New attributes from the app or a push. An older revision, from a message overtaken by
    /// a command's reply, is ignored.
    func update(_ attributes: PlayerSessionAttributes) {
        guard attributes.id == id, attributes.revision >= self.attributes.revision else { return }
        self.attributes = attributes
    }

    // MARK: What the system shows

    /// The server is in the ID: the system caches covers by it, and the same track after
    /// re-pairing with another server is a different cover (a failed load must not stick).
    static func artworkID(for attributes: PlayerSessionAttributes) -> String {
        "\(attributes.serverURL)|\(attributes.trackID)#\(attributes.friendID)"
    }

    var content: (any MediaContentRepresentable)? {
        let attributes = attributes
        let artwork = artwork
        let cover = Artwork(id: Self.artworkID(for: attributes)) { size in
            try await artwork.cover(for: attributes, size: size)
        }
        return MusicContent(
            id: attributes.entryID,
            songTitle: attributes.title,
            artistName: attributes.artist,
            albumName: attributes.playerName,
            type: .audio,
            duration: attributes.duration.map { .finite($0) },
            artwork: cover
        )
    }

    var playbackSnapshot: MediaPlaybackSnapshot? {
        MediaPlaybackSnapshot(
            state: Self.playbackState(attributes.status),
            elapsedTime: attributes.position,
            timestamp: Date(timeIntervalSince1970: attributes.positionTimestamp)
        )
    }

    static func playbackState(_ status: PlayerSessionAttributes.Status) -> MediaPlaybackSnapshot.PlaybackState {
        switch status {
        case .playing: return .playing()
        case .loading: return .buffering
        case .paused: return .paused
        case .interrupted: return .interrupted
        }
    }

    var commands: [MediaCommand] {
        [
            .play { [weak self] in try await self?.perform(.play) },
            .pause { [weak self] in try await self?.perform(.pause) },
            .togglePlayPause { [weak self] in try await self?.perform(.togglePlayPause) },
            .next { [weak self] in try await self?.perform(.next) }.enabled(attributes.hasNext),
            .previous { [weak self] in try await self?.perform(.previous) }.enabled(attributes.hasPrevious),
            .seekToPosition { [weak self] seconds in try await self?.perform(.seek(seconds)) },
        ]
    }

    var devices: [MediaDevice] {
        [
            MediaDevice(
                id: attributes.playerID,
                name: attributes.playerName,
                type: .speaker,
                capabilities: [
                    .absoluteVolume(Float(attributes.volume)) { [weak self] level in
                        try await self?.perform(.volume(Double(level)))
                    },
                ]
            ),
        ]
    }

    // MARK: Commands

    /// Sends a control to the player and shows its reply. A failure reaches the system,
    /// which shows the control as failed.
    func perform(_ command: PlayerSessionCommand) async throws {
        guard let server = URL(string: attributes.serverURL) else { throw PlayerSessionError.notPaired }
        let request = command.serverCommand(current: attributes)
        do {
            let player = try await commander.send(server, attributes.playerID, request)
            apply(player, server: server)
        } catch {
            lockScreenLog.error("lock-screen command \(request.type.rawValue, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
            throw error
        }
    }

    /// The player's state after a command. When it stopped, the card keeps its last state
    /// until the app or a push ends the session.
    private func apply(_ player: ServerPlayer, server: URL) {
        guard var next = PlayerSessionAttributes(player: player, serverURL: server, artworkURL: nil) else { return }
        if next.trackID == attributes.trackID, next.friendID == attributes.friendID {
            next.artworkURL = attributes.artworkURL
        }
        update(next)
    }
}
