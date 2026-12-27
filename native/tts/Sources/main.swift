import AVFoundation
import Foundation
import MLX
import MLXAudioCore
import MLXAudioTTS

// Reserve the original stdout for JSON. MLX and tokenizers can print during inference.
let output = FileHandle(fileDescriptor: dup(STDOUT_FILENO))
dup2(STDERR_FILENO, STDOUT_FILENO)

struct Command: Decodable {
    let op: String
    let id: Int
    let text: String?
    let voice: String?
    let volume: Float?
}

func generate(_ model: Qwen3TTSModel, _ text: String, _ voice: String) -> AsyncThrowingStream<AudioGeneration, Error> {
    var params = model.defaultGenerationParameters
    params.temperature = 0.65
    return model.generateStream(
        text: text,
        voice: voice + ", 用标准普通话平静、自然地讲述。保持音量和语速稳定，轻微强调重点，句尾自然收声，避免夸张的情绪和突然升调。",
        refAudio: nil, refText: nil, language: "chinese",
        generationParameters: params, streamingInterval: 0.32)
}

actor Speaker {
    let model: Qwen3TTSModel
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    let format: AVAudioFormat
    var id = 0
    var ahead = 0.0
    var first: (time: TimeInterval, seconds: Double)?
    var started = false
    var paused = false
    var finished = false
    var work: Task<Void, Never>?

    init(_ model: Qwen3TTSModel) {
        self.model = model
        let pcm = AVAudioFormat(standardFormatWithSampleRate: Double(model.sampleRate), channels: 1)!
        format = pcm
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: pcm)
    }

    func report(_ event: String) {
        let fields: [String: Any] = ["id": id, "event": event, "ahead": ahead]
        if var data = try? JSONSerialization.data(withJSONObject: fields) {
            data.append(10)
            output.write(data)
        }
    }

    func command(_ cmd: Command) {
        if cmd.op == "begin" || cmd.op == "stop" {
            work?.cancel()
            id = cmd.id
            player.stop()
            engine.stop()
            first = nil
            started = false
            paused = false
            finished = false
            ahead = 0
            player.volume = cmd.volume ?? 1
            return
        }
        guard id == cmd.id else { return }
        switch cmd.op {
        case "volume": player.volume = cmd.volume ?? 1
        case "pause":
            paused = true
            player.pause()
        case "resume":
            paused = false
            if started { player.play() } else { startIfReady() }
        case "phrase":
            guard let text = cmd.text, let voice = cmd.voice else { return }
            work = Task { await synthesize(cmd.id, text, voice) }
        case "end":
            finished = true
            startIfReady()
            if ahead == 0 { complete() }
        default: break
        }
    }

    func startIfReady() {
        guard !started, !paused, ahead > 0, let first else { return }
        let slow = ahead - first.seconds < 1.1 * (ProcessInfo.processInfo.systemUptime - first.time)
        guard finished || ahead >= (slow ? 8 : 3) else { return }
        started = true
        player.play()
        report("playing")
    }

    func complete() {
        player.stop()
        engine.stop()
        report("done")
    }

    func played(_ task: Int, _ seconds: Double) {
        guard task == id else { return }
        ahead = max(0, ahead - seconds)
        if ahead < 0.00001 { ahead = 0 }
        report("buffer")
        if finished && ahead == 0 { complete() }
    }

    func synthesize(_ task: Int, _ text: String, _ voice: String) async {
        do {
            var received = false
            for try await event in generate(model, text, voice) {
                guard task == id, !Task.isCancelled else { return }
                guard case .audio(let audio) = event else { continue }
                while paused || ahead >= 12 {
                    try await Task.sleep(nanoseconds: 40_000_000)
                }
                try Task.checkCancellation()
                let samples = audio.asArray(Float.self)
                guard !samples.isEmpty else { continue }
                if !engine.isRunning { try engine.start() }
                let count = AVAudioFrameCount(samples.count)
                guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count),
                      let channel = buffer.floatChannelData?[0] else { throw CocoaError(.coderInvalidValue) }
                buffer.frameLength = count
                samples.withUnsafeBufferPointer { channel.update(from: $0.baseAddress!, count: samples.count) }
                let seconds = Double(count) / format.sampleRate
                if first == nil { first = (ProcessInfo.processInfo.systemUptime, seconds) }
                ahead += seconds
                received = true
                player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
                    Task { await self?.played(task, seconds) }
                }
                startIfReady()
            }
            if id == task { report(received ? "next" : "error") }
        } catch {
            if id == task { report("error") }
        }
    }
}

Memory.cacheLimit = 128 * 1024 * 1024
let model = try await Qwen3TTSModel.fromModelDirectory(URL(fileURLWithPath: CommandLine.arguments[1]))
var warm = false
for try await event in generate(model, "你好，很高兴见到你。", "serena") {
    if case .audio = event { warm = true }
}
guard warm else { exit(1) }
Memory.clearCache()
let speaker = Speaker(model)
await speaker.report("ready")
for try await line in FileHandle.standardInput.bytes.lines {
    let command = try JSONDecoder().decode(Command.self, from: Data(line.utf8))
    await speaker.command(command)
}
exit(0)
