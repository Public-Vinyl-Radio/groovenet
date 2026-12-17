import CoreGraphics
import Foundation
import ImageIO

/// Shrinks a cover to what the system asked for before the extension hands it over (#1551).
/// Apple Music covers under `/uploads` are full-size JPEGs of around 500 KB; decoding one whole
/// in the extension's small memory budget fails, and `ArtworkRepresentation` then shows nothing.
/// ImageIO's thumbnail path decodes straight to the target size without the full bitmap.
nonisolated enum ArtworkDownscaler {
    enum Failure: Error, Equatable {
        case notAnImage
    }

    /// The system's own requests are small; this keeps a huge or zero request sensible.
    static let fallbackPixels = 600
    static let minimumPixels = 64
    static let maximumPixels = 1024

    /// The longest edge to decode to: the larger requested dimension, clamped.
    static func maxPixels(for requested: CGSize) -> Int {
        let longest = max(requested.width, requested.height)
        guard longest.isFinite, longest > 0 else { return fallbackPixels }
        return min(max(Int(longest.rounded(.up)), minimumPixels), maximumPixels)
    }

    /// The cover no larger than `maxPixels` on its longest edge; smaller covers are not enlarged.
    static func downscale(_ data: Data, maxPixels: Int) throws -> CGImage {
        let sourceOptions = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions) else { throw Failure.notAnImage }
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else {
            throw Failure.notAnImage
        }
        return image
    }
}
