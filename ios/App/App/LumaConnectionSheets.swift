import SwiftUI
import UIKit

struct LumaSheetResponse: Decodable {
    let connection, address, protocolVersion, key: String?
    let hasLocalKey, canReplaceKey: Bool?
    let warnings: [String]?
}

struct LumaSheetError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

enum LumaHaptics {
    static func selection() { UISelectionFeedbackGenerator().selectionChanged() }
    static func impact() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
}

struct LumaConnectionSheet: View {
    @ObservedObject var store: LumaDashboardStore
    @Environment(\.dismiss) private var dismiss
    @State private var scanning = false
    @State private var warnings: [String] = []
    @State private var scanError: String?

    private var options: LumaDashboardContent.ConnectionOptions { store.content.connectionOptions }

    var body: some View {
        LumaNavigation {
            Form {
                if options.directAvailable {
                    Section {
                        if let count = options.connectedLights {
                            LabeledContentFallback("Connected lights", value: String(count))
                        }
                        if let scanError { Text(scanError).foregroundStyle(.red) }
                        ForEach(warnings, id: \.self) { Text($0).foregroundStyle(.secondary) }
                        Button(action: scan) {
                            if scanning { ProgressView().accessibilityLabel("Scanning your Wi-Fi") }
                            else { Label("Scan for lights", systemImage: "dot.radiowaves.left.and.right") }
                        }
                        .disabled(scanning || (options.directSelected && store.content.scanning))
                        if options.directSelected && store.content.pending > 0 {
                            Button {
                                store.send("pending")
                                dismiss()
                            } label: {
                                Label("Lights to connect (\(store.content.pending))", systemImage: "lightbulb")
                            }
                        }
                    } header: {
                        if !options.directSelected { Text("Home Wi-Fi") }
                    } footer: {
                        Text("Join the same Wi-Fi as your lights and allow Local Network access. WiZ requires local communication. Tuya and Fitop lights need a device key.")
                    }
                }
                Section {
                    NavigationLink {
                        LumaHomeServerForm(store: store) { dismiss() }
                    } label: {
                        LabeledContentFallback("Home server", value: options.serverConnected ? "Connected" : "")
                    }
                    if !options.directAvailable && store.content.status != "connected" {
                        Button("Try demo") {
                            store.send("demo")
                            dismiss()
                        }
                    }
                }
            }
            .navigationTitle(options.directSelected ? "Home Wi-Fi" : "Connections")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(LumaPalette.accent)
    }

    private func scan() {
        scanning = true
        warnings = []
        scanError = nil
        store.request("scan-direct") { result in
            scanning = false
            switch result {
            case .success(let response):
                warnings = response.warnings ?? []
                if warnings.isEmpty { LumaHaptics.success() }
            case .failure(let error): scanError = error.message
            }
        }
    }
}

private struct LumaHomeServerForm: View {
    @ObservedObject var store: LumaDashboardStore
    let onConnected: () -> Void
    @State private var address = ""
    @State private var code = ""
    @State private var loading = true
    @State private var working = false
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                TextField("Home server address", text: $address)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                TextField("Pairing code", text: $code)
                    .keyboardType(.numberPad)
                    .onChange(of: code) { value in
                        code = String(value.filter { $0.isASCII && $0.isNumber }.prefix(8))
                    }
            } footer: {
                Text("Enter the full address from the Luma panel, including its port. Generate a pairing code in the panel if this iPhone is new.")
            }
            .disabled(loading || working)
            Section {
                Button("Connect home server", action: connect)
                    .disabled(loading || working || address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (!code.isEmpty && code.count != 8))
                if loading || working { ProgressView().accessibilityLabel(loading ? "Loading address" : "Connecting to home server") }
                if let error { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Home server")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            guard loading else { return }
            store.request("server-settings") { result in
                loading = false
                switch result {
                case .success(let response): address = response.address ?? ""
                case .failure(let failure): error = failure.message
                }
            }
        }
    }

    private func connect() {
        working = true
        error = nil
        let pairingCode = code
        code = ""
        store.request("connect-server", fields: ["address": address, "code": pairingCode]) { result in
            working = false
            switch result {
            case .success:
                LumaHaptics.success()
                onConnected()
            case .failure(let failure): error = failure.message
            }
        }
    }
}

struct LumaDeviceDetails: View {
    @ObservedObject var store: LumaDashboardStore
    let id: String
    let close: () -> Void
    @State private var visible = false
    @State private var details: LumaSheetResponse?
    @State private var detailsError: String?
    @State private var savedKey: String?
    @State private var keyStatus = ""
    @State private var replacing = false
    @State private var newKey = ""
    @State private var replacementName = ""
    @State private var replacementAddress = ""
    @State private var replacementProtocol = ""
    @State private var minKelvin = ""
    @State private var maxKelvin = ""
    @State private var keyBusy = false
    @State private var editing = false
    @State private var name = ""
    @State private var room = ""
    @State private var editError: String?
    @State private var saving = false

    private var light: LumaDashboardContent.Light? { store.content.lights.first { $0.id == id } }

