import Foundation

public extension Track {
    var audioFilename: String? {
        guard let raw = localAudioURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty else { return nil }
        let filename = Self.extractFilename(from: raw)
        return filename.isEmpty ? nil : filename
    }

    private static func extractFilename(from raw: String) -> String {
        if let parsed = URL(string: raw) {
            if let nested = URLComponents(url: parsed, resolvingAgainstBaseURL: false)?
                .queryItems?
                .first(where: { $0.name == "filename" })?
                .value,
               !nested.isEmpty {
                return nested
            }
            let lastPath = parsed.lastPathComponent
            if !lastPath.isEmpty { return lastPath }
        }

        return raw
            .replacingOccurrences(of: "app/audio/", with: "")
            .replacingOccurrences(of: "audio/", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
