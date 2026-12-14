import CoreText
import SwiftUI
import UIKit

/// The one place the app's colours, fonts and radii are defined.
///
/// Colours are the Mono palette from `my-collection-search/src/app/palettes/mono.ts`,
/// resolved against the system appearance. Change values here, not in views.
enum Theme {
    // MARK: Palette

    private struct Pair {
        let light: UInt32
        let dark: UInt32

        var color: Color {
            Color(UIColor { traits in
                UIColor(hex: traits.userInterfaceStyle == .dark ? dark : light)
            })
        }
    }

    static let ground = Pair(light: 0xFFFFFF, dark: 0x000000).color
    static let surface = Pair(light: 0xF2F2F2, dark: 0x141414).color
    static let ink = Pair(light: 0x000000, dark: 0xFFFFFF).color
    static let outline = Pair(light: 0x000000, dark: 0xFFFFFF).color
    static let muted = Pair(light: 0x404040, dark: 0xBFBFBF).color
    static let border = Pair(light: 0x666666, dark: 0x8C8C8C).color
    static let shadow = Pair(light: 0x000000, dark: 0x6B6B6B).color
    /// The system hairline colour, for cover outlines.
    static let separator = Color(UIColor.separator)
    /// The grouped-background fill of a card, softer than `ground`.
    static let card = Pair(light: 0xF2F2F7, dark: 0x1C1C1E).color

    // Accent family
    static let accent = Pair(light: 0x000000, dark: 0xFFFFFF).color
    static let accentForeground = Pair(light: 0x000000, dark: 0xFFFFFF).color
    static let accentSubtle = Pair(light: 0xDCDCDC, dark: 0x2A2A2A).color
    static let accentContrast = Pair(light: 0xFFFFFF, dark: 0x000000).color
    static let accentMuted = Pair(light: 0xC4C4C4, dark: 0x3D3D3D).color
    static let accentEmphasized = Pair(light: 0xA0A0A0, dark: 0x5C5C5C).color
    static let accentBorder = Pair(light: 0x000000, dark: 0xFFFFFF).color

    /// Status colours, told apart by lightness and by their word.
    enum Status: CaseIterable {
        case missing, analysis, genre, success

        var foreground: Color { pair(light: [0x000000, 0x161616, 0x2B2B2B, 0x424242], dark: [0xFFFFFF, 0xE6E6E6, 0xCCCCCC, 0xB3B3B3]) }
        var subtle: Color { pair(light: [0xC8C8C8, 0xD8D8D8, 0xE8E8E8, 0xF4F4F4], dark: [0x2A2A2A, 0x1F1F1F, 0x141414, 0x000000]) }
        var border: Color { pair(light: [0x000000, 0x333333, 0x4D4D4D, 0x666666], dark: [0xFFFFFF, 0xCCCCCC, 0xA6A6A6, 0x8C8C8C]) }

        private func pair(light: [UInt32], dark: [UInt32]) -> Color {
            let index = Status.allCases.firstIndex(of: self) ?? 0
            return Pair(light: light[index], dark: dark[index]).color
        }
    }

    // MARK: Radii and strokes

    enum Radius {
        static let card: CGFloat = 16
        static let coverSmall: CGFloat = 8
        static let coverLarge: CGFloat = 16
        static let button: CGFloat = 14
        static let tag: CGFloat = 6
    }

    enum Stroke {
        static let outline: CGFloat = 2
        /// The thin outline on covers.
        static let hairline: CGFloat = 0.5
    }

    // MARK: Fonts

    /// The app font, chosen in Settings › Appearance.
    enum FontChoice: String, CaseIterable, Identifiable {
        case system, rounded, plex

        static let storageKey = SharedSettings.fontChoiceKey

        var id: String { rawValue }

        var label: String {
            switch self {
            case .system: "System"
            case .rounded: "System Rounded"
            case .plex: "IBM Plex"
            }
        }

        /// The choice saved in the shared defaults, System when unset or unknown.
        /// The widgets read the same choice; IBM Plex falls back to the system font
        /// there, as the extension does not bundle the font files.
        static func stored(in defaults: UserDefaults = SharedSettings.defaults) -> FontChoice {
            defaults.string(forKey: storageKey).flatMap(FontChoice.init(rawValue:)) ?? .system
        }
    }

    enum Family {
        case sans, mono

        func postScriptName(weight: Font.Weight) -> String {
            let prefix = self == .sans ? "IBMPlexSans" : "IBMPlexMono"
            switch weight {
            case .semibold, .bold, .heavy, .black: return "\(prefix)-SemiBold"
            case .medium: return "\(prefix)-Medium"
            default: return "\(prefix)-Regular"
            }
        }
    }

    /// Point size at the default Dynamic Type setting for each system text style.
    static func baseSize(of style: Font.TextStyle) -> CGFloat {
        switch style {
        case .largeTitle: 34
        case .title: 28
        case .title2: 22
        case .title3: 20
        case .headline: 17
        case .body: 17
        case .callout: 16
        case .subheadline: 15
        case .footnote: 13
        case .caption: 12
        case .caption2: 11
        @unknown default: 17
        }
    }

    static func font(
        _ style: Font.TextStyle,
        weight: Font.Weight = .regular,
        family: Family = .sans,
        choice: FontChoice = .stored()
    ) -> Font {
        switch choice {
        case .plex:
            return .custom(family.postScriptName(weight: weight), size: baseSize(of: style), relativeTo: style)
        case .system:
            return .system(style, design: family == .mono ? .monospaced : .default, weight: weight)
        case .rounded:
            return .system(style, design: family == .mono ? .monospaced : .rounded, weight: weight)
        }
    }

    /// Registers the bundled IBM Plex files. Call once at launch.
    static func registerFonts(in bundle: Bundle = .main) {
        guard let root = bundle.resourceURL,
              let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) else { return }
        for case let url as URL in files where url.pathExtension == "ttf" && url.lastPathComponent.hasPrefix("IBMPlex") {
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}

extension Font {
    /// Body text in the chosen font; both scale with Dynamic Type.
    static func gn(_ style: Font.TextStyle, weight: Font.Weight = .regular) -> Font {
        Theme.font(style, weight: weight)
    }

    static func gnMono(_ style: Font.TextStyle, weight: Font.Weight = .medium) -> Font {
        Theme.font(style, weight: weight, family: .mono)
    }
}
