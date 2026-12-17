import ExtensionFoundation
import Foundation
import GroovenetAPI
import NowPlaying
import Observation
import os

/// SPIKE (#1542): the remote-media extension. Holds its own SSE connection to the player so
/// we can see whether it stays current while the app is suspended. Logs everything under
/// the `groovenet.spike` subsystem.
let spikeLog = Logger(subsystem: "groovenet.spike", category: "extension")

@main
struct PlayerSessionExtension: RemoteMediaSessionExtension {
    var configuration: RemoteMediaSessionExtensionConfiguration<Self> {
        RemoteMediaSessionExtensionConfiguration(extension: self)
    }

    init() {
        spikeLog.notice("extension init pid=\(ProcessInfo.processInfo.processIdentifier)")
    }

    func session(_ attributes: PlayerSessionAttributes) async throws -> PlayerRemoteSession {
        spikeLog.notice("session(_:) id=\(attributes.id) title=\(attributes.title)")
        return PlayerRemoteSession(attributes: attributes)
    }
}

@Observable
final class PlayerRemoteSession: RemoteMediaSessionRepresentable {
    let id: String
    var attributes: PlayerSessionAttributes
    @ObservationIgnored private var unsubscribe: ServerPlayerUnsubscribe?
    @ObservationIgnored private let client: ServerPlayerClient?

    init(attributes: PlayerSessionAttributes) {
        id = attributes.id
        self.attributes = attributes
        client = URL(string: attributes.serverURL).map { ServerPlayerClient(serverURL: $0) }
        connect()
        Task { [weak self] in
            guard let self else { return }
            if let token = self.pushToken { spikeLog.notice("session push token \(token.count) bytes") }
            for await token in self.pushTokenUpdates {
                spikeLog.notice("session push token update \(token.map { String(format: "%02x", $0) }.joined())")
            }
        }
    }

    private func connect() {
        guard let client else { return }
        spikeLog.notice("SSE connect \(self.attributes.playerID)")
        unsubscribe = client.subscribe(
            attributes.playerID,
            onEvent: { [weak self] event in
                guard let self, case let .snapshot(snapshot) = event else { return }
                self.apply(snapshot.player)
            },
            onDisconnect: { [weak self] error in
                spikeLog.notice("SSE disconnect \(String(describing: error))")
                Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .seconds(2))
                    self?.connect()
                }
            }
        )
    }

    private func apply(_ player: ServerPlayer) {
        let entry = player.state.queue.first { $0.id == player.state.currentEntryID }
        attributes.title = entry?.title ?? "Nothing playing"
        attributes.artist = entry?.artist ?? ""
        attributes.isPlaying = player.state.status == .playing
        attributes.elapsed = player.state.position
        attributes.duration = player.state.duration ?? 0
        attributes.timestamp = Date()
        attributes.volume = Float(player.state.volume / 100)
        attributes.revision = player.revision
        spikeLog.notice("SSE snapshot rev=\(player.revision) title=\(self.attributes.title) status=\(player.state.status.rawValue)")
    }

    func update(_ attributes: PlayerSessionAttributes) {
        spikeLog.notice("update(_:) rev=\(attributes.revision) title=\(attributes.title)")
        guard attributes.revision >= self.attributes.revision else { return }
        self.attributes = attributes
    }

    var content: (any MediaContentRepresentable)? {
        let attributes = attributes
        return MusicContent(
            id: "\(attributes.playerID)#\(attributes.revision)",
            songTitle: attributes.title,
            artistName: attributes.artist,
            albumName: "Playing on \(attributes.playerName)",
            type: .audio,
            duration: attributes.duration > 0 ? .finite(attributes.duration) : nil,
            artwork: Artwork(id: "art-\(attributes.title)") { _ in
                spikeLog.notice("artwork requested")
                let url = URL(string: "\(attributes.serverURL)/artwork/1.png")!
                let (data, _) = try await URLSession.shared.data(from: url)
                return try ArtworkRepresentation(data: data)
            }
        )
    }

    var playbackSnapshot: MediaPlaybackSnapshot? {
        MediaPlaybackSnapshot(
            state: attributes.isPlaying ? .playing() : .paused,
            elapsedTime: attributes.elapsed,
            timestamp: attributes.timestamp
        )
    }

    var commands: [MediaCommand] {
        [
            .play { try await self.send(.resume()) },
            .pause { try await self.send(.pause) },
            .togglePlayPause { try await self.send(self.attributes.isPlaying ? .pause : .resume()) },
            .next { try await self.send(.next()) },
            .previous { try await self.send(.previous()) },
            .seekToPosition { try await self.send(.seek(seconds: $0)) },
        ]
    }

    var devices: [MediaDevice] {
        [
            MediaDevice(
                id: attributes.playerID,
                name: attributes.playerName,
                type: .speaker,
                capabilities: [
                    .absoluteVolume(attributes.volume) { [weak self] level in
                        spikeLog.notice("absoluteVolume -> \(level)")
                        try await self?.send(.volume(Double((level * 100).rounded())))
                    },
                ]
            ),
        ]
    }

    private func send(_ command: ServerPlayerCommand) async throws {
        spikeLog.notice("command \(String(describing: command))")
        guard let client else { return }
        _ = try await client.command(attributes.playerID, ServerPlayerCommandRequest(command))
    }
}
