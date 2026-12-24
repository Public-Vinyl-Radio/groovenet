import Foundation

/// The words the app uses for copying files from the user's own server to the
/// phone. App Review guideline 5.2.3 forbids downloading from third-party
/// services, so nothing here says "download": the app keeps copies of files
/// the user's server already has. Keep this the only place the phrases live.
enum OfflineWording {
    static let keepOffline = "Keep Offline"
    static let keptOffline = "Kept Offline"
    static let keepMissingAudio = "Keep Missing Audio Offline"
    static let playKeptTracks = "Play Offline Tracks"
    static let needsKeeping = "Not kept offline yet"
    static let removeOfflineCopy = "Remove Offline Copy"
    static let keptFilter = "Offline"
    static let nothingKeptTitle = "Nothing Offline"
    static let nothingKeptHint = "Keep a playlist offline to have it on this device."
    static let keptAccessibility = "Kept offline"
    static let playlistKeepFailure = "Some playlist audio could not be kept offline."

    /// Every user-visible phrase, so a test can assert none says "download".
    static let all: [String] = [
        keepOffline, keptOffline, keepMissingAudio, playKeptTracks, needsKeeping,
        removeOfflineCopy, keptFilter, nothingKeptTitle, nothingKeptHint,
        keptAccessibility, playlistKeepFailure,
    ]
}
