import Foundation

actor TranslationService {
    static let shared = TranslationService()
    private var active = 0
    private let maxConcurrent = 6
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func translate(_ text: String, from source: LangCode, to target: LangCode, store: LibraryStore) async throws -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "" }
        if source == target { return trimmed }
        if let cached = await MainActor.run(body: { store.cachedTranslation(source: source, target: target, text: trimmed) }),
           !Self.isBad(cached) {
            return cached
        }
        await acquire()
        defer { release() }
        if let cached = await MainActor.run(body: { store.cachedTranslation(source: source, target: target, text: trimmed) }),
           !Self.isBad(cached) {
            return cached
        }
        var errors: [String] = []
        for attempt in [fetchGoogle, fetchMyMemory, fetchLibre] {
            do {
                let translation = try await attempt(trimmed, source, target)
                if Self.isBad(translation) {
                    errors.append("rejected bad payload")
                    continue
                }
                await MainActor.run {
                    store.cacheTranslation(sourceLang: source, targetLang: target, source: trimmed, translation: translation)
                }
                return translation
            } catch {
                errors.append(error.localizedDescription)
            }
        }
        throw NSError(domain: "Pairread", code: 10, userInfo: [NSLocalizedDescriptionKey: errors.joined(separator: " · ")])
    }

    static func isBad(_ text: String?) -> Bool {
        guard let text else { return true }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return true }
        if t.hasPrefix("⚠") { return true }
        if t.uppercased().hasPrefix("MYMEMORY WARNING") { return true }
        if t.uppercased().contains("NEXT AVAILABLE IN") && t.uppercased().contains("TRANSLAT") { return true }
        if t.lowercased().hasPrefix("<!doctype html") || t.lowercased().contains("<html") { return true }
        if t.contains("Visit https://portal.libretranslate") { return true }
        return false
    }

    private func acquire() async {
        if active < maxConcurrent {
            active += 1
            return
        }
        await withCheckedContinuation { waiters.append($0) }
        active += 1
    }

    private func release() {
        active -= 1
        if !waiters.isEmpty {
            let next = waiters.removeFirst()
            next.resume()
        }
    }

    private func fetchGoogle(_ text: String, _ source: LangCode, _ target: LangCode) async throws -> String {
        var comps = URLComponents(string: "https://translate.googleapis.com/translate_a/single")!
        comps.queryItems = [
            .init(name: "client", value: "gtx"),
            .init(name: "sl", value: source.rawValue),
            .init(name: "tl", value: target.rawValue),
            .init(name: "dt", value: "t"),
            .init(name: "q", value: String(text.prefix(4500))),
        ]
        let (data, response) = try await URLSession.shared.data(from: comps.url!)
        guard let http = response as? HTTPURLResponse, http.statusCode < 400 else {
            throw NSError(domain: "Pairread", code: 11, userInfo: [NSLocalizedDescriptionKey: "Google Translate failed"])
        }
        guard let json = try JSONSerialization.jsonObject(with: data) as? [Any],
              let rows = json.first as? [Any] else {
            throw NSError(domain: "Pairread", code: 12, userInfo: [NSLocalizedDescriptionKey: "Bad Google Translate response"])
        }
        let joined = rows.compactMap { row -> String? in
            (row as? [Any])?.first as? String
        }.joined()
        if joined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw NSError(domain: "Pairread", code: 13, userInfo: [NSLocalizedDescriptionKey: "Empty Google Translate response"])
        }
        return joined.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func fetchMyMemory(_ text: String, _ source: LangCode, _ target: LangCode) async throws -> String {
        var comps = URLComponents(string: "https://api.mymemory.translated.net/get")!
        comps.queryItems = [
            .init(name: "q", value: String(text.prefix(450))),
            .init(name: "langpair", value: "\(source.rawValue)|\(target.rawValue)"),
        ]
        let (data, response) = try await URLSession.shared.data(from: comps.url!)
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
        if (response as? HTTPURLResponse)?.statusCode == 429 || (json["responseStatus"] as? Int) == 429 {
            throw NSError(domain: "Pairread", code: 14, userInfo: [NSLocalizedDescriptionKey: "MyMemory quota exceeded"])
        }
        if let primary = ((json["responseData"] as? [String: Any])?["translatedText"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !Self.isBad(primary) {
            return primary
        }
        throw NSError(domain: "Pairread", code: 15, userInfo: [NSLocalizedDescriptionKey: "No translation returned"])
    }

    private func fetchLibre(_ text: String, _ source: LangCode, _ target: LangCode) async throws -> String {
        var req = URLRequest(url: URL(string: "https://libretranslate.com/translate")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: [
            "q": String(text.prefix(2000)),
            "source": source.rawValue,
            "target": target.rawValue,
            "format": "text",
        ])
        let (data, response) = try await URLSession.shared.data(for: req)
        guard let http = response as? HTTPURLResponse, http.statusCode < 400 else {
            throw NSError(domain: "Pairread", code: 16, userInfo: [NSLocalizedDescriptionKey: "LibreTranslate failed"])
        }
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
        if let err = json["error"] as? String { throw NSError(domain: "Pairread", code: 17, userInfo: [NSLocalizedDescriptionKey: err]) }
        guard let translated = json["translatedText"] as? String, !Self.isBad(translated) else {
            throw NSError(domain: "Pairread", code: 18, userInfo: [NSLocalizedDescriptionKey: "Empty LibreTranslate response"])
        }
        return translated.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

enum DictionaryService {
    static func lookup(word raw: String, source: LangCode, target: LangCode, context: String?, store: LibraryStore) async -> DictionaryResult {
        let word = raw.replacingOccurrences(of: #"^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if word.isEmpty {
            return DictionaryResult(word: raw, phonetic: nil, meanings: [], translation: nil)
        }
        if source == .en, let dict = try? await fetchEnglish(word.lowercased()) {
            var result = dict
            if target != .en {
                result.translation = try? await TranslationService.shared.translate(word, from: .en, to: target, store: store)
            }
            return result
        }
        let translation: String
        if let t = try? await TranslationService.shared.translate(word, from: source, to: target, store: store) {
            translation = t
        } else if let context, let t = try? await TranslationService.shared.translate("\"\(word)\" in context: \(String(context.prefix(200)))", from: source, to: target, store: store) {
            translation = t
        } else {
            translation = "—"
        }
        return DictionaryResult(
            word: word,
            phonetic: nil,
            meanings: [("translation", [target == source ? word : "\(word) → \(translation)"])],
            translation: translation
        )
    }

    private static func fetchEnglish(_ word: String) async throws -> DictionaryResult? {
        let url = URL(string: "https://api.dictionaryapi.dev/api/v2/entries/en/\(word.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? word)")!
        let (data, response) = try await URLSession.shared.data(from: url)
        guard let http = response as? HTTPURLResponse, http.statusCode < 400 else { return nil }
        guard let arr = try JSONSerialization.jsonObject(with: data) as? [[String: Any]], let entry = arr.first else { return nil }
        let phonetic = (entry["phonetic"] as? String)
            ?? ((entry["phonetics"] as? [[String: Any]])?.compactMap { $0["text"] as? String }.first)
        let meanings = (entry["meanings"] as? [[String: Any]] ?? []).map { m -> (String, [String]) in
            let pos = m["partOfSpeech"] as? String ?? ""
            let defs = (m["definitions"] as? [[String: Any]] ?? []).compactMap { $0["definition"] as? String }.prefix(3)
            return (pos, Array(defs))
        }
        return DictionaryResult(word: entry["word"] as? String ?? word, phonetic: phonetic, meanings: meanings, translation: nil)
    }
}
