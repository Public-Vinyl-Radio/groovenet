import XCTest
@testable import DJPlaylistMobile

final class AudioFileInfoTests: XCTestCase {
    private func decode(_ json: String) throws -> AudioMetadataResponse {
        try JSONDecoder().decode(AudioMetadataResponse.self, from: Data(json.utf8))
    }

    private func values(_ rows: [AudioFileRow]) -> [String: String] {
        Dictionary(uniqueKeysWithValues: rows.map { ($0.label, $0.value) })
    }

    // MARK: Decoding recorded responses

    func testDecodesARecordedM4AResponse() throws {
        let response = try decode(AudioFileFixtures.m4a)
        XCTAssertEqual(response.trackID, "10213279-A2")
        XCTAssertTrue(response.hasEmbeddedCover)
        XCTAssertEqual(response.probe?.streams?.count, 2)
        XCTAssertEqual(response.probe?.streams?.first?.sampleRate, 44100)
        XCTAssertEqual(response.probe?.format?.size, 16553780)
    }

    func testM4ARows() throws {
        let rows = AudioFileInfo.rows(from: try decode(AudioFileFixtures.m4a), fallbackFileName: nil)
        XCTAssertEqual(rows.map(\.label), ["Format", "Bitrate", "Sample Rate", "Channels", "Duration", "Size", "File"])
        let byLabel = values(rows)
        XCTAssertEqual(byLabel["Format"], "AAC LC")
        XCTAssertEqual(byLabel["Bitrate"], "259 kbps")
        XCTAssertEqual(byLabel["Sample Rate"], "44.1 kHz")
        XCTAssertEqual(byLabel["Channels"], "Stereo")
        XCTAssertEqual(byLabel["Duration"], "8:14")
        XCTAssertEqual(byLabel["File"], "10213279-A2.m4a")
        XCTAssertNil(byLabel["Bit Depth"], "AAC reports no bit depth")
        XCTAssertEqual(rows.last?.kind, .fileName)
    }

    func testFLACRowsIncludeTheBitDepth() throws {
        let byLabel = values(AudioFileInfo.rows(from: try decode(AudioFileFixtures.flac), fallbackFileName: nil))
        XCTAssertEqual(byLabel["Format"], "FLAC")
        XCTAssertEqual(byLabel["Bit Depth"], "24-bit")
        XCTAssertEqual(byLabel["Sample Rate"], "96 kHz")
        XCTAssertEqual(byLabel["Bitrate"], "3235 kbps", "the stream has no bit rate, so the container's is used")
        XCTAssertEqual(byLabel["Duration"], "4:25")
        XCTAssertEqual(byLabel["File"], "6696223-D4.flac")
    }

    func testNumbersMayBeStringsOrNumbers() throws {
        let response = try decode(#"""
        {"probe":{"streams":[{"codec_type":"audio","codec_name":"mp3","sample_rate":48000,"channels":"1","bit_rate":320000}]}}
        """#)
        let byLabel = values(AudioFileInfo.rows(from: response, fallbackFileName: "x/y.mp3"))
        XCTAssertEqual(byLabel["Format"], "MP3")
        XCTAssertEqual(byLabel["Sample Rate"], "48 kHz")
        XCTAssertEqual(byLabel["Channels"], "Mono")
        XCTAssertEqual(byLabel["Bitrate"], "320 kbps")
        XCTAssertEqual(byLabel["File"], "y.mp3")
    }

    func testAnUnexpectedProbeShapeStillDecodes() throws {
        let response = try decode(#"{"track_id":"t","has_embedded_cover":false,"probe":"nope"}"#)
        XCTAssertNil(response.probe)
        XCTAssertEqual(AudioFileInfo.rows(from: response, fallbackFileName: "a.flac").map(\.label), ["File"])
        let bare = try decode("{}")
        XCTAssertFalse(bare.hasEmbeddedCover)
        XCTAssertTrue(AudioFileInfo.rows(from: bare, fallbackFileName: nil).isEmpty)
    }

    // MARK: Formatting

    func testFallbackWhenTheProbeFailed() {
        let rows = AudioFileInfo.rows(from: nil, fallbackFileName: "audio/6696223-D4.flac")
        XCTAssertEqual(rows, [AudioFileRow(label: "File", value: "6696223-D4.flac", kind: .fileName)])
    }

    func testChannelsFallBackToACount() throws {
        let six = try decode(#"{"probe":{"streams":[{"codec_type":"audio","channels":6,"channel_layout":"5.1"}]}}"#)
        XCTAssertEqual(values(AudioFileInfo.rows(from: six, fallbackFileName: nil))["Channels"], "6 channels")
        let one = try decode(#"{"probe":{"streams":[{"codec_type":"audio","channels":1}]}}"#)
        XCTAssertEqual(values(AudioFileInfo.rows(from: one, fallbackFileName: nil))["Channels"], "Mono")
        let two = try decode(#"{"probe":{"streams":[{"codec_type":"audio","channels":2}]}}"#)
        XCTAssertEqual(values(AudioFileInfo.rows(from: two, fallbackFileName: nil))["Channels"], "Stereo")
    }

    func testCodecFallsBackToTheContainer() throws {
        let response = try decode(#"{"probe":{"streams":[],"format":{"format_name":"flac"}}}"#)
        XCTAssertEqual(values(AudioFileInfo.rows(from: response, fallbackFileName: nil))["Format"], "FLAC")
    }

    func testDurationAndSizeFormats() {
        XCTAssertEqual(AudioFileInfo.duration(59.6), "1:00")
        XCTAssertEqual(AudioFileInfo.duration(3723), "1:02:03")
        XCTAssertNil(AudioFileInfo.bitrate(0))
        XCTAssertNil(AudioFileInfo.bitrate(nil))
        XCTAssertEqual(AudioFileInfo.sampleRate(44100), "44.1 kHz")
        XCTAssertFalse(AudioFileInfo.size(16_553_780).isEmpty)
        XCTAssertNil(AudioFileInfo.fileName("  "))
    }
}
