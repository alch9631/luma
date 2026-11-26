import SwiftUI
import UIKit

struct LumaDashboardContent: Decodable {
    struct Light: Decodable, Identifiable {
        let id, name, room, brand, symbol, color, mode, tint: String
        let on, available, supportsBrightness, supportsColor, supportsTemperature: Bool
        let brightness, temperature, minKelvin, maxKelvin: Int

        var isLit: Bool { on && available }

        var state: String {
            if !available { return "Unavailable" }
            if !on { return "Off" }
            return supportsBrightness ? "\(brightness)%" : "On"
        }
    }

    struct Scene: Decodable, Identifiable {
        let id, name, icon: String
        let active, custom: Bool

        var symbol: String {
            switch icon {
            case "sunset": return "sunset"
            case "sun": return "sun.max"
            case "moon": return "moon.stars"
            case "coffee": return "cup.and.saucer"
            default: return "sparkles"
            }
        }
    }

    struct Notice: Decodable {
        let text: String
        let error: Bool?
    }

    struct ColorPreset: Decodable, Identifiable {
        let name, color: String
        var id: String { color }
    }

    let lights: [Light]
    let scenes: [Scene]
    let colors: [ColorPreset]
    let status, connection, connectionTitle, connectionMessage, appearance: String
    struct ConnectionOptions: Decodable {
        let directAvailable, directSelected, serverConnected, showOnLaunch: Bool
        let connectedLights: Int?
    }

    let connectionOptions: ConnectionOptions
    let pending: Int
    let canControl, busy, batchBusy, widgets, canScan, scanning, google: Bool
    let widgetError: String?
    let warnings: [String]
    let notice: Notice?

    var hasLights: Bool { lights.contains(where: \.available) }
    var rooms: [String] { Array(Set(lights.map(\.room))).sorted { $0.localizedStandardCompare($1) == .orderedAscending } }
}

final class LumaDashboardStore: ObservableObject {
    @Published var content: LumaDashboardContent
    @Published var tab: LumaTab

    let onAction: ([String: Any]) -> Void
    let onTab: (LumaTab) -> Void
    private var requests: [UUID: (Result<LumaSheetResponse, LumaSheetError>) -> Void] = [:]

    init(content: LumaDashboardContent, tab: LumaTab, onAction: @escaping ([String: Any]) -> Void, onTab: @escaping (LumaTab) -> Void) {
        self.content = content
        self.tab = tab
        self.onAction = onAction
        self.onTab = onTab
    }

    func send(_ action: String, id: String? = nil, value: Any? = nil) {
        var event: [String: Any] = ["action": action]
        event["id"] = id
        event["value"] = value
        onAction(event)
    }
    func request(_ action: String, id: String? = nil, fields: [String: String] = [:],
                 completion: @escaping (Result<LumaSheetResponse, LumaSheetError>) -> Void) {
        let requestID = UUID()
        requests[requestID] = completion
        var event: [String: Any] = ["action": action, "requestId": requestID.uuidString, "fields": fields]
        event["id"] = id
        onAction(event)
        DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in
            self?.complete(requestID, result: .failure(LumaSheetError("The operation timed out.")))
        }
    }

    func complete(_ id: UUID, result: Result<LumaSheetResponse, LumaSheetError>) {
        requests.removeValue(forKey: id)?(result)
    }

}

struct LumaDashboard: View {
    @ObservedObject var store: LumaDashboardStore
    @Environment(\.sizeCategory) private var sizeCategory
    @State private var selectedLight: LumaDashboardContent.Light?
    @State private var showConnection = false
    @State private var newScene = false

    private var content: LumaDashboardContent { store.content }
    private var columns: [GridItem] {
        [GridItem(.adaptive(minimum: sizeCategory.isAccessibilityCategory ? 240 : 130), spacing: 12)]
    }

