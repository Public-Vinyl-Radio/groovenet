import UserNotifications
import XCTest
@testable import DJPlaylistMobile

private final class RequestLog: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [URLRequest] = []
    var status = 200
    var failure: Error?
    func add(_ request: URLRequest) { lock.withLock { all.append(request) } }
    var requests: [URLRequest] { lock.withLock { all } }
}

private struct Offline: Error {}

private final class FakeCenter: NotificationAuthorizing, @unchecked Sendable {
    var status: UNAuthorizationStatus
    var grant = true
    var failure: Error?
    var requested: [UNAuthorizationOptions] = []

    init(status: UNAuthorizationStatus) { self.status = status }

    func currentAuthorizationStatus() async -> UNAuthorizationStatus { status }

    func requestAuthorization(options: UNAuthorizationOptions) async throws -> Bool {
        requested.append(options)
        if let failure { throw failure }
        status = grant ? .authorized : .denied
        return grant
    }
}

@MainActor
final class BannerNotificationsTests: XCTestCase {
    private let server = URL(string: "https://groovenet.example.ts.net")!
    private var defaults: UserDefaults!
    private var store: InMemoryTokenStore!
    private var log: RequestLog!

    override func setUp() {
        super.setUp()
        defaults = UserDefaults(suiteName: "banner-tests-\(UUID().uuidString)")
        store = InMemoryTokenStore(token: "HOUSEHOLD")
        log = RequestLog()
        defaults.set(server.absoluteString, forKey: PairedCredentials.pairedServerURLKey)
    }

    private func sink() -> ServerAlertTokenSink {
        let log = log!
        return ServerAlertTokenSink(credentials: PairedCredentials(defaults: defaults, store: store)) { request in
            log.add(request)
            if let failure = log.failure { throw failure }
            let response = HTTPURLResponse(url: request.url!, statusCode: log.status, httpVersion: nil, headerFields: nil)!
            return (Data(), response)
        }
    }

