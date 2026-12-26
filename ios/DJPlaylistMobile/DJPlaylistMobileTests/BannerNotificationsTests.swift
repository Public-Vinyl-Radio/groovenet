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

    private func sink(environment: PushEnvironment? = nil) -> ServerAlertTokenSink {
        let log = log!
        return ServerAlertTokenSink(credentials: PairedCredentials(defaults: defaults, store: store), environment: environment) { request in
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

    func testRegistrationCarriesTheBuildsPushEnvironment() async throws {
        for environment in [PushEnvironment.sandbox, .production] {
            log = RequestLog()
            await sink(environment: environment).register(Data([0xAB, 0x01]))
            XCTAssertEqual(try body(XCTUnwrap(log.requests.first)), ["token": "ab01", "environment": environment.rawValue])
        }
        // Deleting names no environment: the token is all the server needs.
        log = RequestLog()
        await sink(environment: .sandbox).unregister()
        XCTAssertEqual(try body(XCTUnwrap(log.requests.first)), [:])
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

    func testEnableAsksForAlertAndSoundButNotBadgeThenRegisters() async {
        let center = FakeCenter(status: .notDetermined)
        var registrations = 0
        let banners = BannerNotifications(center: center, registerRemote: { registrations += 1 }, sink: sink())
        await banners.enable()
        XCTAssertEqual(center.requested, [[.alert, .sound]])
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

    func testReadsTheDeepLinkFromAPushPayload() {
        let link = "groovenet://albums/of-the-day?date=2026-12-22"
        XCTAssertEqual(BannerNotifications.deepLink(in: ["deep_link": link]), link)
        XCTAssertNil(BannerNotifications.deepLink(in: ["aps": [:]]))
        XCTAssertNil(BannerNotifications.deepLink(in: ["deep_link": 5]))
    }

    func testTappingTheAlbumOfTheDayBannerOpensThePicksScreen() throws {
        let banners = BannerNotifications(center: FakeCenter(status: .authorized), registerRemote: {}, sink: sink())
        // The server's link (`picksLink`): that day's picks, whatever the day.
        banners.opened(deepLink: "groovenet://albums/of-the-day?date=2026-12-22")
        let link = try XCTUnwrap(DeepLink.parse(try XCTUnwrap(banners.openedURL)))
        XCTAssertEqual(link, .albumsOfTheDay(date: "2026-12-22"))

        let router = DeepLinkRouter()
        router.pending = link
        router.flushPending(hasPlayback: false)
        XCTAssertEqual(router.selectedTab, .albums)
        XCTAssertEqual(router.albumsPath.count, 1)
    }

    // MARK: Preferences (#1579)

    private func preferencesService(json: String, status: Int = 200) -> NotificationPreferencesService {
        let log = log!
        log.status = status
        return NotificationPreferencesService(credentials: PairedCredentials(defaults: defaults, store: store)) { request in
            log.add(request)
            let response = HTTPURLResponse(url: request.url!, statusCode: log.status, httpVersion: nil, headerFields: nil)!
            return (Data(json.utf8), response)
        }
    }

    private let listJSON = """
    {"preferences":[
      {"category":"download_failed","label":"Failed downloads","description":"A download failed.","enabled":true,"default":true},
      {"category":"wantlist_price","label":"Wantlist price hits","description":"A price hit.","enabled":false,"default":true}
    ]}
    """

    func testReadsAndWritesPreferencesWithTheHouseholdToken() async throws {
        let service = preferencesService(json: listJSON)
        let list = try await service.fetch().preferences
        XCTAssertEqual(list.map(\.category), ["download_failed", "wantlist_price"])
        XCTAssertEqual(list.map(\.enabled), [true, false])
        let get = try XCTUnwrap(log.requests.first)
        XCTAssertEqual(get.url?.absoluteString, "https://groovenet.example.ts.net/api/notifications/preferences")
        XCTAssertEqual(get.httpMethod, "GET")
        XCTAssertEqual(get.value(forHTTPHeaderField: "Authorization"), "Bearer HOUSEHOLD")

        _ = try await service.update(category: "wantlist_price", enabled: true)
        let put = log.requests[1]
        XCTAssertEqual(put.httpMethod, "PUT")
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(put.httpBody)) as? [String: [[String: Any]]])
        XCTAssertEqual(sent["preferences"]?.first?["category"] as? String, "wantlist_price")
        XCTAssertEqual(sent["preferences"]?.first?["enabled"] as? Bool, true)
    }

    func testPreferencesFailWhenNotPairedOrRefused() async {
        let refused = preferencesService(json: "{}", status: 500)
        do { _ = try await refused.fetch(); XCTFail("expected a failure") } catch {
            XCTAssertEqual(error as? NotificationPreferencesService.Failure, .http(500))
        }
        store.delete()
        do { _ = try await preferencesService(json: listJSON).fetch(); XCTFail("expected a failure") } catch {
            XCTAssertEqual(error as? NotificationPreferencesService.Failure, .notPaired)
        }
    }

    func testLoadsPreferencesAndKeepsThemWhenARefreshFails() async {
        let banners = BannerNotifications(
            center: FakeCenter(status: .authorized), registerRemote: {}, sink: sink(),
            preferencesService: preferencesService(json: listJSON), clearBadgeCount: {}
        )
        await banners.loadPreferences()
        XCTAssertEqual(banners.preferences.count, 2)
        XCTAssertNil(banners.preferencesError)
        log.status = 503
        await banners.loadPreferences()
        XCTAssertEqual(banners.preferences.count, 2)
        XCTAssertNotNil(banners.preferencesError)
    }

    func testASwitchGoesBackWhenTheServerRefuses() async {
        let service = preferencesService(json: listJSON)
        let banners = BannerNotifications(
            center: FakeCenter(status: .authorized), registerRemote: {}, sink: sink(),
            preferencesService: service, clearBadgeCount: {}
        )
        await banners.loadPreferences()
        log.status = 500
        await banners.setPreference(category: "wantlist_price", enabled: true)
        XCTAssertEqual(banners.preferences.first { $0.category == "wantlist_price" }?.enabled, false)
        XCTAssertNotNil(banners.preferencesError)
        // An unknown category changes nothing and asks nothing.
        let count = log.requests.count
        await banners.setPreference(category: "nope", enabled: true)
        XCTAssertEqual(log.requests.count, count)
        // A good save takes the server's list.
        log.status = 200
        await banners.setPreference(category: "download_failed", enabled: false)
        XCTAssertNil(banners.preferencesError)
    }

    func testPreferenceErrorsSayWhy() {
        XCTAssertTrue(BannerNotifications.message(for: NotificationPreferencesService.Failure.notPaired).contains("Pair"))
        XCTAssertTrue(BannerNotifications.message(for: Offline()).contains("reach"))
    }

    func testBecomingActiveClearsTheBadgeAndRefreshes() async {
        var cleared = 0
        var registrations = 0
        let banners = BannerNotifications(
            center: FakeCenter(status: .authorized), registerRemote: { registrations += 1 }, sink: sink(),
            clearBadgeCount: { cleared += 1 }
        )
        await banners.appBecameActive()
        XCTAssertEqual(cleared, 1)
        XCTAssertEqual(registrations, 1)
    }

    // MARK: Push gating (#1656)

    private func list(push: String) -> String {
        """
        {"preferences":[{"category":"download_failed","label":"L","description":"D","enabled":true,"default":true}]\(push)}
        """
    }

    func testReadsWhetherTheServerCanPush() async throws {
        let yes = try await preferencesService(json: list(push: ",\"push\":{\"available\":true}")).fetch()
        XCTAssertEqual(yes.pushAvailable, true)
        let no = try await preferencesService(json: list(push: ",\"push\":{\"available\":false}")).fetch()
        XCTAssertEqual(no.pushAvailable, false)
        // A server from before the field says nothing: unknown, not "no".
        let old = try await preferencesService(json: list(push: "")).fetch()
        XCTAssertNil(old.pushAvailable)
    }

    func testAServerThatCannotPushGetsNoPromptAndNoSettings() async {
        var registered = 0
        let center = FakeCenter(status: .notDetermined)
        let banners = BannerNotifications(
            center: center, registerRemote: { registered += 1 }, sink: sink(),
            preferencesService: preferencesService(json: list(push: ",\"push\":{\"available\":false}")),
            clearBadgeCount: {}
        )
        XCTAssertTrue(banners.showsPushSettings, "shown until the server says otherwise")
        await banners.loadPreferences()
        XCTAssertEqual(banners.pushAvailable, false)
        XCTAssertFalse(banners.showsPushSettings)
        await banners.enable()
        XCTAssertTrue(center.requested.isEmpty, "no permission prompt")
        center.status = .authorized
        await banners.refresh()
        XCTAssertEqual(registered, 0, "no device token for a server that can't push")
    }

    func testAServerThatCanPushKeepsTheSettingsAndPrompt() async {
        let center = FakeCenter(status: .notDetermined)
        let banners = BannerNotifications(
            center: center, registerRemote: {}, sink: sink(),
            preferencesService: preferencesService(json: list(push: ",\"push\":{\"available\":true}")),
            clearBadgeCount: {}
        )
        await banners.loadPreferences()
        XCTAssertTrue(banners.showsPushSettings)
        await banners.enable()
        XCTAssertEqual(center.requested.count, 1)
        banners.forgetRegistration()
        XCTAssertNil(banners.pushAvailable)
        XCTAssertTrue(banners.preferences.isEmpty)
    }

    func testShowsBannersInTheForeground() {
        XCTAssertTrue(BannerNotifications.foregroundPresentation.contains(.banner))
    }

    func testSettingsFooterSaysWhatIsMissing() {
        XCTAssertTrue(NotificationsSettingsSection.footer(status: .notDetermined, isPaired: false).contains("Pair"))
        XCTAssertTrue(NotificationsSettingsSection.footer(status: .denied, isPaired: true).contains("iOS Settings"))
        XCTAssertTrue(NotificationsSettingsSection.footer(status: .on, isPaired: true).contains("something needs you"))
    }
}