    var body: some View {
        TabView(selection: Binding(get: { store.tab }, set: { tab in
            guard store.tab != tab else { return }
            store.tab = tab
            store.onTab(tab)
        })) {
            LumaNavigation {
                canvas { home }
                    .navigationTitle("Home")
                    .toolbar {
                        ToolbarItem(placement: .navigationBarTrailing) {
                            Button(action: openConnection) {
                                Image(systemName: content.status == "disconnected" ? "wifi.slash" : "wifi")
                            }
                            .accessibilityLabel(content.connectionTitle)
                        }
                    }
            }
            .tabItem { Label("Home", systemImage: "house") }
            .tag(LumaTab.home)

            LumaNavigation {
                canvas { rooms }
                    .navigationTitle("Rooms")
            }
            .tabItem { Label("Rooms", systemImage: "square.grid.2x2") }
            .tag(LumaTab.rooms)

            LumaNavigation {
                canvas { scenes }
                    .navigationTitle("Scenes")
                    .toolbar {
                        ToolbarItem(placement: .navigationBarTrailing) {
                            Button { newScene = true } label: { Image(systemName: "plus") }
                                .accessibilityLabel("New scene")
                                .disabled(!content.canControl || !content.hasLights || content.busy)
                        }
                    }
            }
            .tabItem { Label("Scenes", systemImage: "sparkles") }
            .tag(LumaTab.scenes)

            LumaNavigation {
                settings.navigationTitle("Settings")
            }
            .tabItem { Label("Settings", systemImage: "gearshape") }
            .tag(LumaTab.settings)
        }
        .tint(Color(uiColor: .label))
        .background(LumaPalette.background.ignoresSafeArea())
        .safeAreaInset(edge: .top, spacing: 0) {
            if let notice = content.notice {
                Label(notice.text, systemImage: notice.error == true ? "exclamationmark.circle" : "checkmark")
                    .font(.footnote)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity)
                    .background(.regularMaterial)
                    .accessibilityAddTraits(.updatesFrequently)
            }
        }
        .sheet(item: $selectedLight) { light in
            LumaLightSheet(store: store, id: light.id)
        }
        .sheet(isPresented: $showConnection, onDismiss: { store.send("connection-closed") }) {
            LumaConnectionSheet(store: store)
        }
        .onAppear { if content.connectionOptions.showOnLaunch { openConnection() } }
        .onChange(of: content.connectionOptions.showOnLaunch) { requested in
            if requested { openConnection() }
        }
        .sheet(isPresented: $newScene) { LumaNewSceneSheet(store: store) }
    }

    private func openConnection() {
        guard !showConnection else { return }
        showConnection = true
        store.send("connection-opened")
    }

    private func canvas<Content: View>(@ViewBuilder _ body: () -> Content) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22, content: body)
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 24)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
        }
        .background(LumaPalette.background)
    }

    private var home: some View {
        Group {
            if content.lights.isEmpty {
                emptyState(content.status == "connecting" ? "Connecting…" : "No lights yet", symbol: "lightbulb", detail: content.connectionMessage)
                if content.status != "connecting" {
                    Button(action: openConnection) {
                        Text("Connect lights").foregroundStyle(Color(uiColor: .systemBackground))
                    }
                    .modifier(LumaGlassButton(prominent: true))
                }
            } else {
                overview(content.lights)
                VStack(alignment: .leading, spacing: 10) {
                    Text("Lights").font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
                    lightGrid(content.lights, showRoom: true)
                }
            }

            if content.pending > 0 {
                Button { store.send("pending") } label: {
                    Label("\(content.pending) ready to connect", systemImage: "plus")
                }
                .modifier(LumaGlassButton())
            }
            if content.google {
                Button("Google Home") { store.send("google") }
                    .modifier(LumaGlassButton())
            }
        }
    }

    private func overview(_ lights: [LumaDashboardContent.Light], room: String? = nil) -> some View {
        let count = lights.filter(\.isLit).count
        let turnOn = room == nil ? count == 0 : lights.contains { $0.available && !$0.on }
        return VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(room == nil ? content.connection : "Room controls")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Text("\(count) on")
                        .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                        .accessibilityLabel("\(count) of \(lights.count) lights on")
                }
                Spacer(minLength: 0)
                Button(turnOn ? "All on" : "All off") {
                    LumaHaptics.impact()
                    store.send("power", id: room, value: turnOn ? 1 : 0)
                }
                    .modifier(LumaGlassButton())
                    .disabled(!content.canControl || content.busy || !lights.contains(where: \.available))
            }
            if !content.canControl {
                Text(content.connectionMessage).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(18)
        .background(LumaPalette.surface, in: RoundedRectangle(cornerRadius: 24))
    }

    private func lightGrid(_ lights: [LumaDashboardContent.Light], showRoom: Bool) -> some View {
        LazyVGrid(columns: columns, spacing: 12) {
            ForEach(lights) { light in
                LumaLightTile(light: light, showRoom: showRoom,
                              canControl: store.content.canControl && !store.content.batchBusy,
                              onDetails: { selectedLight = light },
                              onPower: { store.send("toggle", id: light.id) },
                              onBrightness: { store.send("brightness", id: light.id, value: $0) })
            }
        }
    }

    private var rooms: some View {
        Group {
            if content.rooms.isEmpty {
                emptyState("No rooms yet", symbol: "square.grid.2x2", detail: "Connected lights appear in their rooms.")
            } else {
                LazyVGrid(columns: columns, spacing: 12) {
                    ForEach(content.rooms, id: \.self) { room in
                        NavigationLink {
                            LumaRoomContent(store: store, room: room) { lights in
                                canvas {
                                    overview(lights, room: room)
                                    lightGrid(lights, showRoom: false)
                                }
                                .navigationTitle(room)
                            }
                        } label: {
                            let lights = content.lights.filter { $0.room == room }
                            tileTitle(room, subtitle: "\(lights.filter(\.isLit).count) on", symbol: "square.grid.2x2")
                                .lumaTileSurface()
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private var scenes: some View {
        LazyVGrid(columns: columns, spacing: 12) {
            ForEach(content.scenes) { scene in
                Button { store.send("apply-scene", id: scene.id) } label: {
                    tileTitle(scene.name, subtitle: scene.active ? "Active" : nil, symbol: scene.active ? "checkmark.circle" : scene.symbol)
                        .lumaTileSurface(selected: scene.active)
                }
                .buttonStyle(.plain)
                .disabled(!content.canControl || !content.hasLights || content.busy)
                .accessibilityAddTraits(scene.active ? .isSelected : [])
                .contextMenu {
                    if scene.custom {
                        Button { store.send("delete-scene", id: scene.id) } label: {
                            Label("Delete scene", systemImage: "trash")
                        }
                    }
                }
            }
        }
    }

    private var settings: some View {
        Form {
            Section("Display") {
                Picker("Appearance", selection: Binding(get: { content.appearance }, set: { store.send("appearance", value: $0) })) {
                    Text("System").tag("system")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                }
                .pickerStyle(.segmented)
                .accessibilityLabel("Appearance")
            }
            .listRowBackground(LumaPalette.surface)
            Section("Home") {
                Button(action: openConnection) { Label(content.connectionTitle, systemImage: "wifi") }
                if content.canScan {
                    Button { store.send("scan") } label: { Label(content.scanning ? "Scanning…" : "Scan for lights", systemImage: "radar") }
                        .disabled(content.scanning)
                }
                if content.pending > 0 {
                    Button { store.send("pending") } label: { Label("Lights to connect", systemImage: "plus.circle") }
                }
                if content.google {
                    Button { store.send("google") } label: { Label("Google Home", systemImage: "house") }
                }
                ForEach(content.warnings, id: \.self) { Text($0).font(.footnote).foregroundStyle(.secondary) }
            }
            .listRowBackground(LumaPalette.surface)
            if content.widgets {
                Section("Home Screen") {
                    Button { store.send("widgets") } label: { Label("Widgets", systemImage: "square.grid.2x2") }
                    if let error = content.widgetError { Text(error).font(.footnote).foregroundStyle(.secondary) }
                }
                .listRowBackground(LumaPalette.surface)
            }
        }
        .lumaFormBackground()
    }

    private func emptyState(_ title: String, symbol: String, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Image(systemName: symbol).font(.title).foregroundStyle(.secondary).accessibilityHidden(true)
            Text(title).font(.title2.weight(.semibold))
            Text(detail).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
    }
}

private struct LumaRoomContent<Content: View>: View {
    @ObservedObject var store: LumaDashboardStore
    let room: String
    let content: ([LumaDashboardContent.Light]) -> Content

    var body: some View {
        content(store.content.lights.filter { $0.room == room })
    }
}

private struct LumaLightTile: View {
    let light: LumaDashboardContent.Light
    let showRoom, canControl: Bool
    let onDetails, onPower: () -> Void
    let onBrightness: (Int) -> Void

    @State private var preview: Int?

    private var canPower: Bool { canControl && light.available }
    private var canDim: Bool { canPower && light.supportsBrightness }
    private var value: Int { light.isLit ? (light.supportsBrightness ? light.brightness : 100) : 0 }
    private var level: Int { min(100, max(0, preview ?? value)) }
    private var tint: Color { light.isLit ? lumaColor(light.tint) : LumaPalette.accent }
    private var status: String { preview.map { "\($0)%" } ?? light.state }

    var body: some View {
        VStack(alignment: .center, spacing: 8) {
            if canDim {
                pill.accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: commit(min(100, value + 5))
                    case .decrement: if value > 1 { commit(max(1, value - 5)) }
                    @unknown default: break
                    }
                }
            } else {
                pill.accessibilityAddTraits(.isButton)
            }
            VStack(spacing: 2) {
                Text(light.name).font(.headline)
                Text(showRoom && light.available ? "\(light.room) · \(status)" : status)
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity)
        .onChange(of: canDim) { if !$0 { preview = nil } }
    }

    private var pill: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(LumaPalette.selectedSurface)
                Rectangle()
                    .fill(LinearGradient(colors: [tint.opacity(0.87), tint], startPoint: .leading, endPoint: .trailing))
                    .frame(width: geometry.size.width * CGFloat(level) / 100)
                Image(systemName: light.supportsBrightness ? "sun.max.fill" : "lightbulb")
                    .font(.system(size: min(35, geometry.size.width * 0.18), weight: .medium))
                    .foregroundStyle(.white)
                    .blendMode(.difference)
                    .padding(.leading, geometry.size.width * 0.14)
            }
            .clipShape(Capsule())
            .compositingGroup()
            .overlay { Capsule().strokeBorder(Color.primary.opacity(0.10), lineWidth: 1) }
            .overlay {
                LumaPillTouch(canDim: canDim, onTap: toggle, onHold: openDetails,
                              onPreview: { preview = $0 }, onCommit: commit)
                    .accessibilityHidden(true)
            }
        }
        .aspectRatio(2.2, contentMode: .fit)
        .opacity(light.available ? 1 : 0.55)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(light.name)
        .accessibilityValue(status)
        .accessibilityHint(canPower ? "Activate to turn \(light.on ? "off" : "on")" : "Options are available")
        .accessibilityAction { toggle() }
        .accessibilityAction(named: Text("Options"), openDetails)
    }

    private func toggle() {
        guard canPower else { return }
        LumaHaptics.impact()
        onPower()
    }

    private func openDetails() {
        LumaHaptics.selection()
        onDetails()
    }

    private func commit(_ next: Int) {
        preview = nil
        guard canDim, next != value else { return }
        LumaHaptics.selection()
        onBrightness(next)
    }
}

private struct LumaPillTouch: UIViewRepresentable {
    let canDim: Bool
    let onTap, onHold: () -> Void
    let onPreview: (Int?) -> Void
    let onCommit: (Int) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UIView {
        let touchView = UIView()
        let handler = context.coordinator
        let pan = UIPanGestureRecognizer(target: handler, action: #selector(Coordinator.pan(_:)))
        pan.maximumNumberOfTouches = 1
        pan.delegate = handler
        let hold = UILongPressGestureRecognizer(target: handler, action: #selector(Coordinator.hold(_:)))
        let tap = UITapGestureRecognizer(target: handler, action: #selector(Coordinator.tap(_:)))
        tap.require(toFail: pan)
        tap.require(toFail: hold)
        touchView.addGestureRecognizer(pan)
        touchView.addGestureRecognizer(hold)
        touchView.addGestureRecognizer(tap)
        return touchView
    }

    func updateUIView(_ view: UIView, context: Context) {
        context.coordinator.input = self
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var input: LumaPillTouch

        init(_ input: LumaPillTouch) { self.input = input }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard input.canDim, let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
            let translation = pan.translation(in: pan.view)
            let movement = translation == .zero ? pan.velocity(in: pan.view) : translation
            return abs(movement.x) > abs(movement.y)
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            guard let scrollView = other.view as? UIScrollView else { return false }
            return other === scrollView.panGestureRecognizer
        }

        @objc func tap(_ recognizer: UITapGestureRecognizer) {
            input.onTap()
        }

        @objc func hold(_ recognizer: UILongPressGestureRecognizer) {
            if recognizer.state == .began { input.onHold() }
        }

        @objc func pan(_ recognizer: UIPanGestureRecognizer) {
            switch recognizer.state {
            case .began, .changed:
                input.onPreview(value(at: recognizer))
            case .ended:
                if let level = value(at: recognizer) { input.onCommit(level) }
                else { input.onPreview(nil) }
            case .cancelled, .failed:
                input.onPreview(nil)
            default: break
            }
        }

        private func value(at recognizer: UIGestureRecognizer) -> Int? {
            guard input.canDim, let view = recognizer.view, view.bounds.width > 0 else { return nil }
            let position = recognizer.location(in: view).x / view.bounds.width
            let fraction = view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? 1 - position : position
            return max(1, min(100, Int((100 * fraction).rounded())))
        }
    }
}

private struct LumaLightSheet: View {
    @ObservedObject var store: LumaDashboardStore
    @Environment(\.dismiss) private var dismiss
    @State private var customColor: Color?
    let id: String

    var body: some View {
        LumaNavigation {
            Group {
                if let light = store.content.lights.first(where: { $0.id == id }) {
                    let disabled = !store.content.canControl || store.content.batchBusy || !light.available
                    Form {
                        if light.supportsColor {
                            Section("Bulb color") {
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 8)], spacing: 8) {
                                    ForEach(store.content.colors) { preset in
                                        let selected = light.mode == "color" && light.color == preset.color
                                        Button {
                                            LumaHaptics.selection()
                                            customColor = nil
                                            store.send("color", id: id, value: preset.color)
                                        } label: {
                                            Circle()
                                                .fill(lumaColor(preset.color))
                                                .overlay(Circle().strokeBorder(Color(uiColor: .label).opacity(0.24)))
                                                .overlay {
                                                    if selected {
                                                        Image(systemName: "checkmark.circle.fill")
                                                            .symbolRenderingMode(.palette)
                                                            .foregroundStyle(.white, .black)
                                                    }
                                                }
                                                .frame(width: 36, height: 36)
                                                .frame(minWidth: 44, minHeight: 44)
                                                .contentShape(Rectangle())
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel(preset.name)
                                        .accessibilityAddTraits(selected ? .isSelected : [])
                                    }
                                }
                                ColorPicker("Custom color", selection: Binding(get: {
                                    customColor ?? lumaColor(light.color)
                                }, set: { color in
                                    customColor = color
                                    if let hex = colorHex(color) { store.send("color", id: id, value: hex) }
                                }), supportsOpacity: false)
                            }
                            .disabled(disabled)
                            .listRowBackground(LumaPalette.surface)
                        }
                        Section(light.room) {
                            Toggle("Power", isOn: Binding(get: { light.on }, set: { _ in LumaHaptics.impact(); store.send("toggle", id: id) }))
                                .tint(Color(uiColor: .label))
                                .disabled(disabled)
                            if !light.available { Text("Unavailable").foregroundStyle(.secondary) }
                            if light.supportsBrightness {
                                LumaValueSlider(title: "Brightness", value: light.brightness, range: 1...100, suffix: "%", disabled: disabled) {
                                    store.send("brightness", id: id, value: $0)
                                }
                            }
                        }
                        .listRowBackground(LumaPalette.surface)
                        if light.supportsTemperature && light.maxKelvin > light.minKelvin {
                            Section("White light") {
                                LumaValueSlider(title: "Temperature", value: light.temperature, range: light.minKelvin...light.maxKelvin, suffix: " K", disabled: disabled) {
                                    store.send("temperature", id: id, value: $0)
                                }
                            }
                            .listRowBackground(LumaPalette.surface)
                        }
                        NavigationLink("Device details") { LumaDeviceDetails(store: store, id: id) { dismiss() } }
                            .listRowBackground(LumaPalette.surface)
                    }
                    .navigationTitle(light.name)
                    .lumaFormBackground()
                } else {
                    Text("Light unavailable").navigationTitle("Light")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(Color(uiColor: .label))
    }

    private func colorHex(_ color: Color) -> String? {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
        let channels = [r, g, b].map { Int((min(max($0, 0), 1) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", channels[0], channels[1], channels[2])
    }
}

private struct LumaNewSceneSheet: View {
    @ObservedObject var store: LumaDashboardStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""

    var body: some View {
        LumaNavigation {
            Form { TextField("Scene name", text: $name).listRowBackground(LumaPalette.surface) }
                .lumaFormBackground()
                .navigationTitle("New scene")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            store.send("save-scene", value: name)
                            dismiss()
                        }
                        .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.content.busy || !store.content.canControl || !store.content.hasLights)
                    }
                }
        }
        .tint(Color(uiColor: .label))
    }
}

private struct LumaValueSlider: View {
    let title: String
    let value: Int
    let range: ClosedRange<Int>
    let suffix: String
    let disabled: Bool
    let onCommit: (Int) -> Void
    @State private var draft: Int?
    @State private var editing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(title)
                Spacer()
                Text("\(draft ?? value)\(suffix)").monospacedDigit().foregroundStyle(.secondary)
            }
            .font(.subheadline)
            .accessibilityHidden(true)
            Slider(value: Binding(
                get: { Double(min(max(draft ?? value, range.lowerBound), range.upperBound)) },
                set: { next in
                    if editing { draft = Int(next) } else { commit(Int(next)) }
                }
            ), in: Double(range.lowerBound)...Double(range.upperBound), step: 1) { active in
                editing = active
                if !active {
                    if let draft { commit(draft) }
                    draft = nil
                }
            }
            .frame(minHeight: 44)
            .accessibilityLabel(title)
            .accessibilityValue("\(draft ?? value)\(suffix)")
            .disabled(disabled)
        }
        .onChange(of: disabled) { disabled in
            if disabled { draft = nil; editing = false }
        }
    }

    private func commit(_ next: Int) {
        guard !disabled, next != value else { return }
        LumaHaptics.selection()
        onCommit(next)
    }
}

