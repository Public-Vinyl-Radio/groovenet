import Foundation

/// Error codes the players API answers with that clients act on.
public enum ServerPlayerErrorCode {
    /// The speaker's availability can't be confirmed; acknowledge with `allow_unknown`.
    public static let availabilityUnknown = "AVAILABILITY_UNKNOWN"
    /// Another sender holds the speaker; acknowledge with `takeover`.
    public static let speakerOccupied = "SPEAKER_OCCUPIED"
}

/// A players API request the server refused. `message` is the body's `error`,
/// then `message`, then "HTTP <status>", as the web client reads it.
public struct ServerPlayerAPIError: LocalizedError, Equatable, Sendable {
    public var status: Int
    public var code: String?
    public var message: String

    public init(status: Int, code: String? = nil, message: String) {
        self.status = status
        self.code = code
        self.message = message
    }

    public var errorDescription: String? { message }

    init(status: Int, body: Data) {
        struct Body: Decodable {
            let error: String?
            let message: String?
            let code: String?
        }
        let parsed = try? JSONDecoder().decode(Body.self, from: body)
        self.init(
            status: status,
            code: parsed?.code,
            message: parsed?.error ?? parsed?.message ?? "HTTP \(status)"
        )
    }
}

/// Why an event stream ended without an HTTP error.
public enum ServerPlayerStreamError: LocalizedError, Equatable, Sendable {
    /// The server closed the stream.
    case ended

    public var errorDescription: String? { "Remote event connection lost." }
}

public typealias ServerPlayerUnsubscribe = @MainActor () -> Void

