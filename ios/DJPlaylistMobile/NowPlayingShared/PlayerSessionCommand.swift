import Foundation
import GroovenetAPI

/// A control on the lock screen or in Control Center (#1542).
nonisolated enum PlayerSessionCommand: Equatable, Sendable {
    case play, pause, togglePlayPause, next, previous
    case seek(Double)
    /// 0–1, from the volume slider or the hardware buttons.
    case volume(Double)

    /// The players API command for this control, given what the card shows now.
    func serverCommand(current: PlayerSessionAttributes) -> ServerPlayerCommand {
        switch self {
        case .play: return .resume()
        case .pause: return .pause
        case .togglePlayPause:
            return [.playing, .loading].contains(current.status) ? .pause : .resume()
        case .next: return .next()
        case .previous: return .previous()
        case let .seek(seconds): return .seek(seconds: max(0, seconds))
        case let .volume(level): return .volume((min(max(level, 0), 1) * 100).rounded())
        }
    }
}

/// Sends the extension's commands straight to the player: the app may be suspended, so
/// nothing goes through it. The reply is the player's new state, which refreshes the card
/// even without a push.
nonisolated struct PlayerSessionCommander: Sendable {
    typealias Send = @Sendable (_ server: URL, _ playerID: String, _ command: ServerPlayerCommand) async throws -> ServerPlayer
    let send: Send

    init(send: @escaping Send) {
        self.send = send
    }

    /// The live commander. The household token goes only to the server it was paired with.
    static func live(credentials: PairedCredentials = PairedCredentials()) -> PlayerSessionCommander {
        PlayerSessionCommander { server, id, command in
            guard let token = credentials.token(for: server) else { throw PlayerSessionError.notPaired }
            let client = ServerPlayerClient(serverURL: server, token: { token })
            return try await client.command(id, ServerPlayerCommandRequest(command)).player
        }
    }
}

nonisolated enum PlayerSessionError: LocalizedError, Equatable {
    case notPaired
    case artworkUnavailable(status: Int?)

    var errorDescription: String? {
        switch self {
        case .notPaired: return "This iPhone isn't paired with a music server."
        case let .artworkUnavailable(status): return "The cover couldn't be loaded (HTTP \(status.map(String.init) ?? "?"))."
        }
    }
}
