import SwiftUI
import UIKit

enum ReaderTab: String, CaseIterable {
    case original, translation, ipa, symbols
}

struct SpeakMark: Equatable {
    var p: Int
    var s: Int
    var side: String
}

struct ReaderView: View {
    @EnvironmentObject private var store: LibraryStore
    var content: BookContent
    var onBookChange: (BookMeta) -> Void
    var onBack: () -> Void

    @State private var book: BookMeta
    @State private var pageIndex = 0
    @State private var translations: [String: String] = [:]
    @State private var readyPages: Set<String> = []
    @State private var pageLoading = true
    @State private var pageTranslating = false
    @State private var progressDone = 0
    @State private var progressTotal = 0
    @State private var progressResumed = false
    @State private var prepareError: String?
    @State private var expanded: String?
    @State private var wordAlign: [(source: String, target: String)]?
    @State private var alignLoading = false
    @State private var speaking: SpeakMark?
    @State private var audioReading = false
    @State private var audioSessionLive = false
    @State private var audioResumeIndex = 0
    @State private var audioResumeSpokenWord = 0
    @State private var spokenWord = 0
    @State private var audioKey: String?
    @State private var audioWordIndex: Int?
    @State private var audioStatus: String?
    @State private var readerTab: ReaderTab = .original
    @State private var ipaByKey: [String: [IpaWord]] = [:]
    @State private var ipaLoading = false
    @State private var ipaError: String?
    @State private var ipaSymbol: String?
    @State private var popover: WordLookup?
    @State private var prepareTask: Task<Void, Never>?
    @State private var prefetchTask: Task<Void, Never>?
    @State private var readTask: Task<Void, Never>?
    @State private var readGeneration = 0
    @ObservedObject private var tts = TTSEngine.shared

    init(book: BookMeta, content: BookContent, onBookChange: @escaping (BookMeta) -> Void, onBack: @escaping () -> Void) {
        self.content = content
        self.onBookChange = onBookChange
        self.onBack = onBack
        _book = State(initialValue: book)
    }

    private var pages: [PageSlice] { Pages.build(content.paragraphs) }
    private var currentPage: PageSlice? { pages.indices.contains(pageIndex) ? pages[pageIndex] : nil }
    private var pageLabel: String? { pages.isEmpty ? nil : "Page \(pageIndex + 1) of \(pages.count)" }
    private var usePiper: Bool { VoiceCatalog.hasPiper(book.targetLang) }
    private var useMms: Bool { !usePiper && VoiceCatalog.hasMms(book.targetLang) }
    private var usePlus: Bool { !usePiper && !useMms && VoiceCatalog.hasPlus(book.targetLang) }
    private var canReadAloud: Bool { usePiper || useMms || usePlus }
    private var ipaLang: LangCode { book.targetLang }
    private var pageIpaSymbols: [String] { IpaEngine.collectSymbols(ipaByKey.values.flatMap { $0 }) }

    var body: some View {
        ZStack {
            Theme.background
            if pageLoading || prepareError != nil {
                preparing
            } else {
                reader
            }
            if let popover {
                WordPopoverView(lookup: popover, store: store) { self.popover = nil }
            }
            if let ipaSymbol {
                IpaSymbolSheet(symbol: ipaSymbol) { self.ipaSymbol = nil }
            }
        }
        .onAppear { resetForBook() }
        .onDisappear {
            prepareTask?.cancel()
            prefetchTask?.cancel()
            stopAudio(resetResume: true)
        }
        .onChange(of: book.id) { _ in resetForBook() }
        .onChange(of: book.sourceLang) { _ in resetForBook() }
        .onChange(of: book.targetLang) { _ in resetForBook() }
        .onChange(of: pageIndex) { _ in
            stopAudio(resetResume: true)
            expanded = nil
            wordAlign = nil
            popover = nil
            startPrepare()
        }
        .onChange(of: translations) { _ in
            Task { await refreshIpa() }
        }
    }

