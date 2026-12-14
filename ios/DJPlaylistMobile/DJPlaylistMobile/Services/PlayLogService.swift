import AVFoundation
import Foundation
import GroovenetAPI
import Network
import UIKit

/// Logs plays heard on the phone as digital spins (#1434). Plays wait in a
/// JSON file (`PendingPlayQueue`) until the server has them, so a play made
/// offline (#1429) is sent later with its real `played_at`: right away when
/// possible, then when the app comes to the foreground and when the network
/// comes back.
@MainActor
final class PlayLogService {
    typealias Sender = @Sendable (DigitalPlay) async throws -> DigitalPlayResult

    static let shared = PlayLogService()

    private let queue: PendingPlayQueue
    private let serverURL: () -> URL?
    private let makeSender: (URL) -> Sender
    private let outputName: () -> String?
    private var monitor: NWPathMonitor?

    /// Defaults are filled in here rather than as default arguments, which
    /// Swift evaluates outside the main actor.
    init(
        queue: PendingPlayQueue? = nil,
        serverURL: (() -> URL?)? = nil,
        makeSender: ((URL) -> Sender)? = nil,
        outputName: (() -> String?)? = nil
    ) {
        self.queue = queue ?? PendingPlayQueue(fileURL: Self.defaultFileURL)
        self.serverURL = serverURL ?? {
            SharedSettings.serverURL()
        }
        self.makeSender = makeSender ?? { url in
            let client = APIClient(serverURL: url)
            return { try await client.logDigitalPlay($0) }
        }
        self.outputName = outputName ?? { PlayLogService.currentOutputName() }
    }

    static var defaultFileURL: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("pending-plays.json")
    }

    /// Queues a play that passed the shared rule, naming where it was heard, then tries to send it.
    @discardableResult
    func record(_ play: ListenedPlay) -> Task<Void, Never> {
        let digital = DigitalPlay(
            trackID: play.trackID,
            friendID: play.friendID,
            releaseID: play.releaseID,
            playedAt: play.playedAt,
            outputName: outputName(),
            context: .ios
        )
        return Task {
            await queue.enqueue(digital)
            await flush()
        }
    }

    /// Sends whatever is pending; with no server configured, plays wait.
    @discardableResult
    func flush() async -> PendingPlayQueue.FlushResult? {
        guard let url = serverURL() else { return nil }
        let result = await queue.flush(using: makeSender(url))
        // A newly logged digital spin changes the Spins widget.
        if result.sent > 0 { WidgetReload.spins() }
        return result
    }

    /// Flushes whenever the network becomes available again.
    func startMonitoringConnectivity() {
        guard monitor == nil else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in await self?.flush() }
        }
        monitor.start(queue: DispatchQueue(label: "PlayLogService.connectivity"))
        self.monitor = monitor
    }

    /// The current audio route, e.g. "iPhone speaker", "AirPods" or an AirPlay name.
    static func currentOutputName() -> String? {
        guard let port = AVAudioSession.sharedInstance().currentRoute.outputs.first else { return nil }
        return outputName(portType: port.portType, portName: port.portName, deviceModel: UIDevice.current.model)
    }

    static func outputName(portType: AVAudioSession.Port, portName: String, deviceModel: String) -> String {
        switch portType {
        case .builtInSpeaker:
            return "\(deviceModel) speaker"
        case .builtInReceiver:
            return deviceModel
        default:
            // AirPlay, Bluetooth, CarPlay, USB and wired devices name themselves.
            let name = portName.trimmingCharacters(in: .whitespacesAndNewlines)
            return name.isEmpty ? (portType == .headphones ? "Headphones" : portType.rawValue) : name
        }
    }
}
