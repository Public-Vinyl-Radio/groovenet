import XCTest
@testable import DJPlaylistMobile

final class SettingsVersionTests: XCTestCase {
    func testShowsVersionAndBuild() {
        XCTAssertEqual(SettingsView.versionLabel(version: "0.4.7", build: "1591"), "0.4.7 (1591)")
    }

    func testFallsBackWhenOnePartIsMissing() {
        XCTAssertEqual(SettingsView.versionLabel(version: "0.4.7", build: nil), "0.4.7")
        XCTAssertEqual(SettingsView.versionLabel(version: nil, build: "1591"), "1591")
        XCTAssertEqual(SettingsView.versionLabel(version: nil, build: nil), "Unknown")
    }
}
