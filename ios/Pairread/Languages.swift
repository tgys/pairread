import Foundation
import NaturalLanguage

enum Languages {
    static let all: [LanguageOption] = [
        .init(code: .en, name: "English", nativeName: "English"),
        .init(code: .es, name: "Spanish", nativeName: "Español"),
        .init(code: .fr, name: "French", nativeName: "Français"),
        .init(code: .de, name: "German", nativeName: "Deutsch"),
        .init(code: .it, name: "Italian", nativeName: "Italiano"),
        .init(code: .pt, name: "Portuguese", nativeName: "Português"),
        .init(code: .ru, name: "Russian", nativeName: "Русский"),
        .init(code: .zh, name: "Chinese", nativeName: "中文"),
        .init(code: .ja, name: "Japanese", nativeName: "日本語"),
        .init(code: .ko, name: "Korean", nativeName: "한국어"),
        .init(code: .ar, name: "Arabic", nativeName: "العربية"),
        .init(code: .pl, name: "Polish", nativeName: "Polski"),
        .init(code: .nl, name: "Dutch", nativeName: "Nederlands"),
        .init(code: .tr, name: "Turkish", nativeName: "Türkçe"),
        .init(code: .sv, name: "Swedish", nativeName: "Svenska"),
        .init(code: .el, name: "Greek", nativeName: "Ελληνικά"),
    ]

    static func name(_ code: LangCode) -> String {
        all.first(where: { $0.code == code })?.name ?? code.rawValue
    }

    static func isRtl(_ code: LangCode) -> Bool { code == .ar }

    static func bcp47(_ code: LangCode) -> String {
        switch code {
        case .en: return "en-US"
        case .es: return "es-ES"
        case .fr: return "fr-FR"
        case .de: return "de-DE"
        case .it: return "it-IT"
        case .pt: return "pt-PT"
        case .ru: return "ru-RU"
        case .zh: return "zh-CN"
        case .ja: return "ja-JP"
        case .ko: return "ko-KR"
        case .ar: return "ar-SA"
        case .pl: return "pl-PL"
        case .nl: return "nl-NL"
        case .tr: return "tr-TR"
        case .sv: return "sv-SE"
        case .el: return "el-GR"
        }
    }

    static func espeakVoice(_ code: LangCode) -> String {
        switch code {
        case .zh: return "cmn"
        case .en: return "en-us"
        default: return code.rawValue
        }
    }
}

enum LanguageDetect {
    static func detect(_ text: String) -> DetectResult {
        let sample = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let clipped = String(sample.prefix(5000))
        if clipped.count < 20 {
            return DetectResult(lang: nil, iso3: "und", reliable: false)
        }
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(clipped)
        guard let lang = recognizer.dominantLanguage else {
            return DetectResult(lang: nil, iso3: "und", reliable: false)
        }
        let mapped = map(lang)
        let reliable = clipped.count >= 80 && mapped != nil
        return DetectResult(lang: mapped, iso3: lang.rawValue, reliable: reliable)
    }

    static func sample(from paragraphs: [Paragraph], maxChars: Int = 4000) -> String {
        var out = ""
        for p in paragraphs {
            out += p.text + "\n"
            if out.count >= maxChars { break }
        }
        return String(out.prefix(maxChars))
    }

    private static func map(_ lang: NLLanguage) -> LangCode? {
        switch lang {
        case .english: return .en
        case .spanish: return .es
        case .french: return .fr
        case .german: return .de
        case .italian: return .it
        case .portuguese: return .pt
        case .russian: return .ru
        case .simplifiedChinese, .traditionalChinese: return .zh
        case .japanese: return .ja
        case .korean: return .ko
        case .arabic: return .ar
        case .polish: return .pl
        case .dutch: return .nl
        case .turkish: return .tr
        case .swedish: return .sv
        case .greek: return .el
        default: return LangCode(rawValue: lang.rawValue)
        }
    }
}
