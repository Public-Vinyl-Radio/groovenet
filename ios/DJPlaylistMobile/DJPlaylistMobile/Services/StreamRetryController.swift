import Foundation

/// Retry bookkeeping for a dropped stream (#1478): the attempt count and the
/// pending delayed resume. `StreamRetryPolicy` decides what is retryable; the
/// service supplies the pause and the rebuild-and-seek as closures (#1485).
@MainActor
final class StreamRetryController {
    private let sleep: (TimeInterval) async -> Void
    private(set) var attempts = 0
    private var task: Task<Void, Never>?

    var isRetrying: Bool { task != nil }

    init(sleep: @escaping (TimeInterval) async -> Void = { seconds in
        try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
    }) {
        self.sleep = sleep
    }

    /// Starts a delayed resume when `error` on `url` is a retryable network
    /// failure and attempts remain. Returns false when the failure should be
    /// surfaced. A retry already waiting counts as handled, since the status
    /// observer and the failed-to-end notification both fire for one drop.
    func retry(
        after error: Error?,
        url: URL,
        pause: () -> Void,
        resume: @escaping @MainActor () async -> Void
    ) -> Bool {
        guard StreamRetryPolicy.isRetryable(error, url: url),
              attempts < StreamRetryPolicy.maxAttempts else { return false }
        if task != nil { return true }

        let delay = StreamRetryPolicy.delay(forAttempt: attempts)
        attempts += 1
        pause()
        task = Task { [weak self] in
            guard let self else { return }
            await self.sleep(delay)
            guard !Task.isCancelled else { return }
            self.task = nil
            await resume()
        }
        return true
    }

    /// Playback is healthy again: the next drop starts from a fresh budget.
    func resetAttempts() {
        attempts = 0
    }

    /// Drops any pending resume and the attempt count.
    func cancel() {
        task?.cancel()
        task = nil
        attempts = 0
    }
}
