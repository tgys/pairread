import AVFoundation
import Foundation
import SherpaOnnx
import piper_phonemize

struct SynthClip {
    var samples: [Float]
    var sampleRate: Int
}

@MainActor
final class TTSEngine: NSObject, ObservableObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    static let shared = TTSEngine()

    @Published var status: String?
    @Published var speakingWord: Int?

    private var player: AVAudioPlayer?
    private var speech = AVSpeechSynthesizer()
    private var piperTts: SherpaOnnxOfflineTtsWrapper?
    private var koreanTts: SherpaOnnxOfflineTtsWrapper?
    private var loadedVoice: String?
    private var phonemizeReady = false
    private var playContinuation: CheckedContinuation<Void, Never>?
    private var wordTimer: Timer?
    private var currentText = ""
    private var currentOnWord: ((Int) -> Void)?
    private var generation = 0
    private var paused = false
    private var systemWordHandler: ((Int) -> Void)?
    private let cacheDir: URL
    private var synthCache: [String: SynthClip] = [:]

    override init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        cacheDir = support.appendingPathComponent("pairread/voices", isDirectory: true)
        try? FileManager.default.createDirectory(at: cacheDir, withIntermediateDirectories: true)
        super.init()
        speech.delegate = self
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
    }

    func stop() {
        generation += 1
        paused = false
        wordTimer?.invalidate()
        wordTimer = nil
        speakingWord = nil
        currentOnWord = nil
        systemWordHandler = nil
        player?.stop()
        player = nil
        speech.stopSpeaking(at: .immediate)
        playContinuation?.resume()
        playContinuation = nil
        currentText = ""
    }

    func pause() -> Bool {
        if let player, player.isPlaying {
            player.pause()
            paused = true
            wordTimer?.invalidate()
            return true
        }
        if speech.isSpeaking {
            speech.pauseSpeaking(at: .word)
            paused = true
            return true
        }
        return false
    }

    func resume() -> Bool {
        if paused, let player {
            paused = false
            player.play()
            startWordTimer()
            return true
        }
        if paused, speech.isPaused {
            paused = false
            speech.continueSpeaking()
            return true
        }
        return false
    }

    var isSoftPaused: Bool { paused }

    func seek(wordIndex: Int) -> Bool {
        guard let player, !currentText.isEmpty else { return false }
        let words = WordTiming.tokens(currentText)
        guard !words.isEmpty else { return false }
        let i = min(max(0, wordIndex), words.count - 1)
        player.currentTime = WordTiming.startFraction(words: words, wordIndex: i) * player.duration
        speakingWord = i
        currentOnWord?(i)
        if paused {
            return true
        }
        if !player.isPlaying { player.play() }
        startWordTimer()
        return true
    }

    var playbackText: String? { (player != nil || speech.isSpeaking || speech.isPaused) ? currentText : nil }

    func preload(lang: LangCode, voiceId: String?, progress: @escaping (String) -> Void) async {
        do {
            if VoiceCatalog.hasPiper(lang), let id = VoiceCatalog.resolve(lang, preferred: voiceId) {
                try await ensurePiper(voiceId: id, progress: progress)
            } else if VoiceCatalog.hasMms(lang) {
                try await ensureKorean(progress: progress)
            }
        } catch {
            progress("Voice failed: \(error.localizedDescription)")
        }
    }

    func speakSystem(_ text: String, lang: LangCode, rate: Double, onWord: ((Int) -> Void)? = nil) async {
        let gen = generation
        currentText = text
        systemWordHandler = onWord
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            playContinuation = cont
            let utter = AVSpeechUtterance(string: text)
            utter.voice = AVSpeechSynthesisVoice(language: Languages.bcp47(lang))
            utter.rate = Float(min(0.62, max(0.32, AVSpeechUtteranceDefaultSpeechRate * Float(rate))))
            speech.speak(utter)
            if gen != generation {
                cont.resume()
                playContinuation = nil
            }
        }
        systemWordHandler = nil
    }

    func speakQueue(
        items: [(key: String, text: String, startWord: Int)],
        lang: LangCode,
        voiceId: String?,
        rate: Double,
        onItem: @escaping (String?) -> Void,
        onWord: @escaping (String, Int) -> Void,
        onStatus: @escaping (String?) -> Void
    ) async {
        let gen = generation
        for item in items {
            if gen != generation { return }
            onItem(item.key)
            onStatus(nil)
            do {
                if VoiceCatalog.hasPiper(lang) || VoiceCatalog.hasMms(lang) {
                    try await speakNeural(
                        text: item.text,
                        lang: lang,
                        voiceId: voiceId,
                        rate: rate,
                        startWord: item.startWord,
                        generation: gen
                    ) { idx in
                        onWord(item.key, idx)
                    }
                } else {
                    currentText = item.text
                    speakingWord = item.startWord
                    onWord(item.key, item.startWord)
                    await speakSystem(item.text, lang: lang, rate: rate) { idx in
                        onWord(item.key, idx)
                    }
                }
            } catch {
                if gen != generation { return }
                onStatus(error.localizedDescription)
                await speakSystem(item.text, lang: lang, rate: rate) { idx in
                    onWord(item.key, idx)
                }
            }
        }
        if gen == generation {
            onItem(nil)
            speakingWord = nil
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            self.wordTimer?.invalidate()
            self.speakingWord = nil
            self.playContinuation?.resume()
            self.playContinuation = nil
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            self.playContinuation?.resume()
            self.playContinuation = nil
        }
    }

    nonisolated func speechSynthesizer(
        _ synthesizer: AVSpeechSynthesizer,
        willSpeakRangeOfSpeechString characterRange: NSRange,
        utterance: AVSpeechUtterance
    ) {
        Task { @MainActor in
            let text = utterance.speechString
            let ns = text as NSString
            let prefix = ns.substring(to: min(characterRange.location, ns.length))
            let idx = max(0, WordTiming.tokens(prefix).count)
            self.speakingWord = idx
            self.systemWordHandler?(idx)
        }
    }

    private func speakNeural(
        text: String,
        lang: LangCode,
        voiceId: String?,
        rate: Double,
        startWord: Int,
        generation gen: Int,
        onWord: @escaping (Int) -> Void
    ) async throws {
        let clip: SynthClip
        if VoiceCatalog.hasPiper(lang), let id = VoiceCatalog.resolve(lang, preferred: voiceId) {
            clip = try await synthesizePiper(text: text, voiceId: id, lang: lang)
        } else if VoiceCatalog.hasMms(lang) {
            clip = try await synthesizeKorean(text: text)
        } else {
            throw NSError(domain: "Pairread", code: 33, userInfo: [NSLocalizedDescriptionKey: "No neural voice"])
        }
        if gen != generation { return }
        try await play(clip: clip, text: text, rate: rate, startWord: startWord, generation: gen, onWord: onWord)
    }

    private func ensurePhonemize() {
        if phonemizeReady { return }
        if let dir = piperPhonemizeBundledDataDir() {
            _ = piperPhonemizeInitialize(dataDir: dir)
            phonemizeReady = true
        }
    }

    private func ensurePiper(voiceId: String, progress: @escaping (String) -> Void) async throws {
        if loadedVoice == voiceId, piperTts != nil { return }
        ensurePhonemize()
        guard let rel = PiperCatalog.pathMap[voiceId] else {
            throw NSError(domain: "Pairread", code: 30, userInfo: [NSLocalizedDescriptionKey: "Unknown Piper voice"])
        }
        let dir = cacheDir.appendingPathComponent(voiceId, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let onnx = dir.appendingPathComponent("\(voiceId).onnx")
        let json = dir.appendingPathComponent("\(voiceId).onnx.json")
        let tokens = dir.appendingPathComponent("tokens.txt")
        let base = "https://huggingface.co/diffusionstudio/piper-voices/resolve/main/\(rel)"
        if !FileManager.default.fileExists(atPath: onnx.path) {
            progress("Downloading voice…")
            try await download(from: base, to: onnx) { pct in progress("Downloading voice \(pct)%") }
        }
        if !FileManager.default.fileExists(atPath: json.path) {
            try await download(from: base + ".json", to: json) { _ in }
        }
        if !FileManager.default.fileExists(atPath: tokens.path) {
            try writeTokens(from: json, to: tokens)
        }
        progress("Preparing voice…")
        piperTts = makeTts(model: onnx.path, tokens: tokens.path)
        loadedVoice = voiceId
        koreanTts = nil
    }

    private func ensureKorean(progress: @escaping (String) -> Void) async throws {
        if koreanTts != nil { return }
        ensurePhonemize()
        let dir = cacheDir.appendingPathComponent("ko-kss", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let onnx = dir.appendingPathComponent("ko_KO-kss_low.onnx")
        let tokens = dir.appendingPathComponent("tokens.txt")
        let base = "https://huggingface.co/csukuangfj/vits-mimic3-ko_KO-kss_low/resolve/main/"
        if !FileManager.default.fileExists(atPath: onnx.path) {
            progress("Downloading MMS-TTS…")
            try await download(from: base + "ko_KO-kss_low.onnx", to: onnx) { pct in
                progress("Downloading MMS-TTS \(pct)%")
            }
        }
        if !FileManager.default.fileExists(atPath: tokens.path) {
            try await download(from: base + "tokens.txt", to: tokens) { _ in }
        }
        progress("Preparing voice…")
        koreanTts = makeTts(model: onnx.path, tokens: tokens.path)
        piperTts = nil
        loadedVoice = nil
    }

    private func makeTts(model: String, tokens: String) -> SherpaOnnxOfflineTtsWrapper {
        let vits = sherpaOnnxOfflineTtsVitsModelConfig(model: model, lexicon: "", tokens: tokens)
        let modelConfig = sherpaOnnxOfflineTtsModelConfig(vits: vits, numThreads: 2)
        var config = sherpaOnnxOfflineTtsConfig(model: modelConfig)
        return SherpaOnnxOfflineTtsWrapper(config: &config)
    }

    private func synthesizePiper(text: String, voiceId: String, lang: LangCode) async throws -> SynthClip {
        let key = "\(voiceId)\u{0}\(text)"
        if let hit = synthCache[key] { return hit }
        try await ensurePiper(voiceId: voiceId) { [weak self] msg in
            Task { @MainActor in self?.status = msg }
        }
        status = "Synthesizing…"
        guard let tts = piperTts else {
            throw NSError(domain: "Pairread", code: 31, userInfo: [NSLocalizedDescriptionKey: "Piper failed to load"])
        }
        let clip = try synthesize(tts: tts, text: text, voice: tts.lang.isEmpty ? Languages.espeakVoice(lang) : tts.lang)
        remember(key, clip)
        return clip
    }

    private func synthesizeKorean(text: String) async throws -> SynthClip {
        let key = "ko\u{0}\(text)"
        if let hit = synthCache[key] { return hit }
        try await ensureKorean { [weak self] msg in
            Task { @MainActor in self?.status = msg }
        }
        status = "Synthesizing…"
        guard let tts = koreanTts else {
            throw NSError(domain: "Pairread", code: 35, userInfo: [NSLocalizedDescriptionKey: "Korean voice failed to load"])
        }
        let clip = try synthesize(tts: tts, text: text, voice: tts.lang.isEmpty ? "ko" : tts.lang)
        remember(key, clip)
        return clip
    }

    private func synthesize(tts: SherpaOnnxOfflineTtsWrapper, text: String, voice: String) throws -> SynthClip {
        ensurePhonemize()
        guard let result = piperPhonemizeText(text: text, voice: voice) else {
            throw NSError(domain: "Pairread", code: 32, userInfo: [NSLocalizedDescriptionKey: "Could not phonemize text"])
        }
        var codepoints: [[Int32]] = []
        for i in 0..<result.numSentences {
            let phones = result.getPhonemes(sentenceId: i)
            if !phones.isEmpty { codepoints.append(phones) }
        }
        if codepoints.isEmpty {
            throw NSError(domain: "Pairread", code: 36, userInfo: [NSLocalizedDescriptionKey: "Empty phoneme sequence"])
        }
        let genConfig = SherpaOnnxGenerationConfigSwift(speed: 1.0, sid: 0, phonemeCodepoints: codepoints)
        let audio = tts.generateWithConfig(text: "", config: genConfig, callback: nil, arg: nil)
        if audio.samples.isEmpty {
            throw NSError(domain: "Pairread", code: 37, userInfo: [NSLocalizedDescriptionKey: "Voice synthesis returned no audio"])
        }
        return SynthClip(samples: audio.samples, sampleRate: Int(audio.sampleRate))
    }

    private func remember(_ key: String, _ clip: SynthClip) {
        if synthCache.count > 48 { synthCache.removeAll() }
        synthCache[key] = clip
        status = nil
    }

    private func play(
        clip: SynthClip,
        text: String,
        rate: Double,
        startWord: Int,
        generation gen: Int,
        onWord: @escaping (Int) -> Void
    ) async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("pairread-\(UUID().uuidString).wav")
        try writeWav(clip, to: url)
        player = try AVAudioPlayer(contentsOf: url)
        player?.delegate = self
        player?.enableRate = true
        player?.rate = Float(min(1.6, max(0.6, rate)))
        player?.prepareToPlay()
        currentText = text
        currentOnWord = onWord
        let words = WordTiming.tokens(text)
        if startWord > 0, !words.isEmpty, let player {
            player.currentTime = WordTiming.startFraction(words: words, wordIndex: startWord) * player.duration
        }
        speakingWord = startWord
        onWord(startWord)
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            playContinuation = cont
            player?.play()
            startWordTimer()
            if gen != generation {
                player?.stop()
                cont.resume()
                playContinuation = nil
            }
        }
        try? FileManager.default.removeItem(at: url)
    }

    private func startWordTimer() {
        wordTimer?.invalidate()
        wordTimer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
            guard let self, let player = self.player, player.duration > 0 else { return }
            let words = WordTiming.tokens(self.currentText)
            let idx = WordTiming.index(at: player.currentTime / player.duration, ends: WordTiming.endFractions(words))
            Task { @MainActor in
                self.speakingWord = idx
                self.currentOnWord?(idx)
            }
        }
    }

    private func download(from urlString: String, to dest: URL, progress: @escaping (Int) -> Void) async throws {
        guard let url = URL(string: urlString) else { throw URLError(.badURL) }
        progress(1)
        let (temp, response) = try await URLSession.shared.download(from: url)
        if let http = response as? HTTPURLResponse, http.statusCode >= 400 {
            throw NSError(domain: "Pairread", code: 34, userInfo: [NSLocalizedDescriptionKey: "Download failed (\(http.statusCode))"])
        }
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.moveItem(at: temp, to: dest)
        progress(100)
    }

    private func writeTokens(from jsonURL: URL, to dest: URL) throws {
        let data = try Data(contentsOf: jsonURL)
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
        let map = json["phoneme_id_map"] as? [String: Any] ?? [:]
        var pairs: [(Int, String)] = []
        for (token, value) in map {
            let id: Int
            if let arr = value as? [Int], let first = arr.first { id = first }
            else if let n = value as? Int { id = n }
            else { continue }
            pairs.append((id, token))
        }
        pairs.sort { $0.0 < $1.0 }
        let body = pairs.map { "\($0.1) \($0.0)" }.joined(separator: "\n") + "\n"
        try body.write(to: dest, atomically: true, encoding: .utf8)
    }

    private func writeWav(_ clip: SynthClip, to url: URL) throws {
        let samples = clip.samples
        var data = Data()
        func append(_ s: String) { data.append(contentsOf: s.utf8) }
        func append32(_ v: UInt32) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 4)) }
        func append16(_ v: UInt16) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 2)) }
        let dataSize = UInt32(samples.count * 2)
        append("RIFF"); append32(36 + dataSize); append("WAVE")
        append("fmt "); append32(16); append16(1); append16(1)
        append32(UInt32(clip.sampleRate)); append32(UInt32(clip.sampleRate * 2)); append16(2); append16(16)
        append("data"); append32(dataSize)
        for sample in samples {
            let clipped = max(-1, min(1, sample))
            var s = Int16(clipped * 32767).littleEndian
            data.append(Data(bytes: &s, count: 2))
        }
        try data.write(to: url)
    }
}

