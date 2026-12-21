import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class ListRowTests: XCTestCase {
    private func albums() throws -> [Album] {
        try JSONDecoder().decode(AlbumSearchResponse.self, from: Data(ListFixtures.albums.utf8)).hits
    }

    private func tracks() throws -> [Track] {
        try JSONDecoder().decode(TrackSearchResponse.self, from: Data(ListFixtures.tracks.utf8)).hits
    }

    private func album(_ title: String) throws -> Album {
        try XCTUnwrap(albums().first { $0.name == title })
    }

    private func track(_ title: String) throws -> Track {
        try XCTUnwrap(tracks().first { $0.title == title })
    }

    // MARK: Album decoding

    func testAlbumDecodesOwnershipAndTheFieldsTheRowNeeds() throws {
        let garra = try album("Garra")
        XCTAssertEqual(garra.ownership, .owned)
        XCTAssertEqual(garra.country, "Spain")
        XCTAssertEqual(garra.catalogNumber, "VAMPI 317")
        XCTAssertEqual(garra.originalYear, 1971)
        XCTAssertEqual(garra.year, "2025")
        XCTAssertNil(garra.market)
        XCTAssertFalse(garra.onBandcamp)
        XCTAssertEqual(try album("Salad Days").ownership, .passed)
    }

    func testAlbumDecodesTheMarketSummary() throws {
        let market = try XCTUnwrap(album("Here Comes The Cowboy").market)
        XCTAssertEqual(market.numForSale, 21)
        XCTAssertEqual(market.lowestPrice, 43.01)
        XCTAssertEqual(market.currency, "USD")
        XCTAssertTrue(market.repressAvailable)
        XCTAssertFalse(market.deal)
    }

    func testAnAlbumWithoutOwnershipReadsAsOwned() throws {
        let json = #"{"hits":[{"release_id":"1","friend_id":1,"title":"T","artist":"A"}]}"#
        let hit = try XCTUnwrap(JSONDecoder().decode(AlbumSearchResponse.self, from: Data(json.utf8)).hits.first)
        XCTAssertEqual(hit.ownership, .owned)
        XCTAssertEqual(Ownership(serverValue: "surprise"), .owned)
        XCTAssertEqual(Ownership(serverValue: "Wanted"), .wanted)
    }

    // MARK: Album row

    func testOwnedAlbumHasNoTags() throws {
        XCTAssertTrue(try album("Garra").rowTags.isEmpty)
    }

    func testWantedAlbumLeadsWithWantedThenOneMarketTag() throws {
        let tags = try album("Here Comes The Cowboy").rowTags
        XCTAssertEqual(tags.map(\.text), ["Wanted", "21 for sale from $43.01"])
        XCTAssertEqual(tags.first?.kind, .ownership(.wanted))
        XCTAssertEqual(tags.last?.kind, .market)
    }

    func testWantedAlbumWithoutMarketDataHasOnlyWanted() throws {
        XCTAssertEqual(try album("Tercos").rowTags.map(\.text), ["Wanted"])
    }

    func testPassedAlbumHasPassedAndNeverAMarketTag() throws {
        XCTAssertEqual(try album("Salad Days").rowTags.map(\.text), ["Passed"])
    }

    func testMarketLabelWhenNothingIsForSale() {
        XCTAssertEqual(AlbumMarket(numForSale: 0, lowestPrice: nil, currency: nil).priceLabel, "None for sale")
        XCTAssertEqual(AlbumMarket(numForSale: 3, lowestPrice: 12.5, currency: nil).priceLabel, "3 for sale from 12.50")
    }

    func testAlbumMetaLineIsLabelCountryAndTheOriginalYear() throws {
        XCTAssertEqual(try album("Garra").metaLine, "Odeon · Spain (1971)")
    }

    func testAlbumMetaLineDropsWhatIsMissing() {
        let bare = Album(
            rawID: nil, releaseID: "1", friendID: 1, artist: "A", name: "T", physicalIdentifier: nil,
            coverURLString: nil, year: "0", label: nil, format: nil, genres: nil, styles: nil, trackCount: nil
        )
        XCTAssertNil(bare.metaLine)
        let labelOnly = Album(
            rawID: nil, releaseID: "1", friendID: 1, artist: "A", name: "T", physicalIdentifier: nil,
            coverURLString: nil, year: "1999", label: "Warp", format: nil, genres: nil, styles: nil, trackCount: nil
        )
        XCTAssertEqual(labelOnly.metaLine, "Warp (1999)")
    }

    func testAlbumCountItemsShowTracksAndOnlyAnInformativeFormat() throws {
        XCTAssertEqual(try album("Garra").countItems, ["11 tracks"])
        let cd = Album(
            rawID: nil, releaseID: "1", friendID: 1, artist: "A", name: "T", physicalIdentifier: nil,
            coverURLString: nil, year: nil, label: nil, format: "CD", genres: nil, styles: nil, trackCount: 1
        )
        XCTAssertEqual(cd.countItems, ["1 track", "CD"])
    }

    func testAlbumAccessibilityReadsTitleArtistThenWantedFirst() throws {
        let label = try album("Here Comes The Cowboy").rowAccessibilityLabel
        XCTAssertTrue(label.hasPrefix("Here Comes The Cowboy, Mac Demarco, Wanted, 21 for sale from $43.01"), label)
    }

    // MARK: Years

    func testYearRuleShowsTheOriginalYearElseThePressing() {
        XCTAssertEqual(RowYear.display(year: "2025", originalYear: 1971), 1971)
        XCTAssertEqual(RowYear.display(year: "1998", originalYear: nil), 1998)
        XCTAssertNil(RowYear.display(year: "0", originalYear: nil))
        XCTAssertNil(RowYear.display(year: "abc", originalYear: nil))
        XCTAssertEqual(RowYear.differingPressing(year: "2025", originalYear: 1971), 2025)
        XCTAssertNil(RowYear.differingPressing(year: "1971", originalYear: 1971))
        XCTAssertNil(RowYear.differingPressing(year: "2025", originalYear: nil))
    }

    // MARK: Track decoding

    func testTrackDecodesTheRowFields() throws {
        let cafona = try track("O Cafona")
        XCTAssertEqual(cafona.albumOwnership, "owned")
        XCTAssertEqual(cafona.year, "1971")
        XCTAssertEqual(cafona.originalYear, 1971)
        XCTAssertEqual(cafona.position, "B5")
        XCTAssertEqual(cafona.bpm, 178)
        XCTAssertEqual(cafona.key, "F major")
        XCTAssertNil(cafona.keyConfidence)
        let digital = try track("Digital Cowboy")
        XCTAssertEqual(digital.bpmConfidence, 0.144)
        XCTAssertEqual(digital.keyConfidence, 0.596)
        XCTAssertEqual(try track("Here Comes The Cowboy").rowOwnership, .wanted)
    }

    func testTrackSurvivesAnEncodeDecodeRoundTrip() throws {
        let original = try track("Digital Cowboy")
        let copy = try JSONDecoder().decode(Track.self, from: JSONEncoder().encode(original))
        XCTAssertEqual(copy.albumOwnership, original.albumOwnership)
        XCTAssertEqual(copy.year, original.year)
        XCTAssertEqual(copy.originalYear, original.originalYear)
        XCTAssertEqual(copy.bpmConfidence, original.bpmConfidence)
        XCTAssertEqual(copy.keyConfidence, original.keyConfidence)
    }

    // MARK: Track row

    func testAlbumLineIsAlbumAndTheOriginalYear() throws {
        XCTAssertEqual(try track("O Cafona").albumLine, "Garra (1971)")
    }

    func testMetaLineFollowsTheWebCardsOrder() throws {
        let items = try track("O Cafona").metaItems
        XCTAssertEqual(items, [
            .libraryID("LP-292"), .position("B5"), .duration("3:28"),
            .bpm(text: "178 BPM", lowConfidence: false),
            .key(camelot: "7B", name: "F major", lowConfidence: false),
        ])
    }

    func testLowConfidenceMarksTheKeyAndBPM() throws {
        let items = try track("Digital Cowboy").metaItems
        XCTAssertTrue(items.contains(.key(camelot: "2A", name: "Eb minor", lowConfidence: true)))
        XCTAssertFalse(items.contains { if case .bpm(_, true) = $0 { true } else { false } })
        let uncertain = Track(
            trackID: "t", friendID: 1, releaseID: "1", position: nil, title: "T", artist: "A", albumName: nil,
            physicalIdentifier: nil, duration: nil, albumThumbnailURL: nil, localAudioURL: nil, bpm: 100,
            embedding: nil, bpmConfidence: 0.05
        )
        XCTAssertEqual(uncertain.metaItems, [.bpm(text: "100 BPM", lowConfidence: true)])
    }

    func testAnUnanalysedTrackHasNoBPMOrKey() throws {
        let items = try track("Destinazione Sud").metaItems
        XCTAssertFalse(items.contains { if case .bpm = $0 { true } else { false } })
        XCTAssertFalse(items.contains { if case .key = $0 { true } else { false } })
    }

    func testMetaVariantsDropTheKeyNameThenItemsFromTheEnd() {
        let items: [TrackMetaItem] = [
            .libraryID("LP-1"), .duration("3:00"), .key(camelot: "8A", name: "A minor", lowConfidence: false), .offline,
        ]
        let variants = TrackMetaItem.variants(of: items)
        XCTAssertEqual(variants.first, items)
        XCTAssertEqual(variants[1].map(\.withoutKeyName), variants[1])
        XCTAssertEqual(variants.map(\.count), [4, 4, 3, 2, 1])
        XCTAssertEqual(variants.last, [.libraryID("LP-1")])
        XCTAssertTrue(TrackMetaItem.variants(of: []).isEmpty)
    }

    func testTrackAccessibilityReadsWantedBeforeTheAlbum() throws {
        let label = try track("Here Comes The Cowboy").rowAccessibilityLabel(offline: true)
        XCTAssertTrue(label.hasPrefix("Here Comes The Cowboy, Mac Demarco, Wanted, Here Comes The Cowboy (2019)"), label)
        XCTAssertTrue(label.hasSuffix("Available offline"), label)
    }

    func testCamelotCodes() {
        XCTAssertEqual(Camelot.code(for: "A minor"), "8A")
        XCTAssertEqual(Camelot.code(for: "  f#  MAJOR "), "2B")
        XCTAssertEqual(Camelot.code(for: "11b"), "11B")
        XCTAssertNil(Camelot.code(for: "nonsense"))
        XCTAssertNil(Camelot.code(for: nil))
        XCTAssertEqual(Camelot.name(for: "A minor"), "A minor")
        XCTAssertNil(Camelot.name(for: "8A"))
    }

    // MARK: Unavailable playlist entries (#1618)

    func testAnUnavailableEntrySaysSoInsteadOfInventingAnArtist() throws {
        let bare = try JSONDecoder().decode(Track.self, from: Data(#"{"track_id":"34956911-A1","friend_id":6}"#.utf8))
        XCTAssertTrue(bare.isUnavailable)
        XCTAssertEqual(bare.rowTitle, "Track unavailable")
        XCTAssertNil(bare.rowArtist)
        XCTAssertEqual(bare.metaItems, [])
        XCTAssertEqual(bare.rowAccessibilityLabel(offline: false), "Track unavailable")
        XCTAssertEqual(bare.displayArtist, "Unknown artist")

        let identified = try JSONDecoder().decode(
            Track.self, from: Data(#"{"track_id":"34956911-A1","friend_id":6,"library_identifier":"ARG-007","duration":"3:41"}"#.utf8)
        )
        XCTAssertEqual(identified.metaItems, [.libraryID("ARG-007")])
        XCTAssertEqual(identified.rowAccessibilityLabel(offline: false), "Track unavailable, Library ID ARG-007")
    }

    func testALoadedTrackKeepsItsTitleAndArtist() throws {
        let loaded = try JSONDecoder().decode(
            Track.self, from: Data(#"{"track_id":"7067849-A3","friend_id":6,"title":"Viejas Mascarillas","artist":"Los Argentinos"}"#.utf8)
        )
        XCTAssertFalse(loaded.isUnavailable)
        XCTAssertEqual(loaded.rowTitle, "Viejas Mascarillas")
        XCTAssertEqual(loaded.rowArtist, "Los Argentinos")
    }
}