struct LumaNavigation<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) { self.content = content() }

    var body: some View {
        if #available(iOS 16.0, *) {
            NavigationStack { content }
        } else {
            NavigationView { content }.navigationViewStyle(.stack)
        }
    }
}

private struct LumaGlassButton: ViewModifier {
    var prominent = false

    @ViewBuilder func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            let button = content.buttonBorderShape(.capsule)
            if prominent { button.buttonStyle(.glassProminent) } else { button.buttonStyle(.glass) }
        } else {
            if prominent { content.buttonStyle(.borderedProminent) } else { content.buttonStyle(.bordered) }
        }
    }
}

private func tileTitle(_ title: String, subtitle: String?, symbol: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Image(systemName: symbol).font(.title2).accessibilityHidden(true)
        Text(title).font(.headline)
        if let subtitle { Text(subtitle).font(.subheadline).foregroundStyle(.secondary) }
    }
    .padding(14)
    .frame(maxWidth: .infinity, minHeight: 100, alignment: .leading)
    .contentShape(Rectangle())
}

private func lumaColor(_ hex: String) -> Color {
    guard let value = UInt32(hex.dropFirst(), radix: 16) else { return .white }
    return Color(red: Double((value >> 16) & 255) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
}

extension View {
    @ViewBuilder func lumaFormBackground() -> some View {
        if #available(iOS 16.0, *) {
            self.scrollContentBackground(.hidden).background(LumaPalette.background.ignoresSafeArea())
        } else {
            self
        }
    }

    fileprivate func lumaTileSurface(selected: Bool = false) -> some View {
        self
            .foregroundStyle(Color(uiColor: .label))
            .background(selected ? LumaPalette.selectedSurface : LumaPalette.surface, in: RoundedRectangle(cornerRadius: 20))
    }
}
