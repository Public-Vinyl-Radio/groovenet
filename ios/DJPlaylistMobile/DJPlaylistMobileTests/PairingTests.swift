import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

final class PairingLinkTests: XCTestCase {
    private func parse(_ string: String) -> PairingLink? {
        PairingLink.parse(URL(string: string)!)
    }

    func testParsesServerAndToken() {
        let link = parse("groovenet://pair?server=http%3A%2F%2Fgn.local%3A3000&token=abc123")
        XCTAssertEqual(link?.server, URL(string: "http://gn.local:3000"))
        XCTAssertEqual(link?.token, "abc123")
    }

    func testAcceptsBareHostServerAndTrailingSlash() {
        XCTAssertEqual(parse("groovenet://pair/?server=gn.local&token=t")?.server, URL(string: "http://gn.local"))
        XCTAssertEqual(parse("groovenet://pair?server=https%3A%2F%2Fgn.example%2F&token=t")?.server.host, "gn.example")
    }

    func testRejectsMissingOrBadParameters() {
        XCTAssertNil(parse("groovenet://pair"))
        XCTAssertNil(parse("groovenet://pair?server=http%3A%2F%2Fh"))
        XCTAssertNil(parse("groovenet://pair?token=t"))
        XCTAssertNil(parse("groovenet://pair?server=&token=t"))
        XCTAssertNil(parse("groovenet://pair?server=http%3A%2F%2Fh&token="))
        XCTAssertNil(parse("groovenet://pair?server=ftp%3A%2F%2Fh&token=t"))
        XCTAssertNil(parse("groovenet://pair?server=http%3A%2F%2Fh%2Fpath&token=t"))
        XCTAssertNil(parse("groovenet://pair?server=http%3A%2F%2Fu%3Ap%40h&token=t"))
        XCTAssertNil(parse("groovenet://pair?server=http%3A%2F%2Fh&token=a%20b"))
        XCTAssertNil(parse("groovenet://pair?server=http%3A%2F%2Fh&token=" + String(repeating: "x", count: 513)))
    }

    func testRejectsOtherSchemesHostsAndPaths() {
        XCTAssertNil(parse("https://pair?server=http%3A%2F%2Fh&token=t"))
        XCTAssertNil(parse("groovenet://settings?server=http%3A%2F%2Fh&token=t"))
        XCTAssertNil(parse("groovenet://pair/extra?server=http%3A%2F%2Fh&token=t"))
    }

    func testPastedTokenUsesTheCurrentServer() {
        let server = URL(string: "http://gn.local:3000")!
        XCTAssertEqual(PairingLink.parse(pasted: "  secret\n", fallbackServer: server)?.token, "secret")
        XCTAssertEqual(PairingLink.parse(pasted: "secret", fallbackServer: server)?.server, server)
        XCTAssertNil(PairingLink.parse(pasted: "secret", fallbackServer: nil))
        XCTAssertNil(PairingLink.parse(pasted: "two words", fallbackServer: server))
        XCTAssertNil(PairingLink.parse(pasted: "", fallbackServer: server))
    }

    func testPastedLinkCarriesItsOwnServer() {
        let link = PairingLink.parse(
            pasted: "groovenet://pair?server=http%3A%2F%2Fother&token=t",
            fallbackServer: URL(string: "http://gn.local")!
        )
        XCTAssertEqual(link?.server, URL(string: "http://other"))
        XCTAssertNil(PairingLink.parse(pasted: "groovenet://pair?server=bad", fallbackServer: URL(string: "http://gn.local")!))
    }

    func testDescriptionNeverContainsTheToken() {
        let link = PairingLink(server: URL(string: "http://h")!, token: "TOP-SECRET")
        XCTAssertFalse("\(link)".contains("TOP-SECRET"))
        XCTAssertFalse(String(reflecting: link).contains("TOP-SECRET"))
    }

