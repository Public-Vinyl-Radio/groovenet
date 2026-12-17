import Foundation
import NowPlaying

/// SPIKE (#1542): what the app hands the remote-media extension. The app encodes it on
/// start/update; the extension decodes it in `session(_:)` and `update(_:)`. A push from the
/// server would carry the same JSON under `aps.attributes`.
@available(iOS 27, *)
struct PlayerSessionAttributes: RemoteMediaSessionAttributes, Equatable {
    var id: String
    var serverURL: String
    var playerID: String
    var playerName: String
    var title: String
    var artist: String
    var isPlaying: Bool
    var elapsed: Double
    var duration: Double
    var timestamp: Date
    /// 0–1, as `absoluteVolume` wants it.
    var volume: Float
    var revision: Int
}
