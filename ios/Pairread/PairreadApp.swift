import SwiftUI

@main
struct PairreadApp: App {
    @StateObject private var store = LibraryStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .preferredColorScheme(.dark)
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var store: LibraryStore
    @State private var openBook: BookMeta?

    var body: some View {
        Group {
            if let book = openBook, let content = store.content(for: book.id) {
                ReaderView(
                    book: book,
                    content: content,
                    onBookChange: { openBook = $0 },
                    onBack: {
                        openBook = nil
                        store.load()
                    }
                )
            } else {
                LibraryView { book in
                    openBook = book
                }
            }
        }
        .onOpenURL { url in
            NotificationCenter.default.post(name: .pairreadOpenFile, object: url)
        }
    }
}

extension Notification.Name {
    static let pairreadOpenFile = Notification.Name("pairreadOpenFile")
}
