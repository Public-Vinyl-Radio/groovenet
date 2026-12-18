import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Shrinks a cover to what the system asked for before the extension hands it over (#1551).
/// Apple Music covers under `/uploads` are full-size JPEGs of around 500 KB; decoding one whole
/// in the extension's small memory budget fails, and `ArtworkRepresentation` then shows nothing.
/// ImageIO's thumbnail path decodes straight to the target size without the full bitmap.
nonisolated enum ArtworkDownscaler {
    enum Failure: Error, Equatable {
        case notAnImage
        case encodingFailed
    }

    static func jpegData(from image: CGImage, quality: Double = 0.85) throws -> Data {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw Failure.encodingFailed
        }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw Failure.encodingFailed }
        return data as Data
    }

    /// The system's own requests are small; this keeps a huge or zero request sensible.
    static let fallbackPixels = 600
    static let minimumPixels = 64
    static let maximumPixels = 1024

    /// The share of the memory the extension has left that a decoded cover may use. The system
    /// asks for 800+ px on a zoomed card, a 2.7 MB bitmap, while the extension can have about
    /// 2 MB to spare: going over kills it mid-decode and the art stays blank (#1551).
    static let memoryShare = 0.35

    /// The longest edge to decode to: the larger requested dimension, clamped, and small enough
    /// for the bitmap (4 bytes a pixel) to fit in `availableBytes`. 0 or less means unknown.
    static func maxPixels(for requested: CGSize, availableBytes: Int = 0) -> Int {
        let longest = max(requested.width, requested.height)
        var pixels = longest.isFinite && longest > 0 ? Int(longest.rounded(.up)) : fallbackPixels
        if availableBytes > 0 {
            pixels = min(pixels, Int((Double(availableBytes) * memoryShare / 4).squareRoot()))
        }
        return min(max(pixels, minimumPixels), maximumPixels)
    }

    /// The image's own dimensions, read from its header without decoding it.
    static func pixelSize(of data: Data) -> CGSize? {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int else { return nil }
        return CGSize(width: width, height: height)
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
