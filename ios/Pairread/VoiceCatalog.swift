import Foundation

enum VoiceCatalog {
    static func voices(for lang: LangCode) -> [PiperVoiceOption] {
        let prefix = "\(lang.rawValue)_"
        return PiperCatalog.pathMap.keys
            .filter { $0.hasPrefix(prefix) && !PiperCatalog.broken.contains($0) }
            .compactMap(parse)
            .sorted {
                let q = rank($0.quality) - rank($1.quality)
                return q != 0 ? q < 0 : $0.label < $1.label
            }
    }

    static func hasPiper(_ lang: LangCode) -> Bool { !voices(for: lang).isEmpty }
    static func hasMms(_ lang: LangCode) -> Bool { lang == .ko }
    static func hasPlus(_ lang: LangCode) -> Bool { lang == .ja }
    static func canReadAloud(_ lang: LangCode) -> Bool { hasPiper(lang) || hasMms(lang) || hasPlus(lang) }

    static func resolve(_ lang: LangCode, preferred: String?) -> String? {
        let options = voices(for: lang)
        if options.isEmpty { return nil }
        if let preferred, options.contains(where: { $0.id == preferred }) { return preferred }
        if let fallback = PiperCatalog.defaultVoice[lang], options.contains(where: { $0.id == fallback }) {
            return fallback
        }
        return options.first?.id
    }

    static func engineLabel(_ lang: LangCode) -> String {
        if hasPiper(lang) { return "Piper" }
        if hasMms(lang) { return "MMS-TTS" }
        if hasPlus(lang) { return "Neural (piper-plus)" }
        return "unavailable"
    }

    private static func parse(_ id: String) -> PiperVoiceOption? {
        let pattern = #"^([a-z]{2}_[A-Z]{2})-(.+)-(x_low|low|medium|high)$"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: id, range: NSRange(id.startIndex..., in: id)),
              match.numberOfRanges == 4,
              let localeR = Range(match.range(at: 1), in: id),
              let nameR = Range(match.range(at: 2), in: id),
              let qualityR = Range(match.range(at: 3), in: id) else { return nil }
        let locale = String(id[localeR])
        let name = String(id[nameR]).replacingOccurrences(of: "_", with: " ")
        let quality = String(id[qualityR])
        return PiperVoiceOption(id: id, label: "\(name) · \(quality) · \(locale)", locale: locale, name: name, quality: quality)
    }

    private static func rank(_ q: String) -> Int {
        switch q {
        case "high": return 4
        case "medium": return 3
        case "low": return 2
        case "x_low": return 1
        default: return 0
        }
    }
}