    func testOriginMatching() {
        let http = URL(string: "http://H.local")!
        XCTAssertTrue(ServerOrigin.matches(http, URL(string: "http://h.local:80/x")!))
        XCTAssertFalse(ServerOrigin.matches(http, URL(string: "https://h.local")!))
        XCTAssertFalse(ServerOrigin.matches(http, URL(string: "http://h.local:3000")!))
        XCTAssertFalse(ServerOrigin.matches(http, URL(string: "http://other")!))
        XCTAssertTrue(ServerOrigin.matches(URL(string: "https://a")!, URL(string: "https://a:443")!))
    }
}

final class TokenStoreTests: XCTestCase {
    func testInMemoryRoundTrip() throws {
        let store = InMemoryTokenStore()
        XCTAssertNil(store.read())
        try store.save("one")
        XCTAssertEqual(store.read(), "one")
        try store.save("two")
        XCTAssertEqual(store.read(), "two")
        store.delete()
        XCTAssertNil(store.read())
    }

    func testKeychainRoundTrip() throws {
        let store = KeychainTokenStore(service: "test.\(UUID().uuidString)")
        defer { store.delete() }
        XCTAssertNil(store.read())
        try store.save("first")
        try store.save("second")
        XCTAssertEqual(store.read(), "second")
        store.delete()
        XCTAssertNil(store.read())
    }
}

@MainActor
final class AppStatePairingTests: XCTestCase {
    private var defaults: UserDefaults!
    private let server = URL(string: "http://gn.local:3000")!

    override func setUp() {
        super.setUp()
        let name = "pairing-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: name)
    }

    override func tearDown() {
        APICredentials.provider = nil
        super.tearDown()
    }

    private let unregistered = UnregisterLog()

    private func makeState(_ store: TokenStore = InMemoryTokenStore()) -> AppState {
        let log = unregistered
        return AppState(defaults: defaults, tokenStore: store) { server, token in log.add(server, token) }
    }

    func testUnpairTellsTheServerWithTheTokenItForgets() async throws {
        let store = InMemoryTokenStore()
        let state = makeState(store)
        XCTAssertNil(state.unpair(), "not paired: nothing to tell")
        try state.pair(server: server, token: "SECRET-TOKEN", profileName: "Sam")
        await state.unpair()?.value
        XCTAssertEqual(unregistered.calls.map(\.0), [server])
        XCTAssertEqual(unregistered.calls.map(\.1), ["SECRET-TOKEN"])
        XCTAssertNil(store.read())
    }

    func testPairSavesTokenInStoreAndNotInDefaults() throws {
        let store = InMemoryTokenStore()
        let state = makeState(store)
        XCTAssertFalse(state.isPaired)
        try state.pair(server: server, token: "SECRET-TOKEN", profileName: "Sam")

        XCTAssertTrue(state.isPaired)
        XCTAssertEqual(state.pairedProfileName, "Sam")
        XCTAssertEqual(state.serverURLString, server.absoluteString)
        XCTAssertEqual(store.read(), "SECRET-TOKEN")
        for (_, value) in defaults.dictionaryRepresentation() {
            XCTAssertFalse("\(value)".contains("SECRET-TOKEN"))
        }
    }

    func testPairingSurvivesARestart() throws {
        let store = InMemoryTokenStore()
        try makeState(store).pair(server: server, token: "t", profileName: "Sam")
        let restarted = makeState(store)
        XCTAssertTrue(restarted.isPaired)
        XCTAssertEqual(restarted.pairedProfileName, "Sam")
        XCTAssertTrue(restarted.tokenAppliesToCurrentServer)
    }

    func testUnpairClearsEverything() throws {
        let store = InMemoryTokenStore()
        let state = makeState(store)
        try state.pair(server: server, token: "t", profileName: "Sam")
        state.unpair()
        XCTAssertFalse(state.isPaired)
        XCTAssertNil(state.pairedProfileName)
        XCTAssertNil(store.read())
        XCTAssertNil(APICredentials.provider?(server))
        XCTAssertFalse(makeState(store).isPaired)
    }

    func testPairWithoutAProfileNameForgetsTheOldOne() throws {
        let state = makeState()
        try state.pair(server: server, token: "t", profileName: "Sam")
        try state.pair(server: server, token: "t2", profileName: nil)
        XCTAssertNil(state.pairedProfileName)
    }

