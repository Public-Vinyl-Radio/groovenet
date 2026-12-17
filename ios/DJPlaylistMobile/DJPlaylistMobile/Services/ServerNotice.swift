import Foundation
import GroovenetAPI

/// What a house player needs the person to see or decide, ported from the web's
/// `ServerNotice.tsx`: the wording and precedence are the web's.
struct ServerNotice: Equatable {
    enum Tone: Equatable { case confirm, error, info }

    /// What the notice's button does. The model carries it out.
    enum Action: Equatable {
        /// Replays the refused command with `allow_unknown` or `takeover`.
        case acknowledge
        /// Opens the picker so the person chooses another speaker; never switches by itself.
        case chooseSpeaker
        /// The lost speaker is back: play again.
        case play
        /// `engine.stop` with takeover at this revision, after a confirmation.
        case takeOverEngine(revision: Int)
        /// Opens Settings to pair this iPhone again.
        case pair
    }

    enum Dismiss: Equatable {
        /// Cancel on a speaker confirm.
        case cancelAcknowledgement
        /// The session's failed request.
        case sessionProblem
        /// The picker's own problem (lists, one-off commands).
        case targetProblem
    }

    var tone: Tone
    var text: String
    /// Which speaker, when, and what the engine said (#1241).
    var detail: String?
    var actionLabel: String?
    var action: Action?
    var actionDisabled = false
    var dismissLabel: String?
    var dismiss: Dismiss?

    /// The engine takeover asks first: the confirmation's title, message and button.
    static let takeOverTitle = "Take over engine?"
    static let takeOverButton = "Stop engine and take over"
    static func takeOverMessage(player: String, engine: String) -> String {
        "Something else is playing or paused on \(player) / \(engine). Stop it and play this queue?"
    }

    /// The web's `lostSpeakerNotice`: once the speaker is listed again it is "is back" with
    /// Play; until then, choosing another speaker is offered. Nil for other errors.
    static func lostSpeaker(_ error: ServerPlayerErrorState, disabled: Bool) -> ServerNotice? {
        guard let view = describePlayerError(error), let detail = view.detail else { return nil }
        if view.back {
            return ServerNotice(
                tone: .info, text: view.headline, detail: detail,
                actionLabel: "Play", action: .play, actionDisabled: disabled
            )
        }
        return ServerNotice(
            tone: .error, text: "Playback error: \(view.headline)", detail: detail,
            actionLabel: "Choose speaker", action: .chooseSpeaker
        )
    }

    /// Most urgent first: a speaker confirm, then an unpaired phone, the player's own error,
    /// a failed request, then the picker's problem. Never acknowledged for the person.
    static func current(
        session: ServerPlayerSessionView?,
        paired: Bool,
        name: String,
        targetProblem: String?
    ) -> ServerNotice? {
        if let session, let ack = session.acknowledgement {
            let unknown = ack.code == ServerPlayerErrorCode.availabilityUnknown
            return ServerNotice(
                tone: .confirm,
                text: unknown
                    ? "Speaker status unknown. Playing may interrupt another sender."
                    : "Speaker in use by another sender.",
                actionLabel: unknown ? "Play anyway" : "Take over",
                action: .acknowledge,
                actionDisabled: session.busy,
                dismissLabel: "Cancel",
                dismiss: .cancelAcknowledgement
            )
        }
        if !paired {
            return ServerNotice(
                tone: .error,
                text: "Pair this iPhone to control \(name). It keeps playing meanwhile.",
                actionLabel: "Pair",
                action: .pair
            )
        }
        if let session, let player = session.player, let error = player.state.error {
            let disabled = session.busy || !session.connected
            if let lost = lostSpeaker(error, disabled: disabled) { return lost }
            var notice = ServerNotice(tone: .error, text: "Playback error: \(error.message)")
            if error.code == "DEVICE_BUSY" {
                notice.actionLabel = takeOverButton
                notice.action = .takeOverEngine(revision: player.revision)
                notice.actionDisabled = disabled
            }
            return notice
        }
        if let session, let problem = session.problem {
            return ServerNotice(tone: .error, text: problem, dismissLabel: "Dismiss", dismiss: .sessionProblem)
        }
        if let targetProblem {
            return ServerNotice(tone: .error, text: targetProblem, dismissLabel: "Dismiss", dismiss: .targetProblem)
        }
        return nil
    }
}
