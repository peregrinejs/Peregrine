// swift-tools-version:5.5

import PackageDescription

let package = Package(
    name: "Peregrine",
    platforms: [
        .iOS(.v15)
    ],
    products: [
        .library(
            name: "Peregrine",
            targets: ["Peregrine"]
        ),
    ],
    targets: [
        .target(
            name: "Peregrine",
            dependencies: [],
            path: "ios/Sources/Peregrine"
        ),
        .testTarget(
            name: "PeregrineTests",
            dependencies: ["Peregrine"],
            path: "ios/Tests/PeregrineTests"
        ),
        .testTarget(
            name: "EndToEndTests",
            dependencies: ["Peregrine"],
            path: "ios/Tests/EndToEndTests"
        ),
    ]
)
