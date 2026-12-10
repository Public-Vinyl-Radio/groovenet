import Foundation

struct OfflineAudioTask: Sendable {
    let id: Int
    let key: String?
    let source: URL?
    let fraction: Double
}

@MainActor
final class OfflineAudioSession: NSObject, URLSessionDownloadDelegate {
    static let shared = OfflineAudioSession()
    static let identifier = (Bundle.main.bundleIdentifier ?? "groovenet.DJPlaylist-Mobile") + ".offline-playlist-audio"

    private var started = false
    private var enumeratedTasks: [URLSessionTask]?
    private var reconciled = false
    private var deliveredEvents = false
    private var backgroundCompletion: (() -> Void)?

    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        configuration.sessionSendsLaunchEvents = true
        configuration.isDiscretionary = false
        // File placement and playlist state updates must finish before each callback returns.
        return URLSession(configuration: configuration, delegate: self, delegateQueue: .main)
    }()

    func reconnect() {
        guard !started else { return }
        started = true
        // Load the journal before the session can deliver a completion.
        _ = OfflinePlaylistStore.shared
        session.getAllTasks { tasks in
            DispatchQueue.main.async {
                self.enumeratedTasks = tasks
                self.finishBackgroundEvents()
            }
        }
    }

    func handleBackgroundEvents(completion: @escaping () -> Void) {
        backgroundCompletion = completion
        reconnect()
        finishBackgroundEvents()
    }

    func download(from source: URL, key: String) -> Int {
        let task = session.downloadTask(with: source)
        task.taskDescription = key
        task.resume()
        return task.taskIdentifier
    }

    func cancel(transferID: UUID) {
        let prefix = "\(transferID.uuidString)/"
        session.getAllTasks { tasks in
            for task in tasks where task.taskDescription?.hasPrefix(prefix) == true {
                task.cancel()
            }
        }
    }

    private func describe(_ task: URLSessionTask) -> OfflineAudioTask {
        let expected = task.countOfBytesExpectedToReceive
        let fraction = expected > 0 ? min(1, Double(max(0, task.countOfBytesReceived)) / Double(expected)) : 0
        return OfflineAudioTask(id: task.taskIdentifier, key: task.taskDescription,
                                source: task.originalRequest?.url, fraction: fraction)
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                                 didWriteData bytesWritten: Int64, totalBytesWritten: Int64,
                                 totalBytesExpectedToWrite: Int64) {
        MainActor.assumeIsolated {
            OfflinePlaylistStore.shared.didWrite(describe(downloadTask))
        }
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                                 didFinishDownloadingTo location: URL) {
        MainActor.assumeIsolated {
            let status = (downloadTask.response as? HTTPURLResponse)?.statusCode
            OfflinePlaylistStore.shared.didDownload(describe(downloadTask), location: location, status: status)
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        MainActor.assumeIsolated {
            OfflinePlaylistStore.shared.didComplete(describe(task), error: error)
        }
    }

    nonisolated func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        MainActor.assumeIsolated {
            guard backgroundCompletion != nil else { return }
            deliveredEvents = true
            finishBackgroundEvents()
        }
    }

    private func finishBackgroundEvents() {
        // On a background launch, drain queued completions before declaring any missing task interrupted.
        if let tasks = enumeratedTasks, backgroundCompletion == nil || deliveredEvents {
            enumeratedTasks = nil
            let live = tasks.filter { $0.state == .running || $0.state == .suspended }
            let retained = OfflinePlaylistStore.shared.reconcile(live.compactMap {
                ($0 as? URLSessionDownloadTask).map(describe)
            })
            for task in live {
                if !retained.contains(task.taskIdentifier) {
                    task.cancel()
                } else if task.state == .suspended {
                    task.resume()
                }
            }
            reconciled = true
        }
        guard reconciled, deliveredEvents, let completion = backgroundCompletion else { return }
        backgroundCompletion = nil
        deliveredEvents = false
        completion()
    }
}
