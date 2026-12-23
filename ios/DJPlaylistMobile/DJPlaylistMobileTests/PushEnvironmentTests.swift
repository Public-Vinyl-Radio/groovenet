import XCTest
@testable import DJPlaylistMobile

final class PushEnvironmentTests: XCTestCase {
    /// A provisioning profile is a signed CMS blob with an XML plist inside; the bytes around
    /// the plist are binary, as here.
    private func profile(_ entitlements: String) -> Data {
        var data = Data([0x30, 0x82, 0x0A, 0xFF, 0x06, 0x09])
        data.append(Data("""
        <?xml version="1.0" encoding="UTF-8"?>
        <plist version="1.0"><dict>
        <key>Name</key><string>iOS Team Provisioning Profile</string>
        <key>Entitlements</key><dict>\(entitlements)</dict>
        </dict></plist>
        """.utf8))
        data.append(Data([0xDE, 0xAD, 0xBE, 0xEF, 0x00]))
        return data
    }

    func testDevelopmentProfileIsSandbox() {
        let data = profile("<key>aps-environment</key><string>development</string>")
        XCTAssertEqual(PushEnvironment.parse(profile: data), .sandbox)
    }

    func testProductionProfileIsProduction() {
        let data = profile("<key>aps-environment</key><string>production</string>")
        XCTAssertEqual(PushEnvironment.parse(profile: data), .production)
    }

    func testUnknownOrMissingEntitlementIsUnknown() {
        XCTAssertNil(PushEnvironment.parse(profile: profile("<key>aps-environment</key><string>staging</string>")))
        XCTAssertNil(PushEnvironment.parse(profile: profile("<key>get-task-allow</key><true/>")))
    }

    func testUnreadableProfileIsUnknown() {
        XCTAssertNil(PushEnvironment.parse(profile: Data([0x01, 0x02, 0x03])))
        XCTAssertNil(PushEnvironment.parse(profile: Data("<?xml no end".utf8)))
        XCTAssertNil(PushEnvironment.parse(profile: Data("<?xml version=\"1.0\"?><plist><array/></plist>".utf8)))
    }

    func testNoProfileMeansAnAppStoreOrTestFlightBuild() {
        let app = Bundle(path: Bundle.main.bundlePath) ?? .main
        XCTAssertEqual(PushEnvironment.detect(bundle: app, isSimulator: false, read: { _ in nil }), .production)
    }

    func testReadsTheProfileOfTheAppBundle() {
        var asked: [URL] = []
        let data = profile("<key>aps-environment</key><string>development</string>")
        let result = PushEnvironment.detect(bundle: .main, isSimulator: false) { url in
            asked.append(url)
            return data
        }
        XCTAssertEqual(result, .sandbox)
        XCTAssertEqual(asked.map(\.lastPathComponent), [PushEnvironment.profileName])
    }

    func testAnUnreadableProfileOnDiskIsUnknown() {
        XCTAssertNil(PushEnvironment.detect(bundle: .main, isSimulator: false, read: { _ in Data([0x00]) }))
    }

    func testAnExtensionReadsTheHostAppsProfile() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "push-env-\(UUID().uuidString)")
        let appex = root.appending(path: "Groovenet.app/PlugIns/GroovenetNowPlaying.appex")
        try FileManager.default.createDirectory(at: appex, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let bundle = try XCTUnwrap(Bundle(url: appex))
        var asked: URL?
        _ = PushEnvironment.detect(bundle: bundle, isSimulator: false) { url in
            asked = url
            return nil
        }
        XCTAssertEqual(asked?.deletingLastPathComponent().lastPathComponent, "Groovenet.app")
    }

    func testTheSimulatorIsSandboxWhateverTheProfile() {
        XCTAssertEqual(PushEnvironment.detect(isSimulator: true, read: { _ in nil }), .sandbox)
        XCTAssertEqual(PushEnvironment.runningInSimulator, PushEnvironment.detect() == .sandbox)
    }
}