    func testTokenIsOnlyProvidedToThePairedServer() throws {
        let state = makeState()
        try state.pair(server: server, token: "t", profileName: nil)
        XCTAssertEqual(APICredentials.provider?(URL(string: "http://gn.local:3000")!), "t")
        XCTAssertNil(APICredentials.provider?(URL(string: "http://elsewhere:3000")!))
        state.updateServerURL("http://elsewhere:3000")
        XCTAssertFalse(state.tokenAppliesToCurrentServer)
        XCTAssertEqual(APICredentials.provider?(server), "t")
    }

    func testNoProviderMatchBeforePairing() {
        _ = makeState()
        XCTAssertNil(APICredentials.provider?(server))
    }

    func testRejectionOnlyFlagsAPairedServer() throws {
        let state = makeState()
        NotificationCenter.default.post(name: .apiTokenRejected, object: server)
        drain()
        XCTAssertFalse(state.needsRepair)

        try state.pair(server: server, token: "t", profileName: nil)
        NotificationCenter.default.post(name: .apiTokenRejected, object: URL(string: "http://other")!)
        drain()
        XCTAssertFalse(state.needsRepair)

        NotificationCenter.default.post(name: .apiTokenRejected, object: server)
        drain()
        XCTAssertTrue(state.needsRepair)

        try state.pair(server: server, token: "fresh", profileName: nil)
        XCTAssertFalse(state.needsRepair)
    }

    private func drain() {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
}

@MainActor
final class PairingModelTests: XCTestCase {
    private let link = PairingLink(server: URL(string: "http://gn.local:3000")!, token: "t")

    private func model(_ result: @escaping @Sendable (URL, String) async throws -> TokenIdentity) -> PairingModel {
        PairingModel(fetchIdentity: result)
    }

    private func identity(_ name: String) throws -> TokenIdentity {
        try JSONDecoder().decode(
            TokenIdentity.self,
            from: Data(#"{"user":{"id":"u","name":"\#(name)"},"scope":"write"}"#.utf8)
        )
    }

    func testAcceptedTokenAsksToConfirmWithTheProfileName() async throws {
        let who = try identity("Sam")
        let model = model { _, _ in who }
        await model.begin(link)
        XCTAssertEqual(model.request?.title, "Pair with gn.local:3000?")
        XCTAssertEqual(model.request?.message, "This app will act as Sam on gn.local:3000.")
        XCTAssertNil(model.errorMessage)
        XCTAssertFalse("\(model.request!)".contains("t\""))
    }

    func testConfirmSavesAndCancelDoesNot() async throws {
        let who = try identity("Sam")
        let model = model { _, _ in who }
        let state = AppState(defaults: UserDefaults(suiteName: UUID().uuidString), tokenStore: InMemoryTokenStore(), installCredentials: false)

        await model.begin(link)
        model.cancel()
        XCTAssertNil(model.request)
        XCTAssertFalse(state.isPaired)

        await model.begin(link)
        model.confirm(into: state)
        XCTAssertNil(model.request)
        XCTAssertTrue(state.isPaired)
        XCTAssertEqual(state.pairedProfileName, "Sam")
        model.confirm(into: state)
    }

    func testRejectedTokenShowsAnErrorAndNoConfirmation() async {
        let model = model { _, _ in throw APIError.unauthorized }
        await model.begin(link)
        XCTAssertNil(model.request)
        XCTAssertTrue(model.errorMessage?.contains("rejected") == true)
    }

    func testOldServerFallsBackToHostOnly() async {
        let model = model { _, _ in throw APIError.serverError(statusCode: 404, message: "") }
        await model.begin(link)
        XCTAssertNil(model.request?.profileName)
        XCTAssertTrue(model.request?.message.contains("can't say which profile") == true)
    }

    func testOtherFailuresAreReported() async {
        let network = model { _, _ in throw APIError.networkError("No internet connection.") }
        await network.begin(link)
        XCTAssertEqual(network.errorMessage, "No internet connection.")
        XCTAssertNil(network.request)

        let other = model { _, _ in throw URLError(.badServerResponse) }
        await other.begin(link)
        XCTAssertNotNil(other.errorMessage)

        let cancelled = model { _, _ in throw CancellationError() }
        await cancelled.begin(link)
        XCTAssertNil(cancelled.errorMessage)
    }

    func testRequestShowsHostWithoutPortWhenDefault() {
        let request = PairingRequest(link: PairingLink(server: URL(string: "https://gn.example")!, token: "t"), profileName: "A")
        XCTAssertEqual(request.host, "gn.example")
    }
}

private final class UnregisterLog: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [(URL, String)] = []
    func add(_ server: URL, _ token: String) { lock.withLock { all.append((server, token)) } }
    var calls: [(URL, String)] { lock.withLock { all } }
}

final class ServerSetupInputTests: XCTestCase {
    func testAddressAloneJustConnects() {
        XCTAssertEqual(ServerSetupInput.resolve(url: "  gn.local:3000 ", token: ""), .connect(URL(string: "http://gn.local:3000")!))
        XCTAssertEqual(ServerSetupInput.resolve(url: "100.64.0.9:3000", token: "   "), .connect(URL(string: "http://100.64.0.9:3000")!))
        XCTAssertEqual(ServerSetupInput.resolve(url: "https://gn.example", token: ""), .connect(URL(string: "https://gn.example")!))
        // A path is fine when no token is involved (a server behind a reverse proxy).
        XCTAssertEqual(ServerSetupInput.resolve(url: "https://gn.example/app", token: ""), .connect(URL(string: "https://gn.example/app")!))
    }

