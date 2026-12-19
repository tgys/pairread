import SwiftUI

struct UploadPanel: View {
    @EnvironmentObject private var store: LibraryStore
    var nativeLang: LangCode
    var learningLang: LangCode
    var draft: ParsedBookDraft?
    var busy: Bool
    var error: String?
    var onPick: () -> Void
    var onDraftClear: () -> Void
    var onImported: (BookMeta) -> Void
    var onClose: (() -> Void)?

    @State private var saving = false
    @State private var saveError: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button(action: onPick) {
                VStack(spacing: 8) {
                    Text("⇪").font(.largeTitle)
                    Text(busy ? "Reading your file & detecting language…" : "Drop EPUB, PDF, or TXT here")
                        .font(.headline)
                    Text("You’ll confirm languages before translation starts")
                        .font(.caption)
                        .foregroundStyle(Theme.inkSoft)
                }
                .frame(maxWidth: .infinity)
                .padding(24)
                .background(Theme.paper)
                .overlay(
                    RoundedRectangle(cornerRadius: 18)
                        .stroke(style: StrokeStyle(lineWidth: 1.5, dash: [7]))
                        .foregroundStyle(Theme.mossMid)
                )
                .clipShape(RoundedRectangle(cornerRadius: 18))
                .foregroundStyle(Theme.ink)
            }
            .buttonStyle(.plain)
            .disabled(busy || saving)

            if let error { Text(error).foregroundStyle(Theme.danger) }
            if let saveError { Text(saveError).foregroundStyle(Theme.danger) }
            if let onClose, draft == nil {
                Button("Cancel", action: onClose).buttonStyle(GhostButtonStyle())
            }
        }
        .sheet(isPresented: Binding(get: { draft != nil }, set: { if !$0 { onDraftClear() } })) {
            if let draft {
                LanguageConfirmView(
                    draft: draft,
                    defaultTarget: nativeLang,
                    fallbackSource: learningLang,
                    busy: saving,
                    onConfirm: { source, target, title in
                        Task { await save(draft: draft, source: source, target: target, title: title) }
                    },
                    onCancel: onDraftClear
                )
            }
        }
    }

    private func save(draft: ParsedBookDraft, source: LangCode, target: LangCode, title: String) async {
        saving = true
        saveError = nil
        if source == target {
            saveError = "Choose two different languages to translate between."
            saving = false
            return
        }
        let id = UUID().uuidString
        let now = Date().timeIntervalSince1970 * 1000
        let meta = BookMeta(
            id: id,
            title: title,
            sourceLang: source,
            targetLang: target,
            fileName: draft.fileName,
            fileType: draft.fileType,
            createdAt: now,
            updatedAt: now,
            progressIndex: 0,
            bookmarkIndexes: [],
            charCount: draft.paragraphs.reduce(0) { $0 + $1.text.count },
            paragraphCount: draft.paragraphs.count
        )
        store.saveBook(meta, content: BookContent(bookId: id, paragraphs: draft.paragraphs))
        saving = false
        onImported(meta)
    }
}

struct LanguageConfirmView: View {
    var draft: ParsedBookDraft
    var defaultTarget: LangCode
    var fallbackSource: LangCode
    var busy: Bool
    var onConfirm: (LangCode, LangCode, String) -> Void
    var onCancel: () -> Void

    @State private var title: String
    @State private var sourceLang: LangCode
    @State private var targetLang: LangCode
    @State private var detected: DetectResult
    @State private var error: String?

