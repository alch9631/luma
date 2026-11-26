// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "LumaWidgetSupport",
    platforms: [.iOS(.v15), .macOS(.v13)],
    products: [.library(name: "LumaWidgetSupport", targets: ["LumaWidgetSupport"])],
    targets: [
        .target(name: "LumaWidgetSupport"),
        .testTarget(name: "LumaWidgetSupportTests", dependencies: ["LumaWidgetSupport"], resources: [.copy("Fixtures")])
    ]
)
