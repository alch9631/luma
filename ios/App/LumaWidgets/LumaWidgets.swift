import AppIntents
import SwiftUI
import WidgetKit
import LumaWidgetSupport

private enum WidgetHomeAccess {
    static var appearance: WidgetAppearance {
        (try? KeychainWidgetStore.configured().appearance()) ?? .system
    }

    static func client() throws -> WidgetBridgeClient {
        WidgetBridgeClient(store: try KeychainWidgetStore.configured())
    }
    static func cached() async -> WidgetSnapshot {
        guard let client = try? client() else { return WidgetSnapshot() }
        return await client.cached()
    }
    static func refreshed() async -> WidgetSnapshot {
        guard let client = try? client() else { return WidgetSnapshot() }
        return await client.refresh()
    }
}

struct LumaLightEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Light"
    static let defaultQuery = LumaLightQuery()
    var id: String
    var name: String
    var room: String
    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(room)", image: .init(systemName: "lightbulb"))
    }
    init(_ light: WidgetLight) { id = light.key; name = light.name; room = light.room }
}
struct LumaLightQuery: EntityStringQuery {
    func suggestedEntities() async throws -> [LumaLightEntity] {
        await WidgetHomeAccess.cached().lights.map(LumaLightEntity.init)
    }
    func entities(for identifiers: [String]) async throws -> [LumaLightEntity] {
        let choices = try await suggestedEntities()
        return identifiers.compactMap { id in choices.first { $0.id == id } }
    }
    func entities(matching string: String) async throws -> [LumaLightEntity] {
        try await suggestedEntities().filter { $0.name.localizedCaseInsensitiveContains(string) || $0.room.localizedCaseInsensitiveContains(string) }
    }
}

struct LightConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Choose a light"
    @Parameter(title: "Light") var light: LumaLightEntity?
}
struct TwoLightsConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Choose two lights"
    @Parameter(title: "First light") var first: LumaLightEntity?
    @Parameter(title: "Second light") var second: LumaLightEntity?
}

struct SetLumaLightPower: AppIntent {
    static let title: LocalizedStringResource = "Set Luma light power"
    static let openAppWhenRun = false
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
    @Parameter(title: "Light") var lightKey: String
    @Parameter(title: "Power") var on: Bool
    init() {}
    init(light: WidgetLight, on: Bool) { lightKey = light.key; self.on = on }
    func perform() async throws -> some IntentResult {
        if let client = try? WidgetHomeAccess.client() { _ = await client.setPower(lightKey: lightKey, on: on) }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

struct LightsEntry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot
    var selected: [String]
    var preview = false
    var appearance = WidgetHomeAccess.appearance
    func lights(limit: Int) -> [WidgetLight] {
        guard !selected.isEmpty else { return Array(snapshot.lights.prefix(limit)) }
        return Array(selected.compactMap { key in snapshot.lights.first { $0.key == key } }.prefix(limit))
    }
    static var placeholder: LightsEntry {
        LightsEntry(date: .now, snapshot: WidgetSnapshot(lights: [
            WidgetLight(id: "preview.desk", name: "Desk lamp", room: "Living room", on: true),
            WidgetLight(id: "preview.bedside", name: "Bedside lamp", room: "Bedroom", on: false),
        ], updatedAt: .now, issue: nil), selected: [], preview: true)
    }
}

struct SingleLightProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LightsEntry { .placeholder }
    func snapshot(for configuration: LightConfiguration, in context: Context) async -> LightsEntry {
        if context.isPreview { return .placeholder }
        return LightsEntry(date: .now, snapshot: await WidgetHomeAccess.cached(), selected: configuration.light.map { [$0.id] } ?? [])
    }
    func timeline(for configuration: LightConfiguration, in context: Context) async -> Timeline<LightsEntry> {
        let entry = LightsEntry(date: .now, snapshot: await WidgetHomeAccess.refreshed(), selected: configuration.light.map { [$0.id] } ?? [])
        return Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(15 * 60)))
    }
}
struct TwoLightsProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LightsEntry { .placeholder }
    private func selection(_ configuration: TwoLightsConfiguration, snapshot: WidgetSnapshot) -> [String] {
        guard configuration.first != nil || configuration.second != nil else { return [] }
        let first = configuration.first?.id ?? snapshot.lights.first?.key
        let second = configuration.second?.id ?? snapshot.lights.first(where: { $0.key != first })?.key
        return [first, second].compactMap { $0 }.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }
    func snapshot(for configuration: TwoLightsConfiguration, in context: Context) async -> LightsEntry {
        if context.isPreview { return .placeholder }
        let snapshot = await WidgetHomeAccess.cached()
        return LightsEntry(date: .now, snapshot: snapshot, selected: selection(configuration, snapshot: snapshot))
    }
    func timeline(for configuration: TwoLightsConfiguration, in context: Context) async -> Timeline<LightsEntry> {
        let snapshot = await WidgetHomeAccess.refreshed()
        let entry = LightsEntry(date: .now, snapshot: snapshot, selected: selection(configuration, snapshot: snapshot))
        return Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(15 * 60)))
    }
}

