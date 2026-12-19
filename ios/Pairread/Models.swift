import Foundation

enum LangCode: String, Codable, CaseIterable, Identifiable, Hashable {
    case en, es, fr, de, it, pt, ru, zh, ja, ko, ar, pl, nl, tr, sv, el
    var id: String { rawValue }
}

struct LanguageOption: Identifiable, Hashable {
    var code: LangCode
    var name: String
    var nativeName: String
    var id: LangCode { code }
}

enum BookFileType: String, Codable {
    case epub, pdf, txt, md
}

struct BookMeta: Codable, Identifiable, Hashable {
    var id: String
    var title: String
    var sourceLang: LangCode
    var targetLang: LangCode
    var fileName: String
    var fileType: BookFileType
    var createdAt: Double
    var updatedAt: Double
    var progressIndex: Int
    var bookmarkIndexes: [Int]
    var charCount: Int
    var paragraphCount: Int
}

struct Paragraph: Codable, Hashable, Identifiable {
    var id: String
    var index: Int
    var text: String
    var sentences: [String]
}

struct BookContent: Codable {
    var bookId: String
    var paragraphs: [Paragraph]
}

struct TranslationCacheEntry: Codable {
    var key: String
    var sourceLang: LangCode
    var targetLang: LangCode
    var source: String
    var translation: String
    var updatedAt: Double
}

enum ReaderLayout: String, Codable {
    case side, stacked
}

struct AppSettings: Codable, Equatable {
    var nativeLang: LangCode
    var learningLang: LangCode
    var ttsRate: Double
    var fontSize: Double
    var layout: ReaderLayout
    var piperVoiceByLang: [String: String]
    var browserVoiceByLang: [String: String]

    static let `default` = AppSettings(
        nativeLang: .en,
        learningLang: .es,
        ttsRate: 1,
        fontSize: 18,
        layout: .side,
        piperVoiceByLang: [:],
        browserVoiceByLang: [:]
    )
}

struct DetectResult {
    var lang: LangCode?
    var iso3: String
    var reliable: Bool
}

struct ParsedBookDraft {
    var title: String
    var fileName: String
    var fileType: BookFileType
    var paragraphs: [Paragraph]
    var detection: DetectResult
    var preview: String
}

struct PageSlice: Identifiable {
    var index: Int
    var start: Int
    var end: Int
    var paragraphs: [Paragraph]
    var id: Int { index }
}

struct IpaWord: Hashable {
    var word: String
    var ipa: String
    var tokens: [String]
}

struct DictionaryResult {
    var word: String
    var phonetic: String?
    var meanings: [(partOfSpeech: String, definitions: [String])]
    var translation: String?
}

struct PiperVoiceOption: Identifiable, Hashable {
    var id: String
    var label: String
    var locale: String
    var name: String
    var quality: String
}
