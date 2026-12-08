// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GroovenetAPI",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "GroovenetAPI", targets: ["GroovenetAPI"])],
    targets: [
        .target(name: "GroovenetAPI"),
        .testTarget(name: "GroovenetAPITests", dependencies: ["GroovenetAPI"]),
    ]
)
