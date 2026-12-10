import SwiftUI
import UIKit
import XCTest
@testable import DJPlaylistMobile

final class ThemeTests: XCTestCase {
    func testBundledPlexFontsRegister() {
        Theme.registerFonts()
        for family in [Theme.Family.sans, .mono] {
            for weight in [Font.Weight.regular, .medium, .semibold] {
                let name = family.postScriptName(weight: weight)
                XCTAssertNotNil(UIFont(name: name, size: 12), "\(name) is not bundled")
            }
        }
    }

    func testMonoPaletteFollowsAppearance() {
        func hex(_ color: Color, _ style: UIUserInterfaceStyle) -> [Int] {
            let resolved = UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0
            resolved.getRed(&r, green: &g, blue: &b, alpha: nil)
            return [Int(r * 255), Int(g * 255), Int(b * 255)]
        }
        XCTAssertEqual(hex(Theme.ground, .light), [255, 255, 255])
        XCTAssertEqual(hex(Theme.ground, .dark), [0, 0, 0])
        XCTAssertEqual(hex(Theme.shadow, .dark), [0x6B, 0x6B, 0x6B])
        XCTAssertEqual(hex(Theme.Status.genre.border, .light), [0x4D, 0x4D, 0x4D])
    }

    func testBaseSizesScaleFromSystemStyles() {
        XCTAssertEqual(Theme.baseSize(of: .body), 17)
        XCTAssertEqual(Theme.baseSize(of: .caption2), 11)
    }
}
