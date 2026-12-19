import Foundation

enum Sentences {
    static let abbreviations: Set<String> = [
        "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "approx",
        "dept", "univ", "fig", "vol", "no", "nos", "op", "cit", "al", "inc", "ltd",
        "co", "corp", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept",
        "oct", "nov", "dec", "a.m", "p.m", "i.e", "e.g", "u.s", "u.k",
    ]

    static func splitParagraphs(_ raw: String) -> [String] {
        raw.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\u{00a0}", with: " ")
            .components(separatedBy: "\n")
            .reduce(into: [String]()) { acc, line in
                if line.trimmingCharacters(in: .whitespaces).isEmpty {
                    if acc.last != "" { acc.append("") }
                } else if acc.isEmpty || acc.last == "" {
                    if acc.last == "" { acc.removeLast() }
                    acc.append(line)
                } else {
                    acc[acc.count - 1] += " " + line
                }
            }
            .map { $0.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    static func paragraphs(from raw: String) -> [Paragraph] {
        splitParagraphs(raw).enumerated().map { index, text in
            Paragraph(id: "p-\(index)", index: index, text: text, sentences: split(text))
        }
    }

    static func split(_ text: String) -> [String] {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return [] }

        if trimmed.range(of: "[\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af]", options: .regularExpression) != nil {
            let parts = trimmed.components(separatedBy: CharacterSet(charactersIn: "。！？；!?;"))
            // Keep punctuation by scanning
            return splitKeeping(trimmed, ends: CharacterSet(charactersIn: "。！？；!?;"))
        }

        if trimmed.range(of: "[\\u0370-\\u03ff\\u1f00-\\u1fff]", options: .regularExpression) != nil {
            return splitKeeping(trimmed, ends: CharacterSet(charactersIn: ".!;;?·…"))
        }

        var tokens: [String] = []
        var buf = ""
        let chars = Array(trimmed)
        var i = 0
        while i < chars.count {
            let ch = chars[i]
            buf.append(ch)
            if !".!?…".contains(ch) {
                i += 1
                continue
            }
            if ch == ".", i + 2 < chars.count, chars[i + 1] == ".", chars[i + 2] == "." {
                buf.append(chars[i + 1])
                buf.append(chars[i + 2])
                i += 3
                continue
            }
            let before = String(buf.dropLast())
            let word = before.split(whereSeparator: { !$0.isLetter && $0 != "'" }).last.map(String.init)?.lowercased() ?? ""
            let latinWord = before.reversed().prefix(while: { $0.isLetter }).reversed()
            let w = String(latinWord).lowercased()
            if abbreviations.contains(w) || Int(w) != nil {
                i += 1
                continue
            }
            if w.count == 1, ch == "." {
                i += 1
                continue
            }
            let rest = String(chars[(i + 1)...]).trimmingCharacters(in: .whitespaces)
            if let next = rest.first, next.isLowercase, ch == "." {
                i += 1
                continue
            }
            tokens.append(buf.trimmingCharacters(in: .whitespacesAndNewlines))
            buf = ""
            i += 1
        }
        if !buf.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            tokens.append(buf.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return tokens.isEmpty ? [trimmed] : tokens
    }

    private static func splitKeeping(_ text: String, ends: CharacterSet) -> [String] {
        var parts: [String] = []
        var buf = ""
        for ch in text {
            buf.append(ch)
            if String(ch).rangeOfCharacter(from: ends) != nil {
                let t = buf.trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty { parts.append(t) }
                buf = ""
            }
        }
        let tail = buf.trimmingCharacters(in: .whitespacesAndNewlines)
        if !tail.isEmpty { parts.append(tail) }
        return parts.isEmpty ? [text] : parts
    }

    static func guessTitle(from filename: String) -> String {
        let base = filename.replacingOccurrences(of: "\\.(epub|pdf|txt|md)$", with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return base.isEmpty ? "Untitled" : base
    }
}

enum Pages {
    static let targetChars = 2800
    static let maxParas = 14

    static func build(_ paragraphs: [Paragraph]) -> [PageSlice] {
        if paragraphs.isEmpty { return [] }
        var pages: [PageSlice] = []
        var start = 0
        var chars = 0
        var count = 0
        for i in paragraphs.indices {
            let len = paragraphs[i].text.count
            let wouldExceed = count > 0 && (chars + len > targetChars || count >= maxParas)
            if wouldExceed {
                pages.append(PageSlice(index: pages.count, start: start, end: i, paragraphs: Array(paragraphs[start..<i])))
                start = i
                chars = 0
                count = 0
            }
            chars += len
            count += 1
        }
        if start < paragraphs.count {
            pages.append(PageSlice(index: pages.count, start: start, end: paragraphs.count, paragraphs: Array(paragraphs[start...])))
        }
        return pages
    }

    static func index(for paragraph: Int, in pages: [PageSlice]) -> Int {
        pages.firstIndex(where: { paragraph >= $0.start && paragraph < $0.end }) ?? 0
    }
}

enum WordTiming {
    static func tokenize(_ text: String) -> [(token: String, start: Int, end: Int, index: Int)] {
        var out: [(String, Int, Int, Int)] = []
        let ns = text as NSString
        let regex = try! NSRegularExpression(pattern: "\\S+")
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        for (i, m) in matches.enumerated() {
            out.append((ns.substring(with: m.range), m.range.location, m.range.location + m.range.length, i))
        }
        return out
    }

    static func tokens(_ text: String) -> [String] {
        tokenize(text).map(\.token)
    }

    static func endFractions(_ words: [String]) -> [Double] {
        if words.isEmpty { return [] }
        let weights = words.map { token -> Double in
            let core = token.replacingOccurrences(of: "[^\\p{L}\\p{N}]+", with: "", options: .regularExpression)
            return Double(max(1, core.isEmpty ? token.count : core.count))
        }
        let total = weights.reduce(0, +)
        var acc = 0.0
        var ends: [Double] = []
        for w in weights {
            acc += w / max(total, 1)
            ends.append(acc)
        }
        ends[ends.count - 1] = 1
        return ends
    }

    static func index(at fraction: Double, ends: [Double]) -> Int {
        if ends.isEmpty { return 0 }
        let p = min(1, max(0, fraction))
        for (i, end) in ends.enumerated() where p <= end { return i }
        return ends.count - 1
    }

    static func startFraction(words: [String], wordIndex: Int) -> Double {
        let ends = endFractions(words)
        if ends.isEmpty { return 0 }
        let i = min(max(0, wordIndex), ends.count - 1)
        return i == 0 ? 0 : ends[i - 1]
    }

    static func mapSpokenWordToFull(full: String, spoken: String, spokenWordIndex: Int) -> Int? {
        let fullWords = tokenize(full)
        let spokenWords = tokenize(spoken)
        if spokenWordIndex < 0 || spokenWordIndex >= spokenWords.count || fullWords.isEmpty { return nil }
        if full == spoken { return spokenWordIndex }
        guard let range = full.range(of: spoken) else {
            return min(spokenWordIndex, fullWords.count - 1)
        }
        let from = full.distance(from: full.startIndex, to: range.lowerBound)
        let target = from + spokenWords[spokenWordIndex].start
        if let hit = fullWords.firstIndex(where: { target >= $0.start && target < $0.end }) {
            return hit
        }
        if let after = fullWords.firstIndex(where: { $0.start >= target }) {
            return after
        }
        return fullWords.count - 1
    }

    static func locateWordInParts(full: String, parts: [String], fullWordIndex: Int) -> (partIndex: Int, wordInPart: Int) {
        let fullWords = tokenize(full)
        if fullWords.isEmpty || parts.isEmpty { return (0, 0) }
        let target = fullWords[min(max(0, fullWordIndex), fullWords.count - 1)]
        var searchFrom = full.startIndex
        for (i, part) in parts.enumerated() {
            guard let range = full.range(of: part, range: searchFrom..<full.endIndex) ?? full.range(of: part) else { continue }
            let from = full.distance(from: full.startIndex, to: range.lowerBound)
            let to = from + part.count
            searchFrom = range.upperBound
            if target.start < from || target.start >= to { continue }
            let relative = target.start - from
            let spoken = tokenize(part)
            let wordInPart = spoken.firstIndex(where: { relative >= $0.start && relative < $0.end }) ?? 0
            return (i, wordInPart)
        }
        return (0, 0)
    }
}