    private var preparing: some View {
        VStack(spacing: 16) {
            HStack {
                Button("← Library", action: onBack).buttonStyle(GhostButtonStyle())
                Spacer()
            }
            if let prepareError {
                Text("Pairread").font(.title.weight(.bold)).foregroundStyle(Theme.paper)
                Text("Translation failed").font(.title2).foregroundStyle(Theme.paper)
                Text(prepareError).foregroundStyle(Theme.danger)
                Button("Back to library", action: onBack).buttonStyle(PrimaryButtonStyle())
            } else {
                Text("Pairread").font(.title.weight(.bold)).foregroundStyle(Theme.paper)
                Text(progressResumed ? "Resuming page" : "Translating page")
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(Theme.paper)
                Text(book.title).foregroundStyle(Theme.paper.opacity(0.8))
                if let pageLabel { Text(pageLabel).foregroundStyle(Theme.paper.opacity(0.6)) }
                Text("\(Languages.name(book.sourceLang)) → \(Languages.name(book.targetLang))")
                    .foregroundStyle(Theme.paper.opacity(0.7))
                ProgressView(value: progressTotal == 0 ? 1 : Double(progressDone) / Double(max(progressTotal, 1)))
                    .tint(Theme.amber)
                Text(progressTotal == 0 ? "Nothing to translate" : "\(progressDone) / \(progressTotal) sentences · \(progressTotal == 0 ? 100 : Int(round(Double(progressDone) / Double(progressTotal) * 100)))%")
                    .foregroundStyle(Theme.paper.opacity(0.7))
                Button("Cancel", action: onBack).buttonStyle(GhostButtonStyle())
            }
        }
        .padding(20)
    }

    private var reader: some View {
        VStack(spacing: 0) {
            readerBar
            if pageTranslating && progressTotal > 0 {
                Text("Translating page… \(progressDone)/\(progressTotal)\(progressResumed ? " (using cache)" : "")")
                    .font(.caption)
                    .foregroundStyle(Theme.paper.opacity(0.7))
                    .padding(.horizontal, 12)
            }
            if audioStatus != nil || !usePiper {
                Text(audioStatus ?? fallbackHint)
                    .font(.caption)
                    .foregroundStyle(Theme.paper.opacity(0.7))
                    .padding(.horizontal, 12)
                    .padding(.top, 4)
            }
            tabBar
            if readerTab == .ipa || readerTab == .symbols {
                Text(ipaHint)
                    .font(.caption)
                    .foregroundStyle(Theme.paper.opacity(0.65))
                    .padding(.horizontal, 12)
            }
            ScrollViewReader { proxy in
                ScrollView {
                    if readerTab == .symbols {
                        symbolsPane
                    } else {
                        pageBody
                    }
                }
                .onChange(of: audioKey) { key in
                    if let key { proxy.scrollTo(key, anchor: .center) }
                }
            }
            pager
        }
    }

