import SwiftUI
import UIKit

enum LumaPalette {
    enum Role {
        case background, surface, selectedSurface, accent, foreground, secondary

        var values: (light: UInt32, dark: UInt32) {
            switch self {
            case .background: return (0xfafafa, 0x000000)
            case .surface: return (0xededed, 0x0d120e)
            case .selectedSurface: return (0xdbdbdb, 0x17241a)
            case .accent: return (0x335b34, 0xb8dfa8)
            case .foreground: return (0x191e19, 0xf2f5f0)
            case .secondary: return (0x526051, 0xaebcad)
            }
        }

        func uiColor(dark: Bool) -> UIColor {
            let rgb = dark ? values.dark : values.light
            return UIColor(red: CGFloat((rgb >> 16) & 255) / 255,
                           green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        }
    }

    static let background = adaptive(.background)
    static let surface = adaptive(.surface)
    static let selectedSurface = adaptive(.selectedSurface)
    static let accent = adaptive(.accent)
    static let foreground = adaptive(.foreground)

    static func color(_ role: Role, dark: Bool) -> Color {
        Color(uiColor: role.uiColor(dark: dark))
    }

    private static func adaptive(_ role: Role) -> Color {
        Color(uiColor: UIColor { traits in role.uiColor(dark: traits.userInterfaceStyle == .dark) })
    }
}
