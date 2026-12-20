import Foundation

/// `GET /api/tracks/{id}/audio-metadata?friend_id=` (#1595): the track's local file as ffprobe
/// reads it. The server passes the probe through untyped, so only what the File section shows
/// is decoded, and every probe field is optional. ffprobe prints most numbers as strings
/// (`"sample_rate": "44100"`) and some as numbers (`"channels": 2`), so both are accepted.
struct AudioMetadataResponse: Decodable, Hashable, Sendable {
    let trackID: String?
    let localAudioURL: String?
    let hasEmbeddedCover: Bool
    let probe: Probe?

    enum CodingKeys: String, CodingKey {
        case trackID = "track_id"
        case localAudioURL = "local_audio_url"
        case hasEmbeddedCover = "has_embedded_cover"
        case probe
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        trackID = try container.decodeIfPresent(String.self, forKey: .trackID)
        localAudioURL = try container.decodeIfPresent(String.self, forKey: .localAudioURL)
        hasEmbeddedCover = try container.decodeIfPresent(Bool.self, forKey: .hasEmbeddedCover) ?? false
        probe = try? container.decodeIfPresent(Probe.self, forKey: .probe)
    }

    struct Probe: Decodable, Hashable, Sendable {
        let streams: [Stream]?
        let format: Format?
    }

    struct Stream: Decodable, Hashable, Sendable {
        let codecType: String?
        let codecName: String?
        let profile: String?
        let sampleRate: Double?
        let channels: Int?
        let channelLayout: String?
        let bitsPerSample: Int?
        let bitsPerRawSample: Int?
        let bitRate: Double?

        enum CodingKeys: String, CodingKey {
            case codecType = "codec_type"
            case codecName = "codec_name"
            case profile
            case sampleRate = "sample_rate"
            case channels
            case channelLayout = "channel_layout"
            case bitsPerSample = "bits_per_sample"
            case bitsPerRawSample = "bits_per_raw_sample"
            case bitRate = "bit_rate"
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            codecType = try? container.decodeIfPresent(String.self, forKey: .codecType)
            codecName = try? container.decodeIfPresent(String.self, forKey: .codecName)
            profile = try? container.decodeIfPresent(String.self, forKey: .profile)
            sampleRate = container.number(.sampleRate)
            channels = container.number(.channels).map { Int($0) }
            channelLayout = try? container.decodeIfPresent(String.self, forKey: .channelLayout)
            bitsPerSample = container.number(.bitsPerSample).map { Int($0) }
            bitsPerRawSample = container.number(.bitsPerRawSample).map { Int($0) }
            bitRate = container.number(.bitRate)
        }
    }

    struct Format: Decodable, Hashable, Sendable {
        let filename: String?
        let formatName: String?
        let size: Double?
        let bitRate: Double?
        let duration: Double?

        enum CodingKeys: String, CodingKey {
            case filename
            case formatName = "format_name"
            case size
            case bitRate = "bit_rate"
            case duration
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            filename = try? container.decodeIfPresent(String.self, forKey: .filename)
            formatName = try? container.decodeIfPresent(String.self, forKey: .formatName)
            size = container.number(.size)
            bitRate = container.number(.bitRate)
            duration = container.number(.duration)
        }
    }
}

private extension KeyedDecodingContainer {
    /// A number ffprobe wrote either as a JSON number or as a string.
    func number(_ key: Key) -> Double? {
        if let value = try? decodeIfPresent(Double.self, forKey: key) { return value }
        if let text = try? decodeIfPresent(String.self, forKey: key) { return Double(text) }
        return nil
    }
}

/// One line of the File section.
struct AudioFileRow: Equatable, Identifiable {
    enum Kind: Equatable { case detail, fileName }

    let label: String
    let value: String
    var kind: Kind = .detail

    var id: String { label }
}

/// What the File section says about the audio file, as pure functions of the response.
enum AudioFileInfo {
    /// The rows in the order the issue lists them; a value the probe lacks leaves its row out.
    /// The file name comes last and falls back to the track's own `local_audio_url`.
    static func rows(from response: AudioMetadataResponse?, fallbackFileName: String?) -> [AudioFileRow] {
        let audio = response?.probe?.streams?.first { $0.codecType == "audio" }
        let format = response?.probe?.format

        var rows: [AudioFileRow] = []
        func add(_ label: String, _ value: String?) {
            if let value { rows.append(AudioFileRow(label: label, value: value)) }
        }

        add("Format", codecLabel(audio, container: format?.formatName))
        add("Bitrate", bitrate(audio?.bitRate ?? format?.bitRate))
        add("Sample Rate", audio?.sampleRate.map(sampleRate))
        add("Bit Depth", bitDepth(audio))
        add("Channels", channels(audio))
        add("Duration", format?.duration.map(duration))
        add("Size", format?.size.map(size))

        if let name = fileName(format?.filename) ?? fileName(response?.localAudioURL) ?? fileName(fallbackFileName) {
            rows.append(AudioFileRow(label: "File", value: name, kind: .fileName))
        }
        return rows
    }

    /// "AAC LC", "FLAC", "MP3": the codec, with the AAC profile when ffprobe names one.
    static func codecLabel(_ stream: AudioMetadataResponse.Stream?, container: String?) -> String? {
        guard let codec = stream?.codecName?.trimmedNonEmpty else {
            return container?.split(separator: ",").first.map { $0.uppercased() }
        }
        let name = codec.uppercased()
        if codec.lowercased() == "aac", let profile = stream?.profile?.trimmedNonEmpty { return "\(name) \(profile)" }
        return name
    }

    /// "267 kbps".
    static func bitrate(_ bitsPerSecond: Double?) -> String? {
        guard let bitsPerSecond, bitsPerSecond > 0 else { return nil }
        return "\(Int((bitsPerSecond / 1000).rounded())) kbps"
    }

    /// "44.1 kHz", "96 kHz".
    static func sampleRate(_ hertz: Double) -> String {
        (hertz / 1000).formatted(.number.precision(.fractionLength(0 ... 1)).grouping(.never)) + " kHz"
    }

    /// "24-bit". FLAC reports `bits_per_raw_sample`; lossy codecs report nothing, so no row.
    static func bitDepth(_ stream: AudioMetadataResponse.Stream?) -> String? {
        let bits = [stream?.bitsPerRawSample, stream?.bitsPerSample].compactMap { $0 }.first { $0 > 0 }
        return bits.map { "\($0)-bit" }
    }

    /// "Stereo", "Mono", else "6 channels".
    static func channels(_ stream: AudioMetadataResponse.Stream?) -> String? {
        if let layout = stream?.channelLayout?.trimmedNonEmpty, ["stereo", "mono"].contains(layout.lowercased()) {
            return layout.capitalized
        }
        guard let count = stream?.channels, count > 0 else { return nil }
        return count == 1 ? "Mono" : count == 2 ? "Stereo" : "\(count) channels"
    }

    /// "8:13", or "1:02:03" past an hour.
    static func duration(_ seconds: Double) -> String {
        let total = Int(seconds.rounded())
        let (hours, minutes, secs) = (total / 3600, total % 3600 / 60, total % 60)
        return hours > 0
            ? String(format: "%d:%02d:%02d", hours, minutes, secs)
            : String(format: "%d:%02d", minutes, secs)
    }

    /// "16.6 MB".
    static func size(_ bytes: Double) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    /// The last path component; nil when blank.
    static func fileName(_ path: String?) -> String? {
        guard let path = path?.trimmedNonEmpty else { return nil }
        return (path as NSString).lastPathComponent.trimmedNonEmpty
    }
}
