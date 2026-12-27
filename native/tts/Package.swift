// swift-tools-version: 6.3
import PackageDescription

let package = Package(
    name: "KettuTTS",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/ml-explore/mlx-swift.git", exact: "0.33.1"),
        .package(url: "https://github.com/Neywa-Labs/mlx-audio-swift.git",
                 revision: "ea001a1087a813abd1d73d7267fb9f807bddb319")
    ],
    targets: [
        .executableTarget(name: "kettu-tts", dependencies: [
            .product(name: "MLX", package: "mlx-swift"),
            .product(name: "MLXAudioTTS", package: "mlx-audio-swift"),
            .product(name: "MLXAudioCore", package: "mlx-audio-swift")
        ], path: "Sources", swiftSettings: [.swiftLanguageMode(.v5)])
    ]
)
