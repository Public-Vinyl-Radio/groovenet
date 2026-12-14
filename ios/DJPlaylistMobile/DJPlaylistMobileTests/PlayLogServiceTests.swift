import AVFoundation
import GroovenetAPI
import XCTest
@testable import DJPlaylistMobile

@MainActor
final class PlayLogServiceTests: XCTestCase {
    private var fileURL: URL!

    override func setUp() {
        super.setUp()
        fileURL = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathComponent("pending-plays.json")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
        super.tearDown()
    }

    private final class Sent: @unchecked Sendable {
        var plays: [DigitalPlay] = []
        var online = true
    }

    private let play = ListenedPlay(
        trackID: "t1", friendID: 7, releaseID: "42", playedAt: Date(timeIntervalSince1970: 1_797_000_000)
    )

    private func service(server: URL?, sent: Sent) -> (PlayLogService, PendingPlayQueue) {
        let queue = PendingPlayQueue(fileURL: fileURL)
        let service = PlayLogService(
            queue: queue,
            serverURL: { server },
            makeSender: { _ in
                { play in
                    guard sent.online else { throw APIError.networkError("No internet connection.") }
                    sent.plays.append(play)
                    return .logged(sessionID: 1)
                }
            },
            outputName: { "AirPods" }
        )
        return (service, queue)
    }

    func testAPlayIsSentAsAnIOSSpinWithItsRouteAndStartTime() async {
        let sent = Sent()
        let (service, queue) = service(server: URL(string: "http://groovenet.test"), sent: sent)
        await service.record(play).value
        XCTAssertEqual(sent.plays, [DigitalPlay(
            trackID: "t1", friendID: 7, releaseID: "42", playedAt: play.playedAt,
            outputName: "AirPods", context: .ios
        )])
        let pending = await queue.pending()
        XCTAssertTrue(pending.isEmpty)
    }

    func testAnOfflinePlayWaitsAndIsSentWithItsOriginalTimeOnReconnect() async {
        let sent = Sent()
        sent.online = false
        let (service, queue) = service(server: URL(string: "http://groovenet.test"), sent: sent)
        await service.record(play).value
        var pending = await queue.pending()
        XCTAssertEqual(pending.count, 1)

        sent.online = true
        let result = await service.flush()
        XCTAssertEqual(result?.sent, 1)
        XCTAssertEqual(sent.plays.first?.playedAt.timeIntervalSince1970 ?? 0, 1_797_000_000, accuracy: 0.001)
        pending = await queue.pending()
        XCTAssertTrue(pending.isEmpty)
    }

    func testPlaysWaitWhileNoServerIsConfigured() async {
        let sent = Sent()
        let (service, queue) = service(server: nil, sent: sent)
        await service.record(play).value
        let result = await service.flush()
        XCTAssertNil(result)
        let pending = await queue.pending()
        XCTAssertEqual(pending.count, 1)
        service.startMonitoringConnectivity()
        service.startMonitoringConnectivity()
    }

    func testOutputNamesReadAsPlaces() {
        XCTAssertEqual(PlayLogService.outputName(portType: .builtInSpeaker, portName: "Speaker", deviceModel: "iPhone"), "iPhone speaker")
        XCTAssertEqual(PlayLogService.outputName(portType: .builtInReceiver, portName: "Receiver", deviceModel: "iPhone"), "iPhone")
        XCTAssertEqual(PlayLogService.outputName(portType: .bluetoothA2DP, portName: "AirPods Pro", deviceModel: "iPhone"), "AirPods Pro")
        XCTAssertEqual(PlayLogService.outputName(portType: .airPlay, portName: "Lounge", deviceModel: "iPhone"), "Lounge")
        XCTAssertEqual(PlayLogService.outputName(portType: .headphones, portName: " ", deviceModel: "iPhone"), "Headphones")
        XCTAssertEqual(PlayLogService.outputName(portType: .usbAudio, portName: "", deviceModel: "iPhone"), AVAudioSession.Port.usbAudio.rawValue)
        _ = PlayLogService.currentOutputName()
        XCTAssertTrue(PlayLogService.defaultFileURL.path.hasSuffix("pending-plays.json"))
    }
}

@MainActor
final class PlayLogServiceDefaultsTests: XCTestCase {
    func testTheDefaultServiceReadsTheConfiguredServer() async {
        let key = AppState.serverURLKey
        let saved = SharedSettings.defaults.string(forKey: key)
        defer { SharedSettings.defaults.set(saved, forKey: key) }
        SharedSettings.defaults.set("", forKey: key)
        // With no server configured nothing is sent, so this touches no network.
        let result = await PlayLogService().flush()
        XCTAssertNil(result)
    }
}
