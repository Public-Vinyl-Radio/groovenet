import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class TrackPageTests: XCTestCase {
    private func track(
        position: String? = "A2", duration: String? = "6:12", bpm: Double? = 122,
        key: String? = "8A", libraryID: String? = "LP-311", genres: [String] = ["Dub Techno"],
        releaseID: String? = "42", friendID: Int? = 7, audio: String? = "audio/a.m4a",
        ownership: String? = nil, album: String? = "Album", year: String? = nil, originalYear: Int? = nil,
        discogs: String? = nil, youtube: String? = nil
    ) -> Track {
        Track(
            trackID: "t1", friendID: friendID, releaseID: releaseID, position: position,
            title: "Title", artist: "Artist", albumName: album, physicalIdentifier: libraryID,
            duration: duration, albumThumbnailURL: nil, localAudioURL: audio, bpm: bpm, embedding: nil,
            discogsURL: discogs, youtubeURL: youtube,
            key: key, genreTags: genres, albumOwnership: ownership, year: year, originalYear: originalYear
        )
    }

    // MARK: Section order

    func testSectionsFollowThePageOrder() {
        XCTAssertEqual(TrackPage.sections(for: track(discogs: "https://www.discogs.com/release/1")), [
            .cover, .titleBlock, .actions, .strip, .genres, .playsWellWith, .playlists, .links, .file,
        ])
    }

    func testGenresLinksAndFileDropOutWhenTheTrackHasNone() {
        XCTAssertEqual(TrackPage.sections(for: track(genres: [], audio: nil)), [
            .cover, .titleBlock, .actions, .strip, .playsWellWith, .playlists,
        ])
        XCTAssertEqual(TrackPage.sections(for: track(audio: "  ")).contains(.file), false)
    }

    func testInPlaylistsHidesWhenTheTrackIsInNone() {
        XCTAssertFalse(TrackPage.sections(for: track(), inPlaylists: false).contains(.playlists))
    }

    func testLinksNeedAUsableURL() {
        XCTAssertFalse(TrackPage.hasLinks(track()))
        XCTAssertFalse(TrackPage.hasLinks(track(youtube: "not a url")))
        XCTAssertTrue(TrackPage.hasLinks(track(discogs: "https://www.discogs.com/release/1")))
    }

    func testAlbumYearLineUsesTheOriginalYearElseThePressing() {
        XCTAssertEqual(TrackPage.albumYearLine(for: track()), "Album")
        XCTAssertEqual(TrackPage.albumYearLine(for: track(year: "2019")), "Album · 2019")
        XCTAssertEqual(TrackPage.albumYearLine(for: track(year: "2019", originalYear: 1971)), "Album · 1971")
        XCTAssertNil(TrackPage.albumYearLine(for: track(album: nil)))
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

    func testWantedTrackHasATagInsteadOfAnID() {
        let wanted = track(libraryID: nil, ownership: "wanted")
        let cell = TrackPage.strip(for: wanted)[0]
        XCTAssertEqual(cell.ownership, .wanted)
        XCTAssertEqual(cell.accessibilityText, "ID Wanted")
        XCTAssertEqual(TrackPage.strip(for: track(libraryID: nil))[0].ownership, nil)
        XCTAssertEqual(TrackPage.strip(for: track(libraryID: nil))[0].accessibilityText, "ID unknown")
        XCTAssertNil(TrackPage.strip(for: track(ownership: "owned"))[0].ownership)
    }

    func testKeyCellCarriesTheCamelotCodeAndName() {
        let cell = TrackPage.strip(for: track(key: "A major"))[4]
        XCTAssertEqual(cell.camelot, "11B")
        XCTAssertEqual(cell.keyName, "A major")
        XCTAssertEqual(TrackPage.strip(for: track(key: "8A"))[4].keyName, nil)
        XCTAssertNil(TrackPage.strip(for: track(key: nil))[4].camelot)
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