    var body: some View {
        Form {
            if let light {
                Section {
                    if let details {
                        LabeledContentFallback("Connection", value: details.connection ?? "Unknown")
                        LabeledContentFallback("Address", value: details.address ?? "Unknown")
                        LabeledContentFallback("Device ID", value: id.replacingOccurrences(of: "^(tuya|wiz)\\.", with: "", options: .regularExpression))
                    } else if let detailsError {
                        Text(detailsError).foregroundStyle(.red)
                    } else {
                        ProgressView().accessibilityLabel("Loading device details")
                    }
                } header: {
                    Text("\(light.name) · \(light.room)")
                }
                if details?.hasLocalKey == true { keySection }
                Section {
                    if editing {
                        TextField("Light name", text: $name)
                        TextField("Room", text: $room)
                        if let editError { Text(editError).foregroundStyle(.red) }
                        Button("Save details", action: saveDetails)
                            .disabled(saving || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || room.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        Button("Cancel") { editing = false }.disabled(saving)
                    } else {
                        Button("Edit details") {
                            name = light.name
                            room = light.room
                            editError = nil
                            editing = true
                        }
                    }
                }
            } else {
                Text("Light unavailable")
            }
        }
        .navigationTitle("Device details")
        .navigationBarTitleDisplayMode(.inline)
        .tint(LumaPalette.accent)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done", action: close) } }
        .onAppear {
            visible = true
            detailsError = nil
            store.request("device-details", id: id) { result in
                guard visible else { return }
                switch result {
                case .success(let response):
                    details = response
                    if response.hasLocalKey == true { loadKey() }
                case .failure(let error): detailsError = error.message
                }
            }
        }
        .onDisappear {
            visible = false
            savedKey = nil
            newKey = ""
        }
    }

    private var keySection: some View {
        Section("Local device key") {
            if let savedKey {
                Text(savedKey).font(.system(.body, design: .monospaced)).textSelection(.enabled).privacySensitive()
                Button("Copy key") {
                    UIPasteboard.general.setItems([["public.utf8-plain-text": savedKey]], options: [.localOnly: true])
                    keyStatus = "Copied"
                    LumaHaptics.success()
                }
            }
            if !keyStatus.isEmpty { Text(keyStatus).font(.footnote).foregroundStyle(.secondary) }
            if details?.canReplaceKey == true, let light, let details {
                if replacing {
                    Group {
                        TextField("Bulb name", text: $replacementName)
                        SecureField("16-character device key", text: $newKey)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        DisclosureGroup("Connection details") {
                            TextField("Bulb IP address", text: $replacementAddress).keyboardType(.numbersAndPunctuation)
                            Picker("Tuya protocol", selection: $replacementProtocol) {
                                ForEach(["3.1", "3.2", "3.3", "3.4", "3.5"], id: \.self) { Text($0).tag($0) }
                            }
                            TextField("Warmest white (K)", text: $minKelvin).keyboardType(.numberPad)
                            TextField("Coolest white (K)", text: $maxKelvin).keyboardType(.numberPad)
                        }
                        Button("Verify and replace key", action: replaceKey).disabled(newKey.utf8.count != 16)
                        Button("Cancel") { newKey = ""; replacing = false }
                    }
                    .disabled(keyBusy)
                } else {
                    Button("Replace device key") {
                        replacementName = light.name
                        replacementAddress = details.address ?? ""
                        replacementProtocol = details.protocolVersion ?? ""
                        minKelvin = String(light.minKelvin)
                        maxKelvin = String(light.maxKelvin)
                        replacing = true
                    }
                }
            }
        }
    }

    private func loadKey() {
        keyStatus = "Reading saved key…"
        store.request("read-device-key", id: id) { result in
            guard visible else { return }
            switch result {
            case .success(let response):
                savedKey = response.key
                keyStatus = response.key == nil ? "No key saved on this iPhone." : ""
            case .failure(let error): keyStatus = error.message
            }
        }
    }

    private func replaceKey() {
        keyBusy = true
        keyStatus = "Verifying device key…"
        store.request("replace-device-key", id: id, fields: [
            "key": newKey, "name": replacementName, "ip": replacementAddress,
            "protocol": replacementProtocol, "minKelvin": minKelvin, "maxKelvin": maxKelvin
        ]) { result in
            keyBusy = false
            switch result {
            case .success:
                newKey = ""
                replacing = false
                LumaHaptics.success()
                if visible { loadKey() }
            case .failure(let error): keyStatus = error.message
            }
        }
    }

    private func saveDetails() {
        saving = true
        editError = nil
        store.request("rename-device", id: id, fields: ["name": name, "room": room]) { result in
            saving = false
            switch result {
            case .success:
                editing = false
                LumaHaptics.success()
            case .failure(let error): editError = error.message
            }
        }
    }
}

private struct LabeledContentFallback: View {
    let label, value: String

    init(_ label: String, value: String) {
        self.label = label
        self.value = value
    }

    var body: some View {
        if #available(iOS 16.0, *) {
            LabeledContent(label, value: value)
        } else {
            HStack {
                Text(label)
                Spacer()
                Text(value).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
        }
    }
}
