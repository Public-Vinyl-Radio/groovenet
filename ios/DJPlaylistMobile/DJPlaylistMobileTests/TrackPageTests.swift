import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class TrackPageTests: XCTestCase {
    private func track(
        position: String? = "A2", duration: String? = "6:12", bpm: Double? = 122,
        key: String? = "8A", libraryID: String? = "LP-311", genres: [String] = ["Dub Techno"],
        releaseID: String? = "42", friendID: Int? = 7, audio: String? = "audio/a.m4a"
    ) -> Track {
        Track(
            trackID: "t1", friendID: friendID, releaseID: releaseID, position: position,
            title: "Title", artist: "Artist", albumName: "Album", physicalIdentifier: libraryID,
            duration: duration, albumThumbnailURL: nil, localAudioURL: audio, bpm: bpm, embedding: nil,
            key: key, genreTags: genres
        )
    }

    // MARK: Section order

    func testSectionsFollowThePageOrder() {
        XCTAssertEqual(TrackPage.sections(for: track()), [
            .cover, .titleBlock, .strip, .actions, .genres, .playsWellWith, .playlistsAndLinks, .technical,
        ])
    }

    func testGenresDropOutWhenTheTrackHasNone() {
        XCTAssertEqual(TrackPage.sections(for: track(genres: [])), [
            .cover, .titleBlock, .strip, .actions, .playsWellWith, .playlistsAndLinks, .technical,
        ])
    }

    // MARK: Strip

    func testStripHasFiveCellsInOrder() {
        let cells = TrackPage.strip(for: track())
        XCTAssertEqual(cells.map(\.kind), [.libraryID, .side, .length, .bpm, .key])
        XCTAssertEqual(cells.map(\.text), ["LP-311", "A", "6:12", "122", "8A"])
    }

    func testStripKeepsAllFiveCellsWhenValuesAreMissing() {
        let noBPM = TrackPage.strip(for: track(bpm: nil))
        XCTAssertEqual(noBPM.count, 5)
        XCTAssertEqual(noBPM.map(\.text), ["LP-311", "A", "6:12", "—", "8A"])

        let noKey = TrackPage.strip(for: track(key: nil))
        XCTAssertEqual(noKey.map(\.text), ["LP-311", "A", "6:12", "122", "—"])

        let noSide = TrackPage.strip(for: track(position: "3"))
        XCTAssertEqual(noSide.map(\.text), ["LP-311", "—", "6:12", "122", "8A"])

        let bare = TrackPage.strip(for: track(position: nil, duration: nil, bpm: nil, key: nil, libraryID: nil))
        XCTAssertEqual(bare.count, 5)
        XCTAssertEqual(bare.map(\.text), ["—", "—", "—", "—", "—"])
        XCTAssertTrue(bare.allSatisfy { $0.value == nil })
    }

    func testBPMShowsOneDecimalOnlyWhenNeeded() {
        XCTAssertEqual(TrackPage.bpm(122), "122")
        XCTAssertEqual(TrackPage.bpm(122.5), "122.5")
        XCTAssertEqual(TrackPage.bpm(122.04), "122")
        XCTAssertEqual(TrackPage.bpm(1234), "1234")
    }

    // MARK: Technical

    func testTechnicalRowsHoldTheIDsAndTheAudioFile() {
        XCTAssertEqual(TrackPage.technicalRows(for: track()), [
            TrackTechnicalRow(label: "Track ID", value: "t1"),
            TrackTechnicalRow(label: "Release ID", value: "42"),
            TrackTechnicalRow(label: "Friend ID", value: "7"),
            TrackTechnicalRow(label: "Audio file", value: "audio/a.m4a"),
        ])
    }

    func testTechnicalRowsLeaveOutEmptyValues() {
        let rows = TrackPage.technicalRows(for: track(releaseID: nil, friendID: nil, audio: "  "))
        XCTAssertEqual(rows.map(\.label), ["Track ID"])
    }

    // MARK: Plays well with

    private struct Boom: LocalizedError {
        var errorDescription: String? { "Server error 500: boom" }
    }

    @MainActor
    func testPlaysWellWithStartsLoadingThenLoadsSuggestions() async {
        let suggestion = track()
        let model = PlaysWellWithModel { [suggestion] }
        guard case .loading = model.state else { return XCTFail("expected loading, got \(model.state)") }

        await model.load()

        XCTAssertEqual(model.state.value?.map(\.trackID), ["t1"])
    }

    @MainActor
    func testPlaysWellWithLoadedAndEmpty() async {
        let model = PlaysWellWithModel { [] }
        await model.load()
        guard case let .loaded(tracks) = model.state else { return XCTFail("expected loaded, got \(model.state)") }
        XCTAssertTrue(tracks.isEmpty)
    }

    @MainActor
    func testPlaysWellWithFailureKeepsTheMessage() async {
        let model = PlaysWellWithModel { throw Boom() }
        await model.load()
        guard case let .failed(message) = model.state else { return XCTFail("expected failed, got \(model.state)") }
        XCTAssertEqual(message, "Server error 500: boom")
    }

    @MainActor
    func testPlaysWellWithCancellationLeavesItLoading() async {
        let model = PlaysWellWithModel { throw CancellationError() }
        await model.load()
        guard case .loading = model.state else { return XCTFail("expected loading, got \(model.state)") }
    }

    @MainActor
    func testPlaysWellWithRecoversOnReload() async {
        var shouldFail = true
        let model = PlaysWellWithModel {
            if shouldFail { throw Boom() }
            return []
        }
        await model.load()
        guard case .failed = model.state else { return XCTFail("expected failed") }
        shouldFail = false
        await model.load()
        guard case .loaded = model.state else { return XCTFail("expected loaded") }
    }
}
