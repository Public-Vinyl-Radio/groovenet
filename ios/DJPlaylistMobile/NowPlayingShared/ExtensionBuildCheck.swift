import Foundation

/// The system keeps the lock-screen extension's process alive across reinstalls, so after an
/// Xcode install the old code would keep answering (#1542). The extension notes its
/// executable's modification date at launch and quits when the file changed or is gone; the
/// system launches the new build on its next call.
nonisolated struct ExtensionBuildCheck: Sendable {
    let launchedBuild: Date?
    let currentBuild: @Sendable () -> Date?

    init(executable: URL? = Bundle.main.executableURL) {
        let read: @Sendable () -> Date? = {
            guard let path = executable?.path else { return nil }
            return (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date
        }
        self.init(launchedBuild: read(), currentBuild: read)
    }

    init(launchedBuild: Date?, currentBuild: @escaping @Sendable () -> Date?) {
        self.launchedBuild = launchedBuild
        self.currentBuild = currentBuild
    }

    /// True when a newer build replaced the one this process runs.
    var isReplaced: Bool {
        guard let launchedBuild else { return false }
        guard let current = currentBuild() else { return true }
        return current != launchedBuild
    }
}