    init(
        draft: ParsedBookDraft,
        defaultTarget: LangCode,
        fallbackSource: LangCode,
        busy: Bool,
        onConfirm: @escaping (LangCode, LangCode, String) -> Void,
        onCancel: @escaping () -> Void
    ) {
        self.draft = draft
        self.defaultTarget = defaultTarget
        self.fallbackSource = fallbackSource
        self.busy = busy
        self.onConfirm = onConfirm
        self.onCancel = onCancel
        let initialSource = draft.detection.lang ?? fallbackSource
        let initialTarget = defaultTarget == initialSource
            ? (Languages.all.first(where: { $0.code != initialSource })?.code ?? .en)
            : defaultTarget
        _title = State(initialValue: draft.title)
        _sourceLang = State(initialValue: initialSource)
        _targetLang = State(initialValue: initialTarget)
        _detected = State(initialValue: draft.detection)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(detectionNote).foregroundStyle(.secondary)
                }
                Section("Title") {
                    TextField("Title", text: $title).disabled(busy)
                }
                Section {
                    Picker("Book is written in", selection: $sourceLang) {
                        ForEach(Languages.all) { Text($0.name).tag($0.code) }
                    }
                    Picker("Translate to", selection: $targetLang) {
                        ForEach(Languages.all) { Text($0.name).tag($0.code) }
                    }
                    Button("Auto-detect again") { redetect() }.disabled(busy)
                }
                if !draft.preview.isEmpty {
                    Section("Preview") {
                        Text(draft.preview + (draft.preview.count >= 280 ? "…" : ""))
                            .font(.callout)
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle("Confirm languages")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel).disabled(busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Saving…" : "Start bilingual reading") { submit() }
                        .disabled(busy)
                }
            }
        }
    }

    private var detectionNote: String {
        if detected.lang == nil {
            return "Could not detect the book language confidently — please choose it."
        }
        if !detected.reliable, let lang = detected.lang {
            return "Guessed \(Languages.name(lang)) from a short sample — please confirm."
        }
        if let lang = detected.lang {
            return "Detected \(Languages.name(lang)) from the text."
        }
        return "Could not detect the book language confidently — please choose it."
    }

    private func redetect() {
        let next = LanguageDetect.detect(LanguageDetect.sample(from: draft.paragraphs))
        detected = next
        if let lang = next.lang {
            sourceLang = lang
            if targetLang == lang {
                targetLang = defaultTarget != lang
                    ? defaultTarget
                    : (Languages.all.first(where: { $0.code != lang })?.code ?? .en)
            }
        }
    }

    private func submit() {
        if sourceLang == targetLang {
            error = "Source and translation languages must be different."
            return
        }
        if title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            error = "Give the book a title."
            return
        }
        error = nil
        onConfirm(sourceLang, targetLang, title.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

struct VoiceSettingsView: View {
    @EnvironmentObject private var store: LibraryStore
    var focusLang: LangCode
    @State private var lang: LangCode = .es
    @State private var busy = false
    @State private var status: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Voices").font(.title3.weight(.semibold)).foregroundStyle(Theme.paper)
            Text("Piper when available. Gaps use Meta MMS-TTS (e.g. Korean) or neural piper-plus for Japanese — Silero/MMS have no browser-ready Japanese ONNX model.")
                .font(.footnote)
                .foregroundStyle(Theme.paper.opacity(0.7))
            Picker("Language", selection: $lang) {
                ForEach(Languages.all) { option in
                    Text("\(option.name) · \(VoiceCatalog.engineLabel(option.code))").tag(option.code)
                }
            }
            .pickerStyle(.menu)
            .tint(Theme.leaf)

            if VoiceCatalog.hasPiper(lang) {
                Picker("Voice for \(Languages.name(lang))", selection: voiceBinding) {
                    ForEach(VoiceCatalog.voices(for: lang)) { voice in
                        Text(voice.label).tag(voice.id)
                    }
                }
                .pickerStyle(.menu)
                .tint(Theme.leaf)
            } else {
                Text("Voice for \(Languages.name(lang)): \(VoiceCatalog.engineLabel(lang))")
                    .foregroundStyle(Theme.paper.opacity(0.8))
            }

            HStack {
                Button(busy ? "Working…" : "Download / cache voice") {
                    Task { await download() }
                }
                .buttonStyle(PrimaryButtonStyle(small: true))
                .disabled((!VoiceCatalog.hasPiper(lang) && !VoiceCatalog.hasMms(lang) && !VoiceCatalog.hasPlus(lang)) || busy)
                if let status {
                    Text(status).font(.caption).foregroundStyle(Theme.paper.opacity(0.7))
                }
            }
        }
        .padding(14)
        .background(Theme.paper.opacity(0.08))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .onAppear { lang = focusLang }
        .onChange(of: focusLang) { new in lang = new }
    }

    private var voiceBinding: Binding<String> {
        Binding(
            get: {
                store.settings.piperVoiceByLang[lang.rawValue]
                    ?? VoiceCatalog.resolve(lang, preferred: nil)
                    ?? ""
            },
            set: { id in
                var next = store.settings
                next.piperVoiceByLang[lang.rawValue] = id
                store.saveSettings(next)
            }
        )
    }

    private func download() async {
        busy = true
        status = "Downloading voice model…"
        await TTSEngine.shared.preload(lang: lang, voiceId: store.settings.piperVoiceByLang[lang.rawValue]) { msg in
            status = msg
        }
        if VoiceCatalog.hasPlus(lang) {
            status = "Ready: neural TTS"
        } else if let id = VoiceCatalog.resolve(lang, preferred: store.settings.piperVoiceByLang[lang.rawValue]) {
            status = "Ready: \(id)"
        } else if VoiceCatalog.hasMms(lang) {
            status = "Ready: MMS-TTS"
        }
        busy = false
    }
}
