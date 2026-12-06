import SwiftUI

enum AppAppearance: String, CaseIterable {
    case system = "System"
    case light = "Light"
    case dark = "Dark"

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

@main
struct GitNoteApp: App {
    @StateObject private var model = AppModel()

    @AppStorage("appearance") private var appearance = AppAppearance.system

    var body: some Scene {
        WindowGroup {
            RootView(appearance: $appearance)
                .environmentObject(model)
                .preferredColorScheme(appearance.colorScheme)
        }
    }
}