    private var readerBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Button("← Library", action: onBack).buttonStyle(GhostButtonStyle())
                VStack(alignment: .leading) {
                    Text(book.title).font(.headline).foregroundStyle(Theme.paper).lineLimit(1)
                    if let pageLabel { Text(pageLabel).font(.caption).foregroundStyle(Theme.paper.opacity(0.65)) }
                }
                Spacer()
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    Picker("Book", selection: sourceBinding) {
                        ForEach(Languages.all) { Text($0.name).tag($0.code) }
                    }
                    Text("→").foregroundStyle(Theme.paper)
                    Picker("Translate to", selection: targetBinding) {
                        ForEach(Languages.all) { Text($0.name).tag($0.code) }
                    }
                    if usePiper {
                        Picker("Voice", selection: voiceBinding) {
                            ForEach(VoiceCatalog.voices(for: book.targetLang)) { Text($0.label).tag($0.id) }
                        }
                    } else {
                        Text(useMms ? "MMS-TTS (Meta)" : usePlus ? "Neural TTS" : "No neural voice")
                            .foregroundStyle(Theme.paper.opacity(0.75))
                    }
                    Button(audioReading ? "⏸ Pause" : (audioKey != nil ? "▶ Resume" : "▶ Read")) {
                        startAudioReader()
                    }
                    .buttonStyle(GhostButtonStyle())
                    .disabled(!canReadAloud)
                    VStack(alignment: .leading) {
                        Text("Size").font(.caption2).foregroundStyle(Theme.paper.opacity(0.6))
                        Slider(value: fontBinding, in: 14...28, step: 1).frame(width: 90)
                    }
                    VStack(alignment: .leading) {
                        Text("Speed").font(.caption2).foregroundStyle(Theme.paper.opacity(0.6))
                        Slider(value: rateBinding, in: 0.6...1.6, step: 0.1).frame(width: 90)
                    }
                    Button(store.settings.layout == .side ? "Stacked" : "Side-by-side") {
                        var next = store.settings
                        next.layout = next.layout == .side ? .stacked : .side
                        store.saveSettings(next)
                    }
                    .buttonStyle(GhostButtonStyle())
                }
                .tint(Theme.leaf)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 6)
    }

    private var tabBar: some View {
        HStack {
            ForEach(ReaderTab.allCases, id: \.self) { tab in
                Button(tab.rawValue.capitalized) { readerTab = tab }
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(readerTab == tab ? Theme.amber : Theme.paper.opacity(0.08))
                    .foregroundStyle(readerTab == tab ? Theme.ink : Theme.paper)
                    .clipShape(Capsule())
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }

    private var pageBody: some View {
        VStack(alignment: .leading, spacing: 16) {
            ForEach(currentPage?.paragraphs ?? []) { para in
                VStack(alignment: .leading, spacing: 10) {
                    Button(book.bookmarkIndexes.contains(para.index) ? "★" : "☆") {
                        toggleBookmark(para.index)
                    }
                    .foregroundStyle(Theme.amber)
                    ForEach(Array(para.sentences.enumerated()), id: \.offset) { sIdx, sent in
                        sentenceBlock(para: para, sIdx: sIdx, sent: sent)
                    }
                }
                .padding(12)
                .background(book.bookmarkIndexes.contains(para.index) ? Theme.paper.opacity(0.16) : Theme.paper.opacity(0.08))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }
        }
        .padding(12)
        .font(.system(size: store.settings.fontSize))
    }

    @ViewBuilder
    private func sentenceBlock(para: Paragraph, sIdx: Int, sent: String) -> some View {
        let key = "\(para.index):\(sIdx)"
        let tr = translations[key]
        VStack(alignment: .leading, spacing: 8) {
            if readerTab == .ipa {
                ipaBlock(key: key, tr: tr)
            } else {
                let showSource = readerTab == .original || (readerTab == .translation && store.settings.layout == .side)
                let showTarget = readerTab == .translation || (readerTab == .original && store.settings.layout == .side)
                let stacked = store.settings.layout == .stacked || readerTab != .original && readerTab != .translation
                let content = Group {
                    if showSource {
                        sentencePane(text: sent, lang: book.sourceLang, key: key, side: "source", translation: tr, highlighted: false)
                    }
                    if showTarget {
                        sentencePane(text: tr ?? (pageTranslating ? "Translating…" : ""), lang: book.targetLang, key: key, side: "target", translation: tr, highlighted: true)
                    }
                }
                if stacked || UIScreen.main.bounds.width < 700 {
                    VStack(alignment: .leading, spacing: 8) { content }
                } else {
                    HStack(alignment: .top, spacing: 12) { content }
                }
            }
            if expanded == key {
                VStack(alignment: .leading, spacing: 4) {
                    if alignLoading { Text("Aligning words…").font(.caption).foregroundStyle(Theme.paper.opacity(0.6)) }
                    if let wordAlign {
                        ForEach(Array(wordAlign.enumerated()), id: \.offset) { _, pair in
                            HStack {
                                Text(pair.source)
                                Text("→").foregroundStyle(Theme.amber)
                                Text(pair.target.isEmpty ? "—" : pair.target)
                            }
                            .font(.caption)
                            .foregroundStyle(Theme.paper)
                        }
                    }
                }
                .padding(8)
                .background(Theme.ink.opacity(0.25))
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }
        }
        .padding(8)
        .background(audioKey == key ? Theme.amber.opacity(0.18) : Color.clear)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .id(key)
        .onTapGesture(count: 2) {
            Task { await openAlignment(p: para.index, s: sIdx, source: sent) }
        }
        .onTapGesture {
            if canReadAloud, tr != nil { startFromTranslation(key) }
        }
    }

    private func sentencePane(text: String, lang: LangCode, key: String, side: String, translation: String?, highlighted: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                if !text.isEmpty {
                    Button("▶") {
                        if canReadAloud, translation != nil {
                            startFromTranslation(key)
                        } else {
                            playSentence(key: key, text: text, side: side, lang: lang)
                        }
                    }
                    .foregroundStyle(speaking?.p == Int(key.split(separator: ":")[0]) && speaking?.side == side ? Theme.amber : Theme.leaf)
                }
                wrappingWords(text: text, lang: lang, key: key, side: side, translation: translation, highlight: highlighted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.layoutDirection, Languages.isRtl(lang) ? .rightToLeft : .leftToRight)
    }

    private func wrappingWords(text: String, lang: LangCode, key: String, side: String, translation: String?, highlight: Bool) -> some View {
        let tokens = WordTiming.tokenize(text)
        return FlowLayout(spacing: 4) {
            ForEach(Array(tokens.enumerated()), id: \.offset) { idx, item in
                Text(item.token)
                    .foregroundStyle(Theme.paper)
                    .background((highlight && audioKey == key && audioWordIndex == idx) ? Theme.amber.opacity(0.45) : Color.clear)
                    .onTapGesture {
                        if canReadAloud, translation != nil {
                            startFromTranslation(key, fullWordIndex: side == "target" ? idx : nil)
                        } else {
                            popover = WordLookup(
                                word: item.token,
                                context: text,
                                sourceLang: side == "source" ? book.sourceLang : book.targetLang,
                                targetLang: side == "source" ? book.targetLang : book.sourceLang
                            )
                        }
                    }
                    .onLongPressGesture {
                        popover = WordLookup(
                            word: item.token,
                            context: text,
                            sourceLang: side == "source" ? book.sourceLang : book.targetLang,
                            targetLang: side == "source" ? book.targetLang : book.sourceLang
                        )
                    }
            }
        }
    }

    private func ipaBlock(key: String, tr: String?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if canReadAloud, tr != nil {
                Button("▶") { startFromTranslation(key) }.foregroundStyle(Theme.leaf)
            }
            if let tr, !tr.isEmpty {
                wrappingWords(text: tr, lang: book.targetLang, key: key, side: "target", translation: tr, highlight: true)
                if ipaLoading && ipaByKey[key] == nil {
                    Text("…").foregroundStyle(Theme.paper.opacity(0.5))
                } else if let words = ipaByKey[key], !words.isEmpty {
                    FlowLayout(spacing: 6) {
                        ForEach(Array(words.enumerated()), id: \.offset) { idx, word in
                            HStack(spacing: 0) {
                                Text("/")
                                if word.tokens.isEmpty {
                                    Text(word.ipa.isEmpty ? "…" : word.ipa)
                                } else {
                                    ForEach(Array(word.tokens.enumerated()), id: \.offset) { _, sym in
                                        Text(sym)
                                            .onTapGesture { ipaSymbol = sym }
                                    }
                                }
                                Text("/")
                            }
                            .foregroundStyle(Theme.leaf)
                            .background(audioKey == key && audioWordIndex == idx ? Theme.amber.opacity(0.4) : Color.clear)
                            .onTapGesture { startFromTranslation(key, fullWordIndex: idx) }
                        }
                    }
                } else {
                    Text(ipaError != nil ? "—" : ipaLoading ? "…" : "No IPA")
                        .foregroundStyle(Theme.paper.opacity(0.5))
                }
            } else {
                Text(pageTranslating ? "Translating…" : "No translation").foregroundStyle(Theme.paper.opacity(0.5))
            }
        }
    }

    private var symbolsPane: some View {
        VStack(alignment: .leading, spacing: 12) {
            if ipaLoading { Text("Collecting symbols from this page…").foregroundStyle(Theme.paper.opacity(0.6)) }
            if let ipaError { Text(ipaError).foregroundStyle(Theme.danger) }
            if !ipaLoading {
                IpaGuideView(
                    symbols: pageIpaSymbols,
                    emptyHint: IpaEngine.supports(ipaLang)
                        ? "No IPA symbols on this page yet — open the IPA tab once translations are ready."
                        : "IPA isn’t available for \(Languages.name(ipaLang)) yet."
                )
            }
        }
        .padding(12)
    }

    private var pager: some View {
        HStack {
            Button("← Previous") { goToPage(pageIndex - 1) }
                .disabled(pageIndex <= 0)
                .buttonStyle(GhostButtonStyle())
            Spacer()
            Text(pageLabel ?? "").foregroundStyle(Theme.paper.opacity(0.75))
            Spacer()
            Button("Next →") { goToPage(pageIndex + 1) }
                .disabled(pageIndex >= pages.count - 1)
                .buttonStyle(GhostButtonStyle())
        }
        .padding(12)
    }

    private var fallbackHint: String {
        if useMms { return "Piper has no \(Languages.name(book.targetLang)) voice — using Meta MMS-TTS (real neural speech)." }
        if usePlus { return "Piper/MMS have no browser \(Languages.name(book.targetLang)) model — using neural TTS (piper-plus)." }
        return "No neural voice available for \(Languages.name(book.targetLang))."
    }

    private var ipaHint: String {
        if !IpaEngine.supports(ipaLang) {
            return "IPA isn’t available for \(Languages.name(ipaLang)) yet (translation language)."
        }
        let espeak = IpaEngine.usesEspeakFallback(ipaLang) ? " (eSpeak)" : ""
        if readerTab == .ipa {
            return "IPA for the \(Languages.name(ipaLang)) translation\(espeak) — highlights stay in sync while you Read."
        }
        return "IPA for the \(Languages.name(ipaLang)) translation\(espeak) — tap ▶ on a symbol to hear an example."
    }

    private var sourceBinding: Binding<LangCode> {
        Binding(get: { book.sourceLang }, set: { changeLanguages(source: $0, target: book.targetLang) })
    }
    private var targetBinding: Binding<LangCode> {
        Binding(get: { book.targetLang }, set: { changeLanguages(source: book.sourceLang, target: $0) })
    }
    private var voiceBinding: Binding<String> {
        Binding(
            get: { store.settings.piperVoiceByLang[book.targetLang.rawValue] ?? VoiceCatalog.resolve(book.targetLang, preferred: nil) ?? "" },
            set: { id in
                if audioReading { stopAudio(resetResume: false) }
                var next = store.settings
                next.piperVoiceByLang[book.targetLang.rawValue] = id
                store.saveSettings(next)
            }
        )
    }
    private var fontBinding: Binding<Double> {
        Binding(get: { store.settings.fontSize }, set: {
            var next = store.settings
            next.fontSize = $0
            store.saveSettings(next)
        })
    }
    private var rateBinding: Binding<Double> {
        Binding(get: { store.settings.ttsRate }, set: {
            var next = store.settings
            next.ttsRate = $0
            store.saveSettings(next)
        })
    }

    private func resetForBook() {
        stopAudio(resetResume: true)
        translations = [:]
        readyPages = []
        ipaByKey = [:]
        ipaError = nil
        pageIndex = Pages.index(for: book.progressIndex, in: pages)
        prepareError = nil
        pageLoading = true
        pageTranslating = false
        startPrepare()
        Task {
            await TTSEngine.shared.preload(lang: book.targetLang, voiceId: store.settings.piperVoiceByLang[book.targetLang.rawValue]) { msg in
                if msg.hasPrefix("Downloading") || msg.hasPrefix("Warming") { audioStatus = "Warming \(msg)" }
            }
            if audioStatus?.hasPrefix("Warming") == true { audioStatus = nil }
        }
    }

    private func startPrepare() {
        prepareTask?.cancel()
        prefetchTask?.cancel()
        guard let currentPage else {
            pageLoading = false
            pageTranslating = false
            return
        }
        let readyKey = "\(book.sourceLang.rawValue)|\(book.targetLang.rawValue)|\(pageIndex)"
        if readyPages.contains(readyKey) {
            pageLoading = false
            pageTranslating = false
            prefetchNext()
            Task { await refreshIpa() }
            return
        }
        pageLoading = true
        pageTranslating = false
        prepareError = nil
        progressDone = 0
        progressTotal = 0
        progressResumed = false
        let source = book.sourceLang
        let target = book.targetLang
        let bookId = book.id
        let start = currentPage.start
        prepareTask = Task {
            let items = collectSentences(currentPage.paragraphs)
            var cached: [String: String] = [:]
            var pending = 0
            for item in items {
                if let hit = store.cachedTranslation(source: source, target: target, text: item.text),
                   !TranslationService.isBad(hit) {
                    cached[item.key] = hit
                } else {
                    pending += 1
                }
            }
            if Task.isCancelled { return }
            translations.merge(cached) { _, new in new }
            progressDone = items.count - pending
            progressTotal = items.count
            progressResumed = pending > 0 && pending < items.count
            if pending == 0 || pending < items.count { pageLoading = false }
            if pending == 0 {
                readyPages.insert(readyKey)
                pageTranslating = false
                persistProgress(bookId: bookId, start: start)
                prefetchNext()
                await refreshIpa()
                return
            }
            pageTranslating = true
            let missing = items.filter { cached[$0.key] == nil }
            let batch = 8
            var done = items.count - missing.count
            var i = 0
            while i < missing.count {
                if Task.isCancelled { return }
                let slice = Array(missing[i..<min(i + batch, missing.count)])
                await withTaskGroup(of: (String, String).self) { group in
                    for item in slice {
                        group.addTask {
                            do {
                                let translation = try await TranslationService.shared.translate(item.text, from: source, to: target, store: store)
                                return (item.key, translation)
                            } catch {
                                return (item.key, "⚠ Translation unavailable — try again shortly.")
                            }
                        }
                    }
                    for await (key, translation) in group {
                        translations[key] = translation
                    }
                }
                done = min(items.count, done + slice.count)
                progressDone = done
                progressTotal = items.count
                pageLoading = false
                i += batch
            }
            if Task.isCancelled { return }
            readyPages.insert(readyKey)
            pageTranslating = false
            pageLoading = false
            persistProgress(bookId: bookId, start: start)
            prefetchNext()
            await refreshIpa()
        }
    }

    private func prefetchNext() {
        let nextIndex = pageIndex + 1
        guard pages.indices.contains(nextIndex) else { return }
        let nextKey = "\(book.sourceLang.rawValue)|\(book.targetLang.rawValue)|\(nextIndex)"
        if readyPages.contains(nextKey) { return }
        let next = pages[nextIndex]
        let source = book.sourceLang
        let target = book.targetLang
        prefetchTask = Task {
            let items = collectSentences(next.paragraphs)
            for item in items {
                if Task.isCancelled { return }
                if store.cachedTranslation(source: source, target: target, text: item.text) == nil {
                    _ = try? await TranslationService.shared.translate(item.text, from: source, to: target, store: store)
                }
            }
            if Task.isCancelled { return }
            readyPages.insert(nextKey)
        }
    }

    private func collectSentences(_ paragraphs: [Paragraph]) -> [(key: String, text: String)] {
        paragraphs.flatMap { para in
            para.sentences.enumerated().compactMap { idx, text in
                let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                return trimmed.isEmpty ? nil : (key: "\(para.index):\(idx)", text: trimmed)
            }
        }
    }

    private func persistProgress(bookId: String, start: Int) {
        if let updated = store.updateBook(bookId, mutate: { $0.progressIndex = start }) {
            book = updated
            onBookChange(updated)
        }
    }

    private func refreshIpa() async {
        guard let currentPage, !pageLoading else { return }
        ipaLoading = true
        ipaError = nil
        var next = ipaByKey
        for para in currentPage.paragraphs {
            for sIdx in para.sentences.indices {
                let key = "\(para.index):\(sIdx)"
                let text = translations[key]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if text.isEmpty { continue }
                next[key] = IpaEngine.phonemizeWords(text, lang: ipaLang)
            }
        }
        ipaByKey = next
        ipaLoading = false
    }

    private func toggleBookmark(_ index: Int) {
        if let updated = store.updateBook(book.id, mutate: { meta in
            if meta.bookmarkIndexes.contains(index) {
                meta.bookmarkIndexes.removeAll { $0 == index }
            } else {
                meta.bookmarkIndexes.append(index)
                meta.bookmarkIndexes.sort()
            }
        }) {
            book = updated
            onBookChange(updated)
        }
    }

    private func openAlignment(p: Int, s: Int, source: String) async {
        let key = "\(p):\(s)"
        guard let translation = translations[key] else { return }
        if expanded == key {
            expanded = nil
            wordAlign = nil
            return
        }
        expanded = key
        alignLoading = true
        wordAlign = nil
        wordAlign = await WordAligner.align(source: source, translation: translation, sourceLang: book.sourceLang, targetLang: book.targetLang, store: store)
        alignLoading = false
    }

    private func playSentence(key: String, text: String, side: String, lang: LangCode) {
        if audioReading { stopAudio(resetResume: true) }
        let parts = key.split(separator: ":").compactMap { Int($0) }
        if speaking?.p == parts.first && speaking?.s == parts.last && speaking?.side == side {
            TTSEngine.shared.stop()
            speaking = nil
            return
        }
        speaking = SpeakMark(p: parts.first ?? 0, s: parts.last ?? 0, side: side)
        Task {
            await TTSEngine.shared.speakSystem(text, lang: lang, rate: store.settings.ttsRate)
            speaking = nil
        }
    }

    private func stopAudio(resetResume: Bool) {
        readGeneration += 1
        readTask?.cancel()
        audioSessionLive = false
        TTSEngine.shared.stop()
        audioReading = false
        audioStatus = nil
        if resetResume {
            audioResumeIndex = 0
            audioResumeSpokenWord = 0
            spokenWord = 0
            audioKey = nil
            audioWordIndex = nil
            speaking = nil
        } else {
            audioResumeSpokenWord = spokenWord
        }
    }

    private func pauseAudio() {
        audioResumeSpokenWord = spokenWord
        if TTSEngine.shared.pause() {
            audioReading = false
            audioStatus = nil
        } else {
            stopAudio(resetResume: false)
        }
    }

    private func buildReadItems() -> [(key: String, text: String)] {
        guard let currentPage else { return [] }
        return currentPage.paragraphs.flatMap { para in
            para.sentences.indices.flatMap { sIdx -> [(String, String)] in
                let key = "\(para.index):\(sIdx)"
                guard let text = translations[key]?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !text.isEmpty, !text.hasPrefix("⚠") else { return [] }
                let parts = Sentences.split(text)
                return (parts.isEmpty ? [text] : parts).map { (key, $0) }
            }
        }
    }

    private func startAudioReader(queueIndex: Int? = nil, spokenWordIndex: Int? = nil) {
        let jumping = queueIndex != nil
        if audioReading && !jumping {
            pauseAudio()
            return
        }
        if !audioReading && !jumping && audioSessionLive {
            if TTSEngine.shared.resume() {
                audioReading = true
                audioStatus = nil
                return
            }
        }
        let items = buildReadItems()
        if items.isEmpty {
            audioStatus = pageTranslating
                ? "Still translating this page… try Read again in a moment"
                : "No translations ready to read on this page"
            return
        }
        var baseIndex: Int
        var startSpoken: Int
        if jumping {
            baseIndex = min(max(0, queueIndex ?? 0), max(0, items.count - 1))
            startSpoken = max(0, spokenWordIndex ?? 0)
        } else {
            baseIndex = (audioKey != nil && audioResumeIndex >= 0 && audioResumeIndex < items.count) ? audioResumeIndex : 0
            startSpoken = baseIndex == audioResumeIndex ? max(0, audioResumeSpokenWord) : 0
        }
        let targetText = items[baseIndex].text
        if audioSessionLive, TTSEngine.shared.playbackText == targetText, TTSEngine.shared.seek(wordIndex: startSpoken) {
            spokenWord = startSpoken
            audioResumeSpokenWord = startSpoken
            audioResumeIndex = baseIndex
            audioKey = items[baseIndex].key
            if let full = translations[items[baseIndex].key] {
                audioWordIndex = WordTiming.mapSpokenWordToFull(full: full, spoken: targetText, spokenWordIndex: startSpoken)
            }
            let parts = items[baseIndex].key.split(separator: ":").compactMap { Int($0) }
            speaking = SpeakMark(p: parts.first ?? 0, s: parts.last ?? 0, side: "target")
            if audioReading { return }
            if TTSEngine.shared.resume() {
                audioReading = true
                audioStatus = nil
                return
            }
        }

        let queue = items.enumerated().compactMap { idx, item -> (key: String, text: String, startWord: Int)? in
            guard idx >= baseIndex, !item.text.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
            return (item.key, item.text, idx == baseIndex ? startSpoken : 0)
        }
        if queue.isEmpty {
            audioStatus = "Nothing left to read from here"
            return
        }
        audioResumeIndex = baseIndex
        audioResumeSpokenWord = startSpoken
        spokenWord = startSpoken
        stopAudio(resetResume: false)
        readGeneration += 1
        let gen = readGeneration
        audioSessionLive = true
        audioReading = true
        audioStatus = (baseIndex > 0 || startSpoken > 0) ? "Resuming…" : (usePiper ? "Loading Piper…" : useMms ? "Loading MMS-TTS…" : "Loading neural voice…")
        var queuePos = 0
        var activePart = items[baseIndex].text
        readTask = Task {
            await TTSEngine.shared.speakQueue(
                items: queue,
                lang: book.targetLang,
                voiceId: store.settings.piperVoiceByLang[book.targetLang.rawValue],
                rate: store.settings.ttsRate,
                onItem: { key in
                    guard gen == readGeneration else { return }
                    audioKey = key
                    audioStatus = nil
                    guard let key else { return }
                    let absolute = baseIndex + queuePos
                    activePart = items.indices.contains(absolute) ? items[absolute].text : ""
                    let itemStart = queuePos == 0 ? startSpoken : 0
                    spokenWord = itemStart
                    audioResumeSpokenWord = itemStart
                    audioResumeIndex = absolute
                    if queuePos > 0 { audioWordIndex = nil }
                    queuePos += 1
                    let parts = key.split(separator: ":").compactMap { Int($0) }
                    speaking = SpeakMark(p: parts.first ?? 0, s: parts.last ?? 0, side: "target")
                },
                onWord: { key, wordIndex in
                    guard gen == readGeneration else { return }
                    spokenWord = wordIndex
                    audioResumeSpokenWord = wordIndex
                    if let full = translations[key] {
                        audioWordIndex = WordTiming.mapSpokenWordToFull(full: full, spoken: activePart, spokenWordIndex: wordIndex)
                    } else {
                        audioWordIndex = wordIndex
                    }
                },
                onStatus: { msg in
                    guard gen == readGeneration else { return }
                    audioStatus = msg
                }
            )
            guard gen == readGeneration else { return }
            audioSessionLive = false
            audioReading = false
            audioKey = nil
            audioWordIndex = nil
            speaking = nil
            audioStatus = nil
            audioResumeIndex = 0
            audioResumeSpokenWord = 0
            spokenWord = 0
        }
    }

    private func startFromTranslation(_ key: String, fullWordIndex: Int? = nil) {
        guard canReadAloud else { return }
        let items = buildReadItems()
        if items.isEmpty {
            audioStatus = pageTranslating
                ? "Still translating this page… try Read again in a moment"
                : "No translations ready to read on this page"
            return
        }
        let queueIndex: Int
        let spokenWordIndex: Int
        if let fullWordIndex {
            let full = translations[key] ?? ""
            let partTexts = items.filter { $0.key == key }.map(\.text)
            let located = WordTiming.locateWordInParts(full: full, parts: partTexts, fullWordIndex: fullWordIndex)
            var seen = 0
            var found = 0
            for (i, item) in items.enumerated() where item.key == key {
                if seen == located.partIndex { found = i; break }
                seen += 1
            }
            queueIndex = found
            spokenWordIndex = located.wordInPart
        } else {
            queueIndex = items.firstIndex(where: { $0.key == key }) ?? -1
            spokenWordIndex = 0
        }
        if queueIndex < 0 {
            audioStatus = "That line isn’t ready to read yet"
            return
        }
        popover = nil
        expanded = nil
        wordAlign = nil
        startAudioReader(queueIndex: queueIndex, spokenWordIndex: spokenWordIndex)
    }

    private func changeLanguages(source: LangCode, target: LangCode) {
        var sourceLang = source
        var targetLang = target
        if sourceLang == targetLang {
            if source != book.sourceLang { targetLang = book.sourceLang }
            else { sourceLang = book.targetLang }
        }
        if sourceLang == book.sourceLang && targetLang == book.targetLang { return }
        stopAudio(resetResume: true)
        popover = nil
        expanded = nil
        wordAlign = nil
        if let updated = store.updateBook(book.id, mutate: {
            $0.sourceLang = sourceLang
            $0.targetLang = targetLang
        }) {
            book = updated
            onBookChange(updated)
        }
    }

    private func goToPage(_ next: Int) {
        guard pages.indices.contains(next) else { return }
        stopAudio(resetResume: true)
        expanded = nil
        wordAlign = nil
        popover = nil
        pageIndex = next
    }
}

struct WordLookup: Identifiable {
    var word: String
    var context: String
    var sourceLang: LangCode
    var targetLang: LangCode
    var id: String { "\(word)|\(sourceLang.rawValue)|\(targetLang.rawValue)" }
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 4
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var row: CGFloat = 0
        var width: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x + size.width > maxWidth, x > 0 {
                y += row + spacing
                x = 0
                row = 0
            }
            x += size.width + spacing
            row = max(row, size.height)
            width = max(width, x)
        }
        return CGSize(width: width, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var row: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x + size.width > bounds.maxX, x > bounds.minX {
                y += row + spacing
                x = bounds.minX
                row = 0
            }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }
}
