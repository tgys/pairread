import SwiftUI
import UniformTypeIdentifiers

struct LibraryView: View {
    @EnvironmentObject private var store: LibraryStore
    var onOpen: (BookMeta) -> Void

    @State private var showImporter = false
    @State private var showUpload = true
    @State private var parsing = false
    @State private var importError: String?
    @State private var draft: ParsedBookDraft?
    @State private var pendingDelete: BookMeta?

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.background
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        header
                        hero
                        if showUpload {
                            UploadPanel(
                                nativeLang: store.settings.nativeLang,
                                learningLang: store.settings.learningLang,
                                draft: draft,
                                busy: parsing,
                                error: importError,
                                onPick: { showImporter = true },
                                onDraftClear: { draft = nil },
                                onImported: { book in
                                    draft = nil
                                    showUpload = false
                                    onOpen(book)
                                },
                                onClose: store.books.isEmpty ? nil : { showUpload = false }
                            )
                        }
                        VoiceSettingsView(focusLang: store.settings.learningLang)
                        shelf
                        Text("Pairread mirrors DuoReader-style bilingual reading for files you upload. Translations use free public APIs and are cached locally.")
                            .font(.footnote)
                            .foregroundStyle(Theme.paper.opacity(0.55))
                            .padding(.bottom, 28)
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 8)
                }
            }
            .navigationBarHidden(true)
            .fileImporter(
                isPresented: $showImporter,
                allowedContentTypes: Self.bookTypes,
                allowsMultipleSelection: false
            ) { result in
                switch result {
                case .success(let urls):
                    if let url = urls.first { Task { await importFile(url) } }
                case .failure(let error):
                    importError = error.localizedDescription
                    showUpload = true
                }
            }
            .confirmationDialog(
                pendingDelete.map { "Remove “\($0.title)” from your library?" } ?? "Remove book?",
                isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
                titleVisibility: .visible
            ) {
                Button("Remove", role: .destructive) {
                    if let id = pendingDelete?.id { store.deleteBook(id) }
                    pendingDelete = nil
                }
                Button("Cancel", role: .cancel) { pendingDelete = nil }
            }
            .onReceive(NotificationCenter.default.publisher(for: .pairreadOpenFile)) { note in
                if let url = note.object as? URL {
                    Task { await importFile(url) }
                }
            }
        }
    }

    private var header: some View {
        HStack {
            Text("Pairread")
                .font(.system(size: 22, weight: .semibold, design: .serif))
                .foregroundStyle(Theme.paper)
            Spacer()
            Picker("I speak", selection: nativeBinding) {
                ForEach(Languages.all) { Text($0.name).tag($0.code) }
            }
            .pickerStyle(.menu)
            .tint(Theme.leaf)
            Picker("I learn", selection: learningBinding) {
                ForEach(Languages.all) { Text($0.name).tag($0.code) }
            }
            .pickerStyle(.menu)
            .tint(Theme.leaf)
        }
        .font(.caption)
        .foregroundStyle(Theme.paper.opacity(0.8))
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Pairread")
                .font(.system(size: 40, weight: .bold, design: .serif))
                .foregroundStyle(Theme.paper)
            Text("Read your own books in two languages at once.")
                .font(.title2.weight(.semibold))
                .foregroundStyle(Theme.paper)
            Text("Upload EPUB, PDF, or text. Sentences align as you read — with dictionary lookup, word pairing, and read-aloud. Everything stays on your device.")
                .foregroundStyle(Theme.paper.opacity(0.75))
            Button(parsing ? "Detecting language…" : "Upload a book") {
                importError = nil
                showUpload = true
                showImporter = true
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(parsing)
            if let importError {
                Text(importError).foregroundStyle(Theme.danger)
            }
        }
        .padding(.vertical, 8)
    }

    private var shelf: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Your library")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Theme.paper)
                Spacer()
                if !showUpload {
                    Button("Add book") {
                        showUpload = true
                        showImporter = true
                    }
                    .buttonStyle(PrimaryButtonStyle(small: true))
                    .disabled(parsing)
                }
            }
            if store.books.isEmpty {
                Text("No books yet. Upload an EPUB, PDF, TXT, or Markdown file to start bilingual reading.")
                    .foregroundStyle(Theme.paper.opacity(0.65))
            } else {
                ForEach(store.books) { book in
                    let pct = min(100, Int(round(Double(book.progressIndex + 1) / Double(max(1, book.paragraphCount)) * 100)))
                    VStack(alignment: .leading, spacing: 8) {
                        Button {
                            onOpen(book)
                        } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(book.fileType.rawValue.uppercased())
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(Theme.amber)
                                Text(book.title)
                                    .font(.headline)
                                    .foregroundStyle(Theme.ink)
                                Text("\(Languages.name(book.sourceLang)) → \(Languages.name(book.targetLang))")
                                    .font(.caption)
                                    .foregroundStyle(Theme.inkSoft)
                                Text("\(formatChars(book.charCount)) · \(pct)% read\(book.bookmarkIndexes.isEmpty ? "" : " · \(book.bookmarkIndexes.count) ★")")
                                    .font(.caption)
                                    .foregroundStyle(Theme.inkSoft)
                                GeometryReader { geo in
                                    ZStack(alignment: .leading) {
                                        Capsule().fill(Theme.paperDeep)
                                        Capsule().fill(Theme.mossMid).frame(width: geo.size.width * CGFloat(pct) / 100)
                                    }
                                }
                                .frame(height: 6)
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Theme.paper)
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                        }
                        .buttonStyle(.plain)
                        Button("Remove") { pendingDelete = book }
                            .font(.caption)
                            .foregroundStyle(Theme.danger)
                    }
                }
            }
        }
    }

    private var nativeBinding: Binding<LangCode> {
        Binding(
            get: { store.settings.nativeLang },
            set: {
                var next = store.settings
                next.nativeLang = $0
                store.saveSettings(next)
            }
        )
    }

    private var learningBinding: Binding<LangCode> {
        Binding(
            get: { store.settings.learningLang },
            set: {
                var next = store.settings
                next.learningLang = $0
                store.saveSettings(next)
            }
        )
    }

    private func formatChars(_ n: Int) -> String {
        if n >= 1_000_000 { return String(format: "%.1fM chars", Double(n) / 1_000_000) }
        if n >= 1000 { return "\(Int(round(Double(n) / 1000)))k chars" }
        return "\(n) chars"
    }

    private func importFile(_ url: URL) async {
        let name = url.lastPathComponent.lowercased()
        guard name.hasSuffix(".epub") || name.hasSuffix(".pdf") || name.hasSuffix(".txt") || name.hasSuffix(".md") else {
            importError = "Supported formats: EPUB, PDF, TXT, Markdown."
            showUpload = true
            return
        }
        parsing = true
        importError = nil
        showUpload = true
        do {
            draft = try await Task.detached(priority: .userInitiated) {
                try BookParser.parse(url: url)
            }.value
        } catch {
            importError = error.localizedDescription
        }
        parsing = false
    }

    static var bookTypes: [UTType] {
        var types: [UTType] = [.pdf, .plainText, .utf8PlainText, .text]
        if let epub = UTType(filenameExtension: "epub") { types.append(epub) }
        if let md = UTType(filenameExtension: "md") { types.append(md) }
        types.append(.data)
        return types
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    var small = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(small ? .subheadline.weight(.semibold) : .headline)
            .padding(.horizontal, small ? 12 : 18)
            .padding(.vertical, small ? 8 : 12)
            .background(Theme.amber.opacity(configuration.isPressed ? 0.75 : 1))
            .foregroundStyle(Theme.ink)
            .clipShape(Capsule())
    }
}

struct GhostButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Theme.paper.opacity(configuration.isPressed ? 0.12 : 0.08))
            .foregroundStyle(Theme.paper)
            .clipShape(Capsule())
    }
}
