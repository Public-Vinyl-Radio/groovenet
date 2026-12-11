import Foundation

/// Where a digital play was heard; mirrors `DIGITAL_SPIN_CONTEXT_TYPES` in
/// @groovenet/contracts.
public enum DigitalSpinContext: String, Codable, Sendable {
    case player
    case browser
    case ios
}

/// One play heard on this device, waiting to be logged as a digital spin.
public struct DigitalPlay: Codable, Equatable, Hashable, Sendable {
    public let trackID: String
    public let friendID: Int
    public let releaseID: String
    /// When this queue entry started playing; kept for plays sent later.
    public let playedAt: Date
    public let outputName: String?
    public let context: DigitalSpinContext

    public init(
        trackID: String,
        friendID: Int,
        releaseID: String,
        playedAt: Date,
        outputName: String?,
        context: DigitalSpinContext = .ios
    ) {
        self.trackID = trackID
        self.friendID = friendID
        self.releaseID = releaseID
        self.playedAt = playedAt
        self.outputName = outputName
        self.context = context
    }
}

public enum DigitalPlayResult: Equatable, Sendable {
    /// A new spin session was created.
    case logged(sessionID: Int)
    /// The API already had this play (its unique digital-play index); also success.
    case alreadyLogged
}

/// The API's limit on `output_name`.
public let spinOutputNameMaxLength = 255
/// The 409 `error` for a repeated digital play.
public let digitalPlayAlreadyLoggedMessage = "Digital play already logged"

private struct DigitalSpinBody: Encodable {
    struct TrackRef: Encodable {
        let track_id: String
        let friend_id: Int
    }

    let friend_id: Int
    let release_id: String
    let medium: String
    let played_at: String
    let context_type: String
    let output_name: String?
    let track_refs: [TrackRef]
}

private struct SpinCreatedResponse: Decodable {
    struct Session: Decodable {
        let id: Int
    }

    let session: Session
}

public extension APIClient {
    /// Logs a play heard on this device: `POST /api/spins` as a digital spin of one track.
    func logDigitalPlay(_ play: DigitalPlay) async throws -> DigitalPlayResult {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let output = play.outputName?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .prefix(spinOutputNameMaxLength)
        let body = DigitalSpinBody(
            friend_id: play.friendID,
            release_id: play.releaseID,
            medium: "digital",
            played_at: formatter.string(from: play.playedAt),
            context_type: play.context.rawValue,
            output_name: output.flatMap { $0.isEmpty ? nil : String($0) },
            track_refs: [.init(track_id: play.trackID, friend_id: play.friendID)]
        )
        let data: Data
        do {
            data = try await rawRequest(path: "/api/spins", method: "POST", body: JSONEncoder().encode(body))
        } catch let APIError.serverError(status, message)
            where status == 409 && message.contains(digitalPlayAlreadyLoggedMessage) {
            return .alreadyLogged
        }
        return .logged(sessionID: try Self.decode(SpinCreatedResponse.self, from: data).session.id)
    }
}
