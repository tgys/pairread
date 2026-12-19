import Foundation

@MainActor
final class LibraryStore: ObservableObject {
    @Published var settings: AppSettings = .default
    @Published var books: [BookMeta] = []
    @Published var bootError: String?

    private let root: URL
    private let booksURL: URL
    private let settingsURL: URL
    private let translationsURL: URL
    private var translations: [String: TranslationCacheEntry] = [:]

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        root = support.appendingPathComponent("pairread", isDirectory: true)
        booksURL = root.appendingPathComponent("books.json")
        settingsURL = root.appendingPathComponent("settings.json")
        translationsURL = root.appendingPathComponent("translations.json")
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: contentsDir, withIntermediateDirectories: true)
        load()
    }

    private var contentsDir: URL { root.appendingPathComponent("contents", isDirectory: true) }

    func load() {
        do {
            if FileManager.default.fileExists(atPath: settingsURL.path) {
                settings = try JSONDecoder().decode(AppSettings.self, from: Data(contentsOf: settingsURL))
            }
            if FileManager.default.fileExists(atPath: booksURL.path) {
                books = try JSONDecoder().decode([BookMeta].self, from: Data(contentsOf: booksURL))
                    .sorted { $0.updatedAt > $1.updatedAt }
            }
            if FileManager.default.fileExists(atPath: translationsURL.path) {
                translations = try JSONDecoder().decode([String: TranslationCacheEntry].self, from: Data(contentsOf: translationsURL))
            }
        } catch {
            bootError = error.localizedDescription
        }
    }

    func saveSettings(_ next: AppSettings) {
        settings = next
        persist(next, to: settingsURL)
    }

    func content(for id: String) -> BookContent? {
        let url = contentsDir.appendingPathComponent("\(id).json")
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(BookContent.self, from: data)
    }

    func saveBook(_ meta: BookMeta, content: BookContent) {
        persist(content, to: contentsDir.appendingPathComponent("\(meta.id).json"))
        books.removeAll { $0.id == meta.id }
        books.insert(meta, at: 0)
        persist(books, to: booksURL)
    }

    func updateBook(_ id: String, mutate: (inout BookMeta) -> Void) -> BookMeta? {
        guard let idx = books.firstIndex(where: { $0.id == id }) else { return nil }
        mutate(&books[idx])
        books[idx].updatedAt = Date().timeIntervalSince1970 * 1000
        persist(books, to: booksURL)
        return books[idx]
    }

    func deleteBook(_ id: String) {
        books.removeAll { $0.id == id }
        persist(books, to: booksURL)
        try? FileManager.default.removeItem(at: contentsDir.appendingPathComponent("\(id).json"))
    }

    func cachedTranslation(source: LangCode, target: LangCode, text: String) -> String? {
        translations[translationKey(source, target, text)]?.translation
    }

    func cacheTranslation(sourceLang: LangCode, targetLang: LangCode, source: String, translation: String) {
        let key = translationKey(sourceLang, targetLang, source)
        translations[key] = TranslationCacheEntry(
            key: key,
            sourceLang: sourceLang,
            targetLang: targetLang,
            source: source,
            translation: translation,
            updatedAt: Date().timeIntervalSince1970 * 1000
        )
        persist(translations, to: translationsURL)
    }

    private func translationKey(_ source: LangCode, _ target: LangCode, _ text: String) -> String {
        "\(source.rawValue)|\(target.rawValue)|\(text)"
    }

    private func persist<T: Encodable>(_ value: T, to url: URL) {
        do {
            let data = try JSONEncoder().encode(value)
            try data.write(to: url, options: .atomic)
        } catch {
            bootError = error.localizedDescription
        }
    }
}
