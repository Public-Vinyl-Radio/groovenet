import Foundation
@testable import GroovenetAPI
import XCTest

// Fixtures and fakes for the server player tests. Nothing here opens a socket:
// the session tests run against `FakePlayerTransport`, and the HTTP tests
// against a URLProtocol stub.

let entryA = "11111111-1111-4111-8111-111111111111"
let entryB = "22222222-2222-4222-8222-222222222222"
let workerA = "33333333-3333-4333-8333-333333333333"
let workerB = "44444444-4444-4444-8444-444444444444"
let newEntry = "55555555-5555-4555-8555-555555555555"

func player(_ id: String = "lounge", _ revision: Int = 3) -> ServerPlayer {
    ServerPlayer(
        id: id,
        name: id == "lounge" ? "Lounge" : "Aswitch",
        engineID: "primary",
        availabilityPolicy: "ask",
        revision: revision,
        assignedOutput: nil,
        state: ServerPlayerState(
            queue: [
                ServerQueueEntry(id: entryA, trackID: "same-track", friendID: 1, title: "Track", artist: "Artist"),
                ServerQueueEntry(id: entryB, trackID: "same-track", friendID: 2, title: "Track", artist: "Artist"),
            ],
            currentEntryID: entryA,
            status: .paused,
            position: 12,
            duration: 100,
            volume: 30,
            desiredOutput: "speaker",
            checkpoint: false,
            error: nil
        )
    )
}

let device = ServerPlayerDevice(
    id: "speaker",
    name: "Speaker",
    assignedPlayerID: nil,
    desiredBy: ["lounge"],
    observed: SpeakerObservation(
        availability: .unknown,
        observedAt: nil,
        source: "unconfigured",
        senderIdentity: "unknown"
    )
)

func result(_ revision: Int) -> ServerPlayerCommandResult {
    ServerPlayerCommandResult(player: player("lounge", revision))
}

/// A refusal the way the players API sends one: the code is the message too, as in the TS tests.
func failure(_ code: String) -> ServerPlayerAPIError {
    ServerPlayerAPIError(status: 409, code: code, message: code)
}

struct TestError: LocalizedError, Equatable {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

/// An error with no description of its own.
struct OpaqueError: Error {}

/// JSON of an encodable value as a Foundation object, for order-free comparison.
func jsonObject<T: Encodable>(_ value: T) throws -> NSObject {
    let data = try JSONEncoder().encode(value)
    return try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as! NSObject
}

func json(_ literal: Any) -> NSObject {
    let data = try! JSONSerialization.data(withJSONObject: literal, options: [.fragmentsAllowed])
    return try! JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as! NSObject
}

// MARK: - Deferred replies

/// A reply the test settles later, like a pending promise in the TS tests.
@MainActor
final class Deferred<T> {
    private var continuation: CheckedContinuation<T, Error>?
    private var outcome: Result<T, Error>?

    func value() async throws -> T {
        if let outcome { return try outcome.get() }
        return try await withCheckedThrowingContinuation { continuation = $0 }
    }

    func resolve(_ value: T) { settle(.success(value)) }
    func reject(_ error: Error) { settle(.failure(error)) }

    private func settle(_ result: Result<T, Error>) {
        if let continuation {
            self.continuation = nil
            continuation.resume(with: result)
        } else {
            outcome = result
        }
    }
}

enum Reply<T> {
    case value(T)
    case failure(Error)
    case deferred(Deferred<T>)
}

@MainActor
final class Replies<T> {
    var fallback: Reply<T>
    var queue: [Reply<T>] = []
    private(set) var calls = 0

    init(_ fallback: Reply<T>) { self.fallback = fallback }

    func once(_ reply: Reply<T>) { queue.append(reply) }

    func next() async throws -> T {
        calls += 1
        let reply = queue.isEmpty ? fallback : queue.removeFirst()
        switch reply {
        case let .value(value): return value
        case let .failure(error): throw error
        case let .deferred(deferred): return try await deferred.value()
        }
    }
}

// MARK: - Fake transport

@MainActor
final class FakePlayerTransport: ServerPlayerTransport, ServerPlayersTransport {
    let gets = Replies<ServerPlayer>(.value(player()))
    let deviceReplies = Replies<[ServerPlayerDevice]>(.value([device]))
    let commandReplies = Replies<ServerPlayerCommandResult>(.value(result(4)))
    let lists = Replies<[ServerPlayer]>(.value([player()]))

    private(set) var commands: [(id: String, request: ServerPlayerCommandRequest)] = []
    private(set) var subscribeCount = 0
    private(set) var closeCount = 0
    private(set) var subscribedIDs: [String] = []
    var receive: (@MainActor (ServerPlayerStreamEvent) -> Void)?
    var disconnect: (@MainActor (Error?) -> Void)?
    var receiveAll: (@MainActor (ServerPlayersStreamEvent) -> Void)?
    var disconnectAll: (@MainActor (Error?) -> Void)?

    var commandBodies: [NSObject] { commands.map { try! jsonObject($0.request) } }

    func get(_: String) async throws -> ServerPlayer { try await gets.next() }
    func devices(_: String) async throws -> [ServerPlayerDevice] { try await deviceReplies.next() }
    func list() async throws -> [ServerPlayer] { try await lists.next() }

    func command(_ id: String, _ request: ServerPlayerCommandRequest) async throws -> ServerPlayerCommandResult {
        commands.append((id, request))
        return try await commandReplies.next()
    }

    func subscribe(
        _ id: String,
        onEvent: @escaping @MainActor (ServerPlayerStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        subscribeCount += 1
        subscribedIDs.append(id)
        receive = onEvent
        disconnect = onDisconnect
        return { [weak self] in self?.closeCount += 1 }
    }

    func subscribeAll(
        onEvent: @escaping @MainActor (ServerPlayersStreamEvent) -> Void,
        onDisconnect: @escaping @MainActor (Error?) -> Void
    ) -> ServerPlayerUnsubscribe {
        subscribeCount += 1
        receiveAll = onEvent
        disconnectAll = onDisconnect
        return { [weak self] in self?.closeCount += 1 }
    }
}

// MARK: - Manual clock

/// Fake timers: `schedule` queues, `advance` fires what falls due, `now` is set by hand.
@MainActor
final class ManualClock {
    var now = Date(timeIntervalSince1970: 0)
    private var elapsedMs = 0
    private var timers: [(due: Int, id: Int, action: @MainActor () -> Void)] = []
    private var nextID = 0

    var pending: Int { timers.count }

    var schedule: ServerPlayerSchedule {
        { [unowned self] delay, action in
            nextID += 1
            let id = nextID
            timers.append((elapsedMs + Int((delay * 1000).rounded()), id, action))
            return { [weak self] in self?.timers.removeAll { $0.id == id } }
        }
    }

    func advance(ms: Int) {
        elapsedMs += ms
        while let index = timers.indices.filter({ timers[$0].due <= elapsedMs }).min(by: { timers[$0].due < timers[$1].due }) {
            let timer = timers.remove(at: index)
            timer.action()
        }
    }
}

// MARK: - Async helpers

/// Lets queued main-actor tasks run (device refreshes, volume flushes).
@MainActor
func drain(_ turns: Int = 50) async {
    for _ in 0 ..< turns { await Task.yield() }
}

/// Yields until `condition` holds, failing after a bounded number of turns.
@MainActor
func until(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
    for _ in 0 ..< 1000 {
        if condition() { return }
        await Task.yield()
    }
    XCTFail("condition never held", file: file, line: line)
}
