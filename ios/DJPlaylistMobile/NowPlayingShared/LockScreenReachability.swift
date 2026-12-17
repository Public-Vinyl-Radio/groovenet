import Foundation

/// iOS keeps the lock-screen extension off the local network, even when the app may use it
/// (#1542). A Tailscale (`100.64.0.0/10`, `*.ts.net`) or public address works; a private,
/// link-local or `.local`/`.home.arpa` one doesn't, so the lock screen's buttons would fail.
nonisolated enum LockScreenReachability {
    static let message =
        "Lock screen controls can't reach this server: its address is on the local network. Pair with its Tailscale or public address to use them."

    /// The warning to show for `server`, or nil when the extension can reach it.
    static func problem(for server: URL) -> String? {
        isLocalNetwork(server) ? message : nil
    }

    static func isLocalNetwork(_ server: URL) -> Bool {
        guard var host = server.host?.lowercased(), !host.isEmpty else { return false }
        if host.hasSuffix(".") { host.removeLast() }
        if host == "localhost" || host.hasSuffix(".local") || host.hasSuffix(".home.arpa")
            || host.hasSuffix(".lan") || host.hasSuffix(".internal") || !host.contains(".") && !host.contains(":") {
            return true
        }
        if let octets = ipv4(host) {
            switch (octets[0], octets[1]) {
            case (10, _), (127, _), (169, 254), (192, 168): return true
            case (172, 16 ... 31): return true
            default: return false
            }
        }
        if host.contains(":") {
            let address = host.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
            return address == "::1" || address.hasPrefix("fc") || address.hasPrefix("fd") || address.hasPrefix("fe80")
        }
        return false
    }

    private static func ipv4(_ host: String) -> [Int]? {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return nil }
        let octets = parts.compactMap { Int($0) }
        guard octets.count == 4, octets.allSatisfy({ (0 ... 255).contains($0) }) else { return nil }
        return octets
    }
}