/// How a `ServerPlayerSession` reaches the server. `subscribe` opens one stream
/// with no replay and returns its unsubscribe; `onDisconnect` fires once when it
/// ends or fails. Callbacks run on the main actor. Tests inject a fake.
public protocol ServerPlayerTransport: Sendable {
    func get(_ id: String) async throws -> ServerPlayer
    func devices(_ id: String) async throws -> [ServerPlayerDevice]
    func command(_ id: String, _ request: ServerPlayerCommandRequest) async throws -> ServerPlayerCommandResult
    @MainActor func subscribe(
        _ id: String,
        onEvent: @escaping @MainActor (ServerPlayerStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe
}

/// How a `ServerPlayersObserver` reaches the server.
public protocol ServerPlayersTransport: Sendable {
    func list() async throws -> [ServerPlayer]
    @MainActor func subscribeAll(
        onEvent: @escaping @MainActor (ServerPlayersStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe
}

/// The players API over HTTP: requests, and SSE streams read line by line off
/// `URLSession.bytes(for:)`. Credentials come from the injected `token`
/// provider, sent as `Authorization: Bearer`.
public struct ServerPlayerClient: ServerPlayerTransport, ServerPlayersTransport {
    public typealias TokenProvider = @Sendable () async -> String?

    public let baseURL: URL
    private let session: URLSession
    private let token: TokenProvider?

    public init(serverURL: URL, session: URLSession = .shared, token: TokenProvider? = nil) {
        self.baseURL = serverURL
        self.session = session
        self.token = token
    }

    /// Talks to the same server as `api`.
    public init(api: APIClient, session: URLSession = .shared, token: TokenProvider? = nil) {
        self.init(serverURL: api.baseURL, session: session, token: token)
    }

    // MARK: Requests

    /// `GET /api/players`
    public func list() async throws -> [ServerPlayer] {
        try await send(ServerPlayerList.self, path: "/api/players").players
    }

    /// `GET /api/players/{id}`
    public func get(_ id: String) async throws -> ServerPlayer {
        try await send(ServerPlayer.self, path: Self.path(id))
    }

    /// `GET /api/players/{id}/devices`
    public func devices(_ id: String) async throws -> [ServerPlayerDevice] {
        try await send(ServerPlayerDeviceList.self, path: "\(Self.path(id))/devices").devices
    }

    /// `POST /api/players/{id}/commands`
    public func command(_ id: String, _ request: ServerPlayerCommandRequest) async throws -> ServerPlayerCommandResult {
        try await send(
            ServerPlayerCommandResult.self,
            path: "\(Self.path(id))/commands",
            method: "POST",
            body: try JSONEncoder().encode(request)
        )
    }

    // MARK: Streams

    /// `GET /api/players/{id}/events`: a snapshot, then snapshots and positions.
    public func events(_ id: String) -> AsyncThrowingStream<ServerPlayerStreamEvent, Error> {
        stream(path: "\(Self.path(id))/events", names: ServerPlayerStreamEvent.names, decode: { try ServerPlayerStreamEvent.decode($0) })
    }

    /// `GET /api/players/events`: every player, then snapshots of any of them.
    public func allEvents() -> AsyncThrowingStream<ServerPlayersStreamEvent, Error> {
        stream(path: "/api/players/events", names: ServerPlayersStreamEvent.names, decode: { try ServerPlayersStreamEvent.decode($0) })
    }

    @MainActor
    public func subscribe(
        _ id: String,
        onEvent: @escaping @MainActor (ServerPlayerStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        Self.relay(events(id), onEvent: onEvent, onDisconnect: onDisconnect)
    }

    @MainActor
    public func subscribeAll(
        onEvent: @escaping @MainActor (ServerPlayersStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        Self.relay(allEvents(), onEvent: onEvent, onDisconnect: onDisconnect)
    }

    /// Relays a stream to callbacks until it ends, fails or is unsubscribed;
    /// unsubscribing reports nothing.
    @MainActor
    static func relay<Event: Sendable>(
        _ events: AsyncThrowingStream<Event, Error>,
        onEvent: @escaping @MainActor (Event) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        let task = Task { @MainActor in
            do {
                for try await event in events {
                    if Task.isCancelled { return }
                    onEvent(event)
                }
                if !Task.isCancelled { onDisconnect(ServerPlayerStreamError.ended) }
            } catch {
                if !Task.isCancelled { onDisconnect(error) }
            }
        }
        return { task.cancel() }
    }

    private func stream<Event: Sendable>(
        path: String,
        names: Set<String>,
        decode: @escaping @Sendable (Data) throws -> Event
    ) -> AsyncThrowingStream<Event, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var request = try await makeRequest(path: path, method: "GET", body: nil)
                    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    // The server sends a heartbeat every 15 s; this is the idle limit, not the stream's.
                    request.timeoutInterval = 60
                    let (bytes, response) = try await transport { try await session.bytes(for: request) }
                    guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
                    guard (200 ..< 300).contains(http.statusCode) else {
                        var body = Data()
                        for try await byte in bytes { body.append(byte) }
                        throw ServerPlayerAPIError(status: http.statusCode, body: body)
                    }
                    var parser = ServerSentEventParser()
                    for try await byte in bytes {
                        guard let event = parser.consume(byte), names.contains(event.name) else { continue }
                        // A malformed event ends the stream, as the web's EventSource handler does.
                        continuation.yield(try decode(Data(event.data.utf8)))
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    // MARK: Plumbing

    static func path(_ id: String) -> String {
        let allowed = CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))
        // Only a string with unpaired surrogates fails to encode, and a Swift String can't hold one.
        return "/api/players/\(id.addingPercentEncoding(withAllowedCharacters: allowed)!)"
    }

    private func makeRequest(path: String, method: String, body: Data?) async throws -> URLRequest {
        // The path replaces the server URL's, as in `APIClient`.
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else { throw APIError.invalidServerURL }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 20
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if let token, let value = await token(), !value.isEmpty {
            request.setValue("Bearer \(value)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private func send<T: Decodable>(_ type: T.Type, path: String, method: String = "GET", body: Data? = nil) async throws -> T {
        let request = try await makeRequest(path: path, method: method, body: body)
        let (data, response) = try await transport { try await session.data(for: request) }
        guard let http = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        guard (200 ..< 300).contains(http.statusCode) else {
            throw ServerPlayerAPIError(status: http.statusCode, body: data)
        }
        return try APIClient.decode(type, from: data)
    }

    /// Maps URLSession failures the way `APIClient` does: cancellation stays cancellation.
    private func transport<T>(_ operation: () async throws -> T) async throws -> T {
        do {
            return try await operation()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch let error as URLError {
            throw APIError.networkError(error.localizedDescription)
        }
    }
}
