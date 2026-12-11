import SwiftUI

// MARK: Card

private struct CardModifier: ViewModifier {
    var radius: CGFloat = Theme.Radius.card
    var shadow: CGFloat = Theme.Stroke.cardShadow

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .clipShape(shape)
            .background(Theme.surface, in: shape)
            .overlay(shape.strokeBorder(Theme.outline, lineWidth: Theme.Stroke.outline))
            .background(
                shape
                    .fill(Theme.shadow)
                    .offset(x: shadow, y: shadow)
            )
            .padding(.trailing, shadow)
            .padding(.bottom, shadow)
    }
}

extension View {
    /// 2px ink outline and a hard 6px offset shadow, radius 16.
    func gnCard(radius: CGFloat = Theme.Radius.card, shadow: CGFloat = Theme.Stroke.cardShadow) -> some View {
        modifier(CardModifier(radius: radius, shadow: shadow))
    }

    /// Ground background for a screen, hiding the grouped-list backdrop.
    func gnScreen() -> some View {
        self
            .scrollContentBackground(.hidden)
            .background(Theme.ground)
            .tint(Theme.accent)
            .foregroundStyle(Theme.ink)
            .font(.gn(.body))
    }

    /// Row styling for lists: ground background, ink separators.
    func gnRow() -> some View {
        self
            .listRowBackground(Theme.ground)
            .listRowSeparatorTint(Theme.border)
    }
}

// MARK: Cover

enum CoverSize {
    case small, large

    var radius: CGFloat { self == .small ? Theme.Radius.coverSmall : Theme.Radius.coverLarge }
}

/// Album art with the outline, radius 8 when small and 16 when large.
struct GNCover: View {
    let url: URL?
    var size: CoverSize = .small

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size.radius, style: .continuous)
        AsyncImage(url: url) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            ZStack {
                Theme.surface
                Image(systemName: "opticaldisc")
                    .foregroundStyle(Theme.muted)
            }
        }
        .clipShape(shape)
        .overlay(shape.strokeBorder(Theme.outline, lineWidth: Theme.Stroke.outline))
    }
}

/// The cover outline for artwork a view loads itself.
extension View {
    func gnCover(_ size: CoverSize = .small) -> some View {
        let shape = RoundedRectangle(cornerRadius: size.radius, style: .continuous)
        return self
            .clipShape(shape)
            .overlay(shape.strokeBorder(Theme.outline, lineWidth: Theme.Stroke.outline))
    }
}

// MARK: Section label

/// Ink-filled mono label with a 2px rule and an optional "All ›".
struct GNSectionLabel: View {
    let title: String
    var allAction: (() -> Void)?

    var body: some View {
        HStack(spacing: 8) {
            Text(title.uppercased())
                .font(.gnMono(.caption, weight: .semibold))
                .foregroundStyle(Theme.ground)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Theme.ink)
            Rectangle()
                .fill(Theme.outline)
                .frame(height: Theme.Stroke.outline)
            if let allAction {
                Button(action: allAction) {
                    Text("All ›")
                        .font(.gnMono(.caption))
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.ink)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

// MARK: Buttons

private struct GNButtonStyle: ButtonStyle {
    let primary: Bool
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
        let pressed = configuration.isPressed
        configuration.label
            .font(.gnMono(.subheadline, weight: .semibold))
            .foregroundStyle(primary ? Theme.accentContrast : Theme.ink)
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .background(primary ? Theme.accent : Theme.ground, in: shape)
            .overlay(shape.strokeBorder(Theme.outline, lineWidth: Theme.Stroke.outline))
            .background(
                shape
                    .fill(Theme.shadow)
                    .offset(x: pressed ? 0 : Theme.Stroke.buttonShadow, y: pressed ? 0 : Theme.Stroke.buttonShadow)
            )
            .offset(x: pressed ? Theme.Stroke.buttonShadow : 0, y: pressed ? Theme.Stroke.buttonShadow : 0)
            .padding(.trailing, Theme.Stroke.buttonShadow)
            .padding(.bottom, Theme.Stroke.buttonShadow)
            .opacity(isEnabled ? 1 : 0.4)
    }
}

extension ButtonStyle where Self == GNPrimaryButtonStyle {
    static var gnPrimary: GNPrimaryButtonStyle { GNPrimaryButtonStyle() }
}

extension ButtonStyle where Self == GNCompactButtonStyle {
    /// A small outlined button for a row action.
    static var gnCompact: GNCompactButtonStyle { GNCompactButtonStyle() }
}

extension ButtonStyle where Self == GNSecondaryButtonStyle {
    static var gnSecondary: GNSecondaryButtonStyle { GNSecondaryButtonStyle() }
}

struct GNPrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        GNButtonStyle(primary: true).makeBody(configuration: configuration)
    }
}

struct GNSecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        GNButtonStyle(primary: false).makeBody(configuration: configuration)
    }
}

/// Outlined, radius 14, no shadow: for an action that sits in a row.
struct GNCompactButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
        configuration.label
            .font(.gnMono(.caption, weight: .semibold))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(configuration.isPressed ? Theme.accentSubtle : Theme.ground, in: shape)
            .overlay(shape.strokeBorder(Theme.outline, lineWidth: Theme.Stroke.outline))
            .opacity(isEnabled ? 1 : 0.4)
    }
}

// MARK: Tag

/// Mono uppercase tag, radius 6.
struct GNTag: View {
    let text: String
    var status: Theme.Status?
    var systemImage: String?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.tag, style: .continuous)
        HStack(spacing: 4) {
            if let systemImage {
                Image(systemName: systemImage)
            }
            Text(text.uppercased())
        }
        .font(.gnMono(.caption2, weight: .semibold))
        .foregroundStyle(status?.foreground ?? Theme.ink)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(status?.subtle ?? Theme.accentSubtle, in: shape)
        .overlay(shape.strokeBorder(status?.border ?? Theme.accentBorder, lineWidth: 1))
    }
}

// MARK: Library ID

/// A library ID: accent colour, set apart by weight (ink in Mono).
struct GNLibraryID: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.gnMono(.caption, weight: .semibold))
            .foregroundStyle(Theme.accentForeground)
    }
}

// MARK: Avatar

/// Initial in a ringed circle, used to open Settings.
struct GNAvatar: View {
    let initial: String

    var body: some View {
        Text(initial.prefix(1).uppercased())
            .font(.gnMono(.subheadline, weight: .semibold))
            .foregroundStyle(Theme.accentContrast)
            .frame(width: 32, height: 32)
            .background(Theme.accent, in: Circle())
            .overlay(Circle().strokeBorder(Theme.outline, lineWidth: Theme.Stroke.outline))
    }
}
