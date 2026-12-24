import CoreGraphics
import Foundation

/// The logic behind the landscape Cover Flow view of the Albums list, kept out of the view so it
/// is testable: how the list's scroll position maps to the centre cover and back, which cover is
/// flipped, how wanted albums look, and the Reduce Motion variant.
struct CoverFlowModel: Equatable {
    /// The ids of the albums the list shows, in order: the same sort, filters and search.
    private(set) var albumIDs: [String]
    /// The centre cover. `nil` until one is set; resolved with `centreIndex`.
    var centreID: String?
    /// The cover showing its tracklist, if any. Only the centre cover can be flipped.
    private(set) var flippedID: String?

    init(albumIDs: [String] = [], centreID: String? = nil) {
        self.albumIDs = albumIDs
        self.centreID = centreID
    }

    // MARK: Position mapping

    /// The centre index for a list position (the album at the top of the list): that album's
    /// index, the first album when the list no longer holds it (a filter changed), nil when empty.
    static func centreIndex(forListPosition id: String?, in ids: [String]) -> Int? {
        guard !ids.isEmpty else { return nil }
        guard let id, let index = ids.firstIndex(of: id) else { return 0 }
        return index
    }

    /// The list position to scroll to for a centre index; out-of-range indexes clamp.
    static func listPosition(forCentreIndex index: Int, in ids: [String]) -> String? {
        guard !ids.isEmpty else { return nil }
        return ids[min(max(index, 0), ids.count - 1)]
    }

    var centreIndex: Int? { Self.centreIndex(forListPosition: centreID, in: albumIDs) }

    /// What the list should scroll to on rotating back.
    var listPosition: String? { centreIndex.flatMap { Self.listPosition(forCentreIndex: $0, in: albumIDs) } }

    /// Replaces the albums (a new sort, filter or search, or another page loaded). The centre
    /// stays when its album is still there, and falls back to the first album when it is not.
    mutating func update(albumIDs ids: [String]) {
        albumIDs = ids
        if let centreID, !ids.contains(centreID) { self.centreID = ids.first }
        if let flippedID, flippedID != centreID { self.flippedID = nil }
    }

    /// Whether the centre is within `margin` albums of the end, when the list should load more.
    func isNearEnd(margin: Int = 8) -> Bool {
        guard let centreIndex else { return false }
        return centreIndex >= albumIDs.count - margin
    }

    // MARK: Taps and flip

    enum TapResult: Equatable { case centred, flipped, unflipped }

    /// A tap on a cover: a side cover comes to the centre, the centre cover flips or flips back.
    mutating func tap(_ id: String) -> TapResult {
        guard id == centreID else {
            centreID = id
            flippedID = nil
            return .centred
        }
        if flippedID == id {
            flippedID = nil
            return .unflipped
        }
        flippedID = id
        return .flipped
    }

    func isFlipped(_ id: String) -> Bool { flippedID == id }

    /// Scrolling to another cover turns the flipped one back.
    mutating func centreChanged(to id: String?) {
        centreID = id
        if flippedID != id { flippedID = nil }
    }
}

/// How a cover looks for its ownership: owned is plain, wanted and passed are dimmed. The dim is
/// a scrim over the artwork, never transparency, so overlapping covers stay solid. The Wanted tag
/// shows under the centre cover, not on the cover.
struct CoverFlowStyle: Equatable {
    /// How much of the ground colour is laid over the artwork, 0 for none.
    let dim: Double

    init(ownership: Ownership) {
        switch ownership {
        case .owned: dim = 0
        case .wanted: dim = 0.5
        case .passed: dim = 0.65
        }
    }

    var isDimmed: Bool { dim > 0 }
}

/// The motion of the view, with Reduce Motion flattening the tilt and replacing the flip.
struct CoverFlowMotion: Equatable {
    /// Rotation of the covers beside the centre, in degrees.
    let tiltDegrees: Double
    /// How far the side covers shrink.
    let sideScale: CGFloat
    /// A 3D flip, or a crossfade between the faces.
    let flipsInThreeD: Bool

    init(reduceMotion: Bool) {
        tiltDegrees = reduceMotion ? 20 : 62
        sideScale = reduceMotion ? 0.92 : 0.8
        flipsInThreeD = !reduceMotion
    }
}