    func testBadAddressIsRejected() {
        XCTAssertEqual(ServerSetupInput.resolve(url: "", token: ""), .invalid(ServerSetupInput.invalidURLMessage))
        XCTAssertEqual(ServerSetupInput.resolve(url: "", token: "secret"), .invalid(ServerSetupInput.invalidURLMessage))
    }

    func testAddressAndTypedTokenPairWithoutAQRCode() {
        let outcome = ServerSetupInput.resolve(url: "gn.local:3000", token: "  secret\n")
        XCTAssertEqual(outcome, .pair(PairingLink(server: URL(string: "http://gn.local:3000")!, token: "secret")))
        // A trailing slash is the same origin.
        XCTAssertEqual(
            ServerSetupInput.resolve(url: "https://gn.example/", token: "t"),
            .pair(PairingLink(server: URL(string: "https://gn.example/")!, token: "t"))
        )
    }

    func testTokenNeedsAnOriginAndAValidToken() {
        XCTAssertEqual(ServerSetupInput.resolve(url: "https://gn.example/app", token: "t"), .invalid(ServerSetupInput.pathMessage))
        XCTAssertEqual(ServerSetupInput.resolve(url: "gn.local", token: "two words"), .invalid(ServerSetupInput.invalidTokenMessage))
        XCTAssertEqual(
            ServerSetupInput.resolve(url: "gn.local", token: String(repeating: "x", count: 513)),
            .invalid(ServerSetupInput.invalidTokenMessage)
        )
    }

    func testAPastedPairingLinkBringsItsOwnServer() {
        let link = "groovenet://pair?server=http%3A%2F%2Fother%3A3000&token=abc"
        XCTAssertEqual(
            ServerSetupInput.resolve(url: "", token: link),
            .pair(PairingLink(server: URL(string: "http://other:3000")!, token: "abc"))
        )
        XCTAssertEqual(ServerSetupInput.resolve(url: "gn.local", token: "groovenet://pair?server=bad"), .invalid(ServerSetupInput.invalidTokenMessage))
    }
}

final class OfflineWordingTests: XCTestCase {
    func testNothingSaysDownload() {
        for phrase in OfflineWording.all {
            XCTAssertFalse(phrase.lowercased().contains("download"), phrase)
        }
    }

    func testTrackAndPlaylistUseTheSameWords() {
        XCTAssertEqual(OfflineWording.keepOffline, "Keep Offline")
        XCTAssertEqual(OfflineWording.keptOffline, "Kept Offline")
    }
}
