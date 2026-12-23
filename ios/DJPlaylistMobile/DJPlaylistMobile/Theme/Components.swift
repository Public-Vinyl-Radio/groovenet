import SwiftUI

// MARK: Card

private struct CardModifier: ViewModifier {
    var radius: CGFloat = Theme.Radius.card

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .clipShape(shape)
            .background(Theme.card, in: shape)
    }
}

extension View {
    /// A filled grouped-background surface, radius 16: no outline, no shadow.
    func gnCard(radius: CGFloat = Theme.Radius.card) -> some View {
        modifier(CardModifier(radius: radius))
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

    /// Starts the row's separator at the cover's leading edge instead of the text.
    func gnCoverSeparator() -> some View {
        alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
    }

    /// Row styling for lists: ground background, the system hairline separator.
    func gnRow() -> some View {
        self.listRowBackground(Theme.ground)
    }
}

// MARK: Section header and footer

// `gnScreen()` puts the body font in the environment so rows follow the chosen font, and a
// grouped list's header and footer inherit it: at body size and primary colour they read as
// rows. These give them the system's look (small secondary caps, footnote secondary), in the
// chosen font.

/// A grouped list's section header.
struct GNSectionHeader: View {
    let title: String
    init(_ title: String) { self.title = title }

    var body: some View {
        Text(title)
            .font(.gn(.footnote))
            .foregroundStyle(Theme.muted)
            .textCase(.uppercase)
    }
}

/// A grouped list's section footer.
struct GNSectionFooter: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .font(.gn(.footnote))
            .foregroundStyle(Theme.muted)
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
        .overlay(shape.strokeBorder(Theme.separator, lineWidth: Theme.Stroke.hairline))
    }
}

/// The cover outline for artwork a view loads itself.
extension View {
    func gnCover(_ size: CoverSize = .small) -> some View {
        let shape = RoundedRectangle(cornerRadius: size.radius, style: .continuous)
        return self
            .clipShape(shape)
            .overlay(shape.strokeBorder(Theme.separator, lineWidth: Theme.Stroke.hairline))
    }
}

// MARK: Section label

/// An iOS-style section header: title-case semibold, with a trailing "See All" and chevron.
struct GNSectionLabel: View {
    let title: String
    var allAction: (() -> Void)?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(title)
                .font(.gn(.title3, weight: .semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            if let allAction {
                Button(action: allAction) {
                    HStack(spacing: 3) {
                        Text("See All")
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold))
                    }
                    .font(.gn(.subheadline))
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.muted)
            }
        }
    }
}

// MARK: Buttons

private struct GNButtonStyle: ButtonStyle {
    let primary: Bool
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
        configuration.label
            .font(.gn(.subheadline, weight: .semibold))
            .foregroundStyle(primary ? Theme.accentContrast : Theme.ink)
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .background(primary ? Theme.accent : Theme.accentSubtle, in: shape)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.4)
    }
}

extension ButtonStyle where Self == GNPrimaryButtonStyle {
    static var gnPrimary: GNPrimaryButtonStyle { GNPrimaryButtonStyle() }
}

extension ButtonStyle where Self == GNPressButtonStyle {
    /// Text that is a button by tint alone: no underline, fades while pressed.
    static var gnPress: GNPressButtonStyle { GNPressButtonStyle() }
}

struct GNPressButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.5 : 1)
    }
}

extension ButtonStyle where Self == GNCompactButtonStyle {
    /// A small tinted button for a row action.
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

/// Tinted, radius 14, no outline: for an action that sits in a row.
struct GNCompactButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
        configuration.label
            .font(.gn(.caption, weight: .semibold))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(configuration.isPressed ? Theme.accentMuted : Theme.accentSubtle, in: shape)
            .opacity(isEnabled ? 1 : 0.4)
    }
}

// MARK: Tag

/// Small tag, radius 6.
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
            Text(text)
        }
        .font(.gn(.caption2, weight: .semibold))
        .foregroundStyle(status?.foreground ?? Theme.ink)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(status?.subtle ?? Theme.accentSubtle, in: shape)
        .overlay(shape.strokeBorder(status?.border ?? Theme.accentBorder, lineWidth: 1))
    }
}

// MARK: Library ID

/// A library ID: accent colour, set in mono. The app's one mono identity (an
/// identifier read against the sleeve); everything else is the chosen text font.
struct GNLibraryID: View {
    let text: String
    /// Rows use the default; a screen built to find a record on the shelf sets it larger.
    var style: Font.TextStyle = .caption

    var body: some View {
        Text(text)
            .font(.gnMono(style, weight: .semibold))
            .foregroundStyle(Theme.accentForeground)
    }
}

// MARK: Avatar

/// Initial in a ringed circle, used to open Settings.
struct GNAvatar: View {
    let initial: String

    var body: some View {
        Text(initial.prefix(1).uppercased())
            .font(.gn(.subheadline, weight: .semibold))
            .foregroundStyle(Theme.accentContrast)
            .frame(width: 32, height: 32)
            .background(Theme.accent, in: Circle())
    }
}

private extension Font {
    /// Reachable only from `GNLibraryID`, so no other view can set text in mono.
    static func gnMono(_ style: Font.TextStyle, weight: Font.Weight = .medium) -> Font {
        Theme.font(style, weight: weight, family: .mono)
    }
}