private func stateDescription(_ light: WidgetLight, issue: WidgetIssue?) -> String {
    if !light.available { return "Unavailable" }
    if let issue {
        switch issue {
        case .connect, .reconnect: return "Open Luma"
        case .offline: return "Offline"
        case .unavailable: return "Unavailable"
        case .unconfirmed: return "Not confirmed"
        }
    }
    if light.source == .google { return light.lastCommand ?? "State unavailable" }
    guard let on = light.on else { return "State unavailable" }
    return on ? "On" : "Off"
}

private struct WidgetColors {
    let fullColor: Bool
    let dark: Bool

    func color(_ role: LumaPalette.Role, system: Color) -> Color {
        fullColor ? LumaPalette.color(role, dark: dark) : system
    }
}

private struct LightTile: View {
    let light: WidgetLight
    let colors: WidgetColors
    var issue: WidgetIssue?

    private var active: Bool { light.available && light.on == true }
    var body: some View {
        Button(intent: SetLumaLightPower(light: light, on: light.nextPowerOn)) {
            VStack(alignment: .leading, spacing: 4) {
                Image(systemName: "power")
                    .font(.system(size: 24, weight: .regular))
                    .foregroundStyle(colors.color(active ? .accent : .secondary, system: .secondary))
                    .widgetAccentable(active)
                    .accessibilityHidden(true)
                Spacer(minLength: 8)
                Text(light.name)
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(colors.color(.foreground, system: .primary))
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
                    .privacySensitive()
                Text(stateDescription(light, issue: issue))
                    .font(.system(size: 12))
                    .foregroundStyle(colors.color(.secondary, system: .secondary))
                    .lineLimit(2)
                    .invalidatableContent()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .padding(14)
            .background(colors.color(.surface, system: .clear), in: RoundedRectangle(cornerRadius: 20))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!light.available)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(light.name), \(light.room)")
        .accessibilityValue(issue?.message ?? stateDescription(light, issue: nil))
        .accessibilityHint(light.available ? "Turn \(light.nextPowerOn ? "on" : "off")" : "")
        .invalidatableContent()
    }
}
private struct EmptyWidget: View {
    let colors: WidgetColors
    var issue: WidgetIssue?
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(issue?.message ?? "Choose a light")
                .font(.system(size: 15, weight: .medium)).foregroundStyle(colors.color(.foreground, system: .primary))
            if issue == nil {
                Text("Edit this widget to choose a light.")
                    .font(.system(size: 12)).foregroundStyle(colors.color(.secondary, system: .secondary))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        .padding(18)
    }
}
private struct LumaLightsView: View {
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    let entry: LightsEntry
    let limit: Int

    var body: some View {
        let colors = WidgetColors(fullColor: renderingMode == .fullColor,
                                  dark: entry.appearance.isDark(systemIsDark: systemScheme == .dark))
        let lights = entry.lights(limit: limit)
        Group {
            if lights.isEmpty {
                EmptyWidget(colors: colors, issue: entry.snapshot.issue)
            } else {
                HStack(spacing: 8) {
                    ForEach(lights, id: \.key) { light in
                        LightTile(light: light, colors: colors, issue: entry.snapshot.issue)
                    }
                }
                .padding(8)
            }
        }
        .widgetURL(URL(string: "luma://widgets"))
        .containerBackground(LumaPalette.color(.background, dark: colors.dark), for: .widget)
    }
}

struct LumaLightWidget: Widget {
    let kind = "com.almohab.luma.light"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: LightConfiguration.self, provider: SingleLightProvider()) { LumaLightsView(entry: $0, limit: 1) }
            .configurationDisplayName("Luma Light")
            .description("Tap to turn your light on or off.")
            .containerBackgroundRemovable(true)
            .supportedFamilies([.systemSmall]).contentMarginsDisabled()
    }
}
struct LumaTwoLightsWidget: Widget {
    let kind = "com.almohab.luma.two-lights"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: TwoLightsConfiguration.self, provider: TwoLightsProvider()) { LumaLightsView(entry: $0, limit: 2) }
            .configurationDisplayName("Luma Lights")
            .description("Two lights. Tap either one to turn it on or off.")
            .containerBackgroundRemovable(true)
            .supportedFamilies([.systemMedium]).contentMarginsDisabled()
    }
}
@main struct LumaWidgetsBundle: WidgetBundle {
    var body: some Widget { LumaLightWidget(); LumaTwoLightsWidget() }
}

#Preview(as: .systemSmall) { LumaLightWidget() } timeline: { LightsEntry.placeholder }
#Preview(as: .systemMedium) { LumaTwoLightsWidget() } timeline: { LightsEntry.placeholder }