enum IpaEngine {
    static func supports(_ lang: LangCode) -> Bool { true }

    static func usesEspeakFallback(_ lang: LangCode) -> Bool {
        ![LangCode.en, .es, .fr, .pt, .sv, .ko, .zh, .ja].contains(lang)
    }

    static func phonemizeWords(_ text: String, lang: LangCode) -> [IpaWord] {
        if let dir = piperPhonemizeBundledDataDir() {
            _ = piperPhonemizeInitialize(dataDir: dir)
        }
        return WordTiming.tokens(text).map { token in
            let core = token.replacingOccurrences(of: #"^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$"#, with: "", options: .regularExpression)
            if core.isEmpty { return IpaWord(word: token, ipa: "", tokens: []) }
            guard let result = piperPhonemizeText(text: core, voice: Languages.espeakVoice(lang)),
                  result.numSentences > 0 else {
                return IpaWord(word: token, ipa: "", tokens: [])
            }
            let ipa = result.getPhonemesAsString(sentenceId: 0)
            let cleaned = ipa.unicodeScalars.compactMap { scalar -> String? in
                if CharacterSet.whitespacesAndNewlines.contains(scalar) { return nil }
                if ".,!?;:'\"«»¿¡…—–-".unicodeScalars.contains(scalar) { return nil }
                return String(scalar)
            }
            let merged = mergeDigraphs(cleaned)
            return IpaWord(word: token, ipa: merged.joined(), tokens: merged)
        }
    }

    static func collectSymbols(_ words: [IpaWord]) -> [String] {
        Array(Set(words.flatMap(\.tokens).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty })).sorted()
    }

