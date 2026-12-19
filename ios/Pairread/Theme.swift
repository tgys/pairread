import SwiftUI

enum Theme {
    static let ink = Color(red: 18 / 255, green: 36 / 255, blue: 31 / 255)
    static let inkSoft = Color(red: 42 / 255, green: 67 / 255, blue: 59 / 255)
    static let paper = Color(red: 243 / 255, green: 239 / 255, blue: 230 / 255)
    static let paperDeep = Color(red: 231 / 255, green: 224 / 255, blue: 210 / 255)
    static let moss = Color(red: 26 / 255, green: 58 / 255, blue: 50 / 255)
    static let mossMid = Color(red: 47 / 255, green: 92 / 255, blue: 79 / 255)
    static let leaf = Color(red: 124 / 255, green: 184 / 255, blue: 154 / 255)
    static let amber = Color(red: 212 / 255, green: 160 / 255, blue: 90 / 255)
    static let danger = Color(red: 180 / 255, green: 69 / 255, blue: 58 / 255)

    static var background: some View {
        LinearGradient(
            colors: [
                Color(red: 20 / 255, green: 51 / 255, blue: 44 / 255),
                Color(red: 15 / 255, green: 36 / 255, blue: 31 / 255),
                Color(red: 26 / 255, green: 58 / 255, blue: 50 / 255),
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        .ignoresSafeArea()
    }
}