    private func body(_ request: URLRequest) throws -> [String: String] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: String])
    }

    // MARK: ServerAlertTokenSink

    func testRegistersTheDeviceTokenWithThePairedServer() async throws {
        await sink().register(Data([0xAB, 0x01]))
        let request = try XCTUnwrap(log.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "https://groovenet.example.ts.net/api/push/alert-tokens")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer HOUSEHOLD")
        XCTAssertEqual(try body(request), ["token": "ab01"])
    }

    func testDeletesAllTokensForThePairingBeingForgotten() async throws {
        await sink().unregister()
        store.delete()
        let other = URL(string: "https://other.example.ts.net")!
        await sink().unregister(pairing: (other, "OLD"))
        XCTAssertEqual(log.requests.map(\.httpMethod), ["DELETE", "DELETE"])
        XCTAssertEqual(try body(log.requests[0]), [:])
        XCTAssertEqual(log.requests[1].url?.host, "other.example.ts.net")
        XCTAssertEqual(log.requests[1].value(forHTTPHeaderField: "Authorization"), "Bearer OLD")
    }

    func testSinkSendsNothingWhenNotPairedAndSurvivesErrors() async {
        log.status = 500
        await sink().register(Data([1]))
        log.failure = Offline()
        await sink().register(Data([1]))
        XCTAssertEqual(log.requests.count, 2)
        store.delete()
        await sink().register(Data([1]))
        await sink().unregister()
        XCTAssertEqual(log.requests.count, 2)
    }

    // MARK: BannerNotifications

    func testMapsAuthorizationToStatus() {
        XCTAssertEqual(BannerNotifications.status(for: .authorized), .on)
        XCTAssertEqual(BannerNotifications.status(for: .provisional), .on)
        XCTAssertEqual(BannerNotifications.status(for: .ephemeral), .on)
        XCTAssertEqual(BannerNotifications.status(for: .denied), .denied)
        XCTAssertEqual(BannerNotifications.status(for: .notDetermined), .notDetermined)
    }

    func testRefreshNeverAsksAndRegistersOnlyWhenAllowed() async {
        let center = FakeCenter(status: .notDetermined)
        var registrations = 0
        let banners = BannerNotifications(center: center, registerRemote: { registrations += 1 }, sink: sink())
        await banners.refresh()
        XCTAssertEqual(banners.status, .notDetermined)
        XCTAssertEqual(registrations, 0)
        XCTAssertTrue(center.requested.isEmpty)

        center.status = .authorized
        await banners.refresh()
        XCTAssertEqual(banners.status, .on)
        XCTAssertEqual(registrations, 1)
    }

    func testEnableAsksForAlertSoundAndBadgeThenRegisters() async {
        let center = FakeCenter(status: .notDetermined)
        var registrations = 0
        let banners = BannerNotifications(center: center, registerRemote: { registrations += 1 }, sink: sink())
        await banners.enable()
        XCTAssertEqual(center.requested, [[.alert, .sound, .badge]])
        XCTAssertEqual(banners.status, .on)
        XCTAssertEqual(registrations, 1)
    }

    func testEnableSettlesOnDeniedWhenRefusedOrFailing() async {
        let center = FakeCenter(status: .notDetermined)
        center.grant = false
        var registrations = 0
        let banners = BannerNotifications(center: center, registerRemote: { registrations += 1 }, sink: sink())
        await banners.enable()
        XCTAssertEqual(banners.status, .denied)

        let failing = FakeCenter(status: .notDetermined)
        failing.failure = Offline()
        let other = BannerNotifications(center: failing, registerRemote: { registrations += 1 }, sink: sink())
        await other.enable()
        XCTAssertEqual(other.status, .notDetermined)
        XCTAssertEqual(registrations, 0)
    }

    func testReportsEachDistinctRegistrationOnce() async throws {
        let banners = BannerNotifications(center: FakeCenter(status: .authorized), registerRemote: {}, sink: sink())
        await banners.didRegister(deviceToken: Data([0x01]))
        await banners.didRegister(deviceToken: Data([0x01]))
        XCTAssertEqual(log.requests.count, 1)
        // A new device token goes up.
        await banners.didRegister(deviceToken: Data([0x02]))
        XCTAssertEqual(try body(log.requests[1]), ["token": "02"])
        // After unpairing and pairing again, the same token is reported again.
        banners.forgetRegistration()
        await banners.didRegister(deviceToken: Data([0x02]))
        XCTAssertEqual(log.requests.count, 3)
        // Not paired: nothing to report to.
        store.delete()
        banners.forgetRegistration()
        await banners.didRegister(deviceToken: Data([0x03]))
        XCTAssertEqual(log.requests.count, 3)
        banners.didFailToRegister(Offline())
    }

    func testHoldsATappedBannersLink() throws {
        let banners = BannerNotifications(center: FakeCenter(status: .authorized), registerRemote: {}, sink: sink())
        banners.opened(deepLink: nil)
        XCTAssertNil(banners.openedURL)
        banners.opened(deepLink: "groovenet://settings")
        XCTAssertEqual(banners.openedURL, URL(string: "groovenet://settings"))
        XCTAssertEqual(DeepLink.parse(try XCTUnwrap(banners.openedURL)), .settings)
    }

    func testShowsBannersInTheForeground() {
        XCTAssertTrue(BannerNotifications.foregroundPresentation.contains(.banner))
    }

    func testSettingsFooterSaysWhatIsMissing() {
        XCTAssertTrue(NotificationsSettingsSection.footer(status: .notDetermined, isPaired: false).contains("Pair"))
        XCTAssertTrue(NotificationsSettingsSection.footer(status: .denied, isPaired: true).contains("iOS Settings"))
        XCTAssertTrue(NotificationsSettingsSection.footer(status: .on, isPaired: true).contains("failed download"))
    }
}
