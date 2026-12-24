import Foundation

/// Which APNs host this build's push tokens belong to (#1610). An Xcode-installed build gets a
/// sandbox token and a TestFlight or App Store build a production one, and the server must
/// send each to its own host, so every token is reported with this.
///
/// It is read from the embedded provisioning profile's `aps-environment`, which is what the
/// build was actually signed with. `#if DEBUG` is not enough (a Release run from Xcode still
/// gets a sandbox token), and the entitlements file always says `development` because
/// TestFlight re-signs it. An App Store or TestFlight build has no `embedded.mobileprovision`
/// at all, so a missing file means production. A profile that is there but can't be read
/// gives nil: the server then treats the token as unknown and finds the right host itself.
nonisolated enum PushEnvironment: String, Sendable, Equatable {
    case sandbox
    case production

    static let profileName = "embedded.mobileprovision"

    /// This process's environment. Computed once; the signing can't change while running.
    static let current: PushEnvironment? = detect()

    #if targetEnvironment(simulator)
    static let runningInSimulator = true
    #else
    static let runningInSimulator = false
    #endif

    /// The environment of the app `bundle` belongs to. In an extension that is the host app,
    /// whose profile carries the push entitlement; the extension's own may not.
    static func detect(
        bundle: Bundle = .main,
        isSimulator: Bool = runningInSimulator,
        read: (URL) -> Data? = { try? Data(contentsOf: $0) }
    ) -> PushEnvironment? {
        // The simulator isn't provisioned: its pushes go through the sandbox.
        if isSimulator { return .sandbox }
        var appURL = bundle.bundleURL
        if appURL.pathExtension == "appex" {
            appURL = appURL.deletingLastPathComponent().deletingLastPathComponent()
        }
        guard let profile = read(appURL.appending(path: profileName)) else { return .production }
        return parse(profile: profile)
    }

    /// `aps-environment` from a provisioning profile: a signed CMS blob around an XML plist.
    /// `development` is sandbox, `production` is production, anything else is unknown.
    static func parse(profile: Data) -> PushEnvironment? {
        guard let start = profile.range(of: Data("<?xml".utf8)),
              let end = profile.range(of: Data("</plist>".utf8), in: start.lowerBound ..< profile.endIndex)
        else { return nil }
        let plist = profile[start.lowerBound ..< end.upperBound]
        guard let root = (try? PropertyListSerialization.propertyList(from: Data(plist), format: nil)) as? [String: Any],
              let entitlements = root["Entitlements"] as? [String: Any],
              let value = entitlements["aps-environment"] as? String
        else { return nil }
        switch value {
        case "development": return .sandbox
        case "production": return .production
        default: return nil
        }
    }
}
