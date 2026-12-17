import Foundation
import GroovenetAPI

/// Wraps the transport so a refusal that means "no players for you" ends the stream for
/// good instead of letting the observer retry it forever.
@MainActor
final class PlayersAccessGate: ServerPlayersTransport {
    nonisolated private let inner: any ServerPlayersTransport
    private let onFatal: @MainActor () -> Void
    private let afterEvent: (@MainActor () -> Void)?

    /// `afterEvent` runs after the subscriber has taken each event, so it sees the result.
    init(
        transport: any ServerPlayersTransport,
        afterEvent: (@MainActor () -> Void)? = nil,
        onFatal: @escaping @MainActor () -> Void
    ) {
        inner = transport
        self.afterEvent = afterEvent
        self.onFatal = onFatal
    }

    nonisolated func list() async throws -> [ServerPlayer] { try await inner.list() }

    func subscribeAll(
        onEvent: @escaping @MainActor (ServerPlayersStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        inner.subscribeAll(onEvent: { [afterEvent] event in
            onEvent(event)
            afterEvent?()
        }) { [onFatal] error in
            if Self.isFatal(error) {
                onFatal()
            } else {
                onDisconnect(error)
            }
        }
    }

    nonisolated static func isFatal(_ error: Error?) -> Bool {
        guard let error = error as? ServerPlayerAPIError else { return false }
        return error.status == 401 || error.status == 403 || error.code == "PLAYERS_DISABLED"
    }
}
