import SwiftUI

struct WordPopoverView: View {
    var lookup: WordLookup
    var store: LibraryStore
    var onClose: () -> Void
    @State private var result: DictionaryResult?
    @State private var error: String?

    var body: some View {
        ZStack {
            Color.black.opacity(0.35).ignoresSafeArea().onTapGesture(perform: onClose)
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text(result?.word ?? lookup.word).font(.headline)
                    if let phonetic = result?.phonetic {
                        Text(phonetic).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("×", action: onClose)
                }
                if result == nil && error == nil {
                    Text("Looking up…").foregroundStyle(.secondary)
                }
                if let error { Text(error).foregroundStyle(Theme.danger) }
                if let translation = result?.translation {
                    Text(translation).font(.body.weight(.semibold))
                }
                ForEach(Array((result?.meanings ?? []).enumerated()), id: \.offset) { _, meaning in
                    VStack(alignment: .leading, spacing: 4) {
                        if meaning.partOfSpeech != "translation" && !meaning.partOfSpeech.isEmpty {
                            Text(meaning.partOfSpeech).italic().foregroundStyle(.secondary)
                        }
                        ForEach(meaning.definitions, id: \.self) { def in
                            Text("• \(def)")
                        }
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: 340, alignment: .leading)
            .background(Theme.paper)
            .foregroundStyle(Theme.ink)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .padding()
        }
        .task {
            result = await DictionaryService.lookup(
                word: lookup.word,
                source: lookup.sourceLang,
                target: lookup.targetLang,
                context: lookup.context,
                store: store
            )
        }
    }
}

struct IpaGuideView: View {
    var symbols: [String]
    var emptyHint: String
    @State private var playing: String?

    var body: some View {
        if symbols.isEmpty {
            Text(emptyHint).foregroundStyle(Theme.paper.opacity(0.65))
        } else {
            VStack(alignment: .leading, spacing: 10) {
                Text("Symbols used in this page’s pronunciations. Tap play to hear each sound.")
                    .font(.footnote)
                    .foregroundStyle(Theme.paper.opacity(0.7))
                ForEach(symbols, id: \.self) { symbol in
                    let info = IpaCatalog.describe(symbol)
                    HStack(alignment: .top, spacing: 12) {
                        Text(info.symbol)
                            .font(.title)
                            .foregroundStyle(Theme.leaf)
                            .frame(width: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(info.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.paper)
                            Text(info.tip).font(.caption).foregroundStyle(Theme.paper.opacity(0.7))
                            Text("Example: \(info.example)").font(.caption).italic().foregroundStyle(Theme.paper.opacity(0.7))
                        }
                        Spacer()
                        Button(playing == symbol ? "…" : "▶") {
                            playing = symbol
                            Task {
                                await IpaPhonemePlayer.play(symbol: symbol, lang: info.exampleLang)
                                if playing == symbol { playing = nil }
                            }
                        }
                        .foregroundStyle(Theme.amber)
                    }
                    .padding(10)
                    .background(Theme.paper.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
        }
    }
}

struct IpaSymbolSheet: View {
    var symbol: String
    var onClose: () -> Void
    @State private var playing = false

    var body: some View {
        let info = IpaCatalog.describe(symbol)
        ZStack {
            Color.black.opacity(0.35).ignoresSafeArea().onTapGesture(perform: onClose)
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text(info.symbol).font(.largeTitle).foregroundStyle(Theme.moss)
                    Spacer()
                    Button("×", action: onClose)
                }
                Text(info.name).font(.headline)
                Text(info.tip)
                Text("Example: \(info.example)").italic()
                Button(playing ? "Playing…" : "▶ Play sound") {
                    playing = true
                    Task {
                        await IpaPhonemePlayer.play(symbol: symbol, lang: info.exampleLang)
                        playing = false
                    }
                }
                .buttonStyle(PrimaryButtonStyle(small: true))
            }
            .padding(16)
            .frame(maxWidth: 340, alignment: .leading)
            .background(Theme.paper)
            .foregroundStyle(Theme.ink)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .padding()
        }
    }
}