    private static func mergeDigraphs(_ tokens: [String]) -> [String] {
        let digraphs = ["tʃ", "dʒ", "ts", "dz", "aɪ", "eɪ", "ɔɪ", "aʊ", "oʊ", "əʊ", "ɪə", "eə", "ʊə", "ɑɪ", "rr"]
        var out: [String] = []
        var i = 0
        while i < tokens.count {
            if i + 1 < tokens.count {
                let pair = tokens[i] + tokens[i + 1]
                if digraphs.contains(pair) {
                    out.append(pair)
                    i += 2
                    continue
                }
            }
            out.append(tokens[i])
            i += 1
        }
        return out
    }
}

@MainActor
enum IpaPhonemePlayer {
    private static var player: AVAudioPlayer?

    static func play(symbol: String, lang: LangCode) async {
        TTSEngine.shared.stop()
        let info = IpaCatalog.describe(symbol)
        await TTSEngine.shared.speakSystem(info.example, lang: info.exampleLang == .en ? lang : info.exampleLang, rate: 1)
    }

    static func stop() {
        player?.stop()
        player = nil
        TTSEngine.shared.stop()
    }
}

enum WordAligner {
    static func align(source: String, translation: String, sourceLang: LangCode, targetLang: LangCode, store: LibraryStore) async -> [(source: String, target: String)] {
        let srcTokens = WordTiming.tokens(source)
        let tgtTokens = WordTiming.tokens(translation)
        if srcTokens.isEmpty || tgtTokens.isEmpty { return [] }
        if srcTokens.count <= 12 {
            var pairs: [(String, String)] = []
            for token in srcTokens {
                let clean = token.replacingOccurrences(of: #"^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$"#, with: "", options: .regularExpression)
                if clean.isEmpty {
                    pairs.append((token, ""))
                    continue
                }
                if let t = try? await TranslationService.shared.translate(clean, from: sourceLang, to: targetLang, store: store) {
                    pairs.append((token, t))
                } else {
                    pairs.append((token, "—"))
                }
            }
            return pairs
        }
        var pairs: [(String, String)] = []
        for i in srcTokens.indices {
            let start = Int(floor(Double(i) / Double(srcTokens.count) * Double(tgtTokens.count)))
            let end = Int(floor(Double(i + 1) / Double(srcTokens.count) * Double(tgtTokens.count)))
            let slice = tgtTokens[start..<max(end, start + 1)]
            pairs.append((srcTokens[i], slice.joined(separator: " ")))
        }
        return pairs
    }
}
