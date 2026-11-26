import Foundation
import Security

protocol LANDeviceStore {
    func load() throws -> [LANDevice]
    func save(_ device: LANDevice) throws
}

final class KeychainLANDeviceStore: LANDeviceStore {
    let group: String
    init(group: String) { self.group = group }
    func query(_ id: String? = nil) -> [String: Any] {
        var value: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                   kSecAttrService as String: "com.almohab.luma.direct-lights",
                                   kSecAttrAccessGroup as String: group, kSecAttrSynchronizable as String: false]
        if let id { value[kSecAttrAccount as String] = id }; return value
    }
    func load() throws -> [LANDevice] {
        var attributes = query(); attributes[kSecReturnData as String] = true; attributes[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let records = result as? [Data] else { throw LANError.storage }
        return try records.map { try JSONDecoder().decode(LANDevice.self, from: $0) }
    }
    func save(_ device: LANDevice) throws {
        let attributes = query(device.id)
        let values: [String: Any] = [kSecValueData as String: try JSONEncoder().encode(device),
                                   kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        let status = SecItemUpdate(attributes as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(attributes.merging(values) { _, new in new } as CFDictionary, nil) == errSecSuccess else { throw LANError.storage }
        } else if status != errSecSuccess { throw LANError.storage }
    }
}

public struct LANAuthorization: Decodable {
    public var name: String
    public var localKey: String
    public var ip: String
    public var version: String
    public var minKelvin: Int
    public var maxKelvin: Int
    enum CodingKeys: String, CodingKey { case name, localKey, ip, minKelvin, maxKelvin; case version = "protocol" }
}

public final class DirectLights: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.almohab.luma.direct-lights", qos: .userInitiated)
    private let inventoryQueue = DispatchQueue(label: "com.almohab.luma.direct-inventory", qos: .utility)
    private var deviceQueues: [String: DispatchQueue] = [:]
    private let store: LANDeviceStore
    private let transport: LANDirectTransport
    private var devices: [String: LANDevice] = [:]
    private var loaded = false
    private var lastScan: Date?
    private var warnings: [String] = []
    init(store: LANDeviceStore, transport: LANDirectTransport = NativeLampTransport()) { self.store = store; self.transport = transport }
    public static func configured(bundle: Bundle = .main) throws -> DirectLights {
        guard let group = bundle.object(forInfoDictionaryKey: "LumaWidgetKeychainAccessGroup") as? String,
              !group.contains("$"), group.hasSuffix(".com.almohab.luma.widgets") else { throw LANError.storage }
        return DirectLights(store: KeychainLANDeviceStore(group: group))
    }
    public func setTuyaSessionsActive(_ active: Bool) {
        (transport as? NativeLampTransport)?.setTuyaSessionsActive(active)
    }
    private func run<T>(on target: DispatchQueue, _ task: @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in target.async {
            do { continuation.resume(returning: try task()) } catch { continuation.resume(throwing: error) }
        } }
    }
    private func load() throws {
        guard !loaded else { return }
        for var device in try store.load() {
            device.light?.available = false; devices[device.id] = device
        }
        loaded = true
    }
    // An explicit Device information request may reveal a saved key. Routine
    // inventory, widget timelines, and discovery responses never include it.
    public func savedDeviceKey(id: String) async throws -> String? {
        try await run(on: queue) {
            try self.load()
            guard let device = self.devices[id], device.vendor == "Tuya" else { return nil }
            return device.key
        }
    }
    public func savedInventory() async throws -> LANInventory {
        try await run(on: queue) {
            try self.load()
            return self.snapshot(subnet: nil)
        }
    }
    // Called on the state queue. Transport work for one lamp is ordered independently of other lamps.
    private func deviceQueue(_ id: String) -> DispatchQueue {
        if let existing = deviceQueues[id] { return existing }
        let deviceQueue = DispatchQueue(label: "com.almohab.luma.direct-device", qos: .userInitiated)
        deviceQueues[id] = deviceQueue
        return deviceQueue
    }

    private func runForDevice<T>(_ id: String, _ task: @escaping () throws -> T) async throws -> T {
        let target = try await run(on: queue) {
            try self.load()
            guard self.devices[id] != nil else { throw LANError.invalidDevice }
            return self.deviceQueue(id)
        }
        return try await run(on: target, task)
    }

    private func save(_ device: LANDevice) throws {
        try queue.sync {
            try store.save(device)
            devices[device.id] = device
        }
    }

    public func inventory(discover: Bool = false, allowDiscovery: Bool = true) async throws -> LANInventory {
        try await run(on: inventoryQueue) {
            try self.queue.sync { try self.load() }
            let subnet: LANSubnet
            do { subnet = try self.transport.network() }
            catch LANError.wifi {
                return self.queue.sync {
                    self.lastScan = nil
                    return self.snapshot(subnet: nil)
                }
            }
            let shouldScan = self.queue.sync {
                let interval: TimeInterval = self.devices.isEmpty ? 8 : 60
                return allowDiscovery && (discover || (self.lastScan?.timeIntervalSinceNow ?? -.infinity) < -interval)
            }
            var discovered: [String: LANDevice] = [:]
            if shouldScan {
                var warnings: [String]
                do {
                    let result = try self.transport.discover(on: subnet)
                    for device in result.devices { discovered[device.id] = device }
                    warnings = result.warnings
                } catch {
                    warnings = [error.localizedDescription]
                }
                self.queue.sync { self.lastScan = Date(); self.warnings = warnings }
            }
            let jobs = self.queue.sync {
                Set(self.devices.keys).union(discovered.keys).map { id in
                    (id: id, candidate: discovered[id], queue: self.deviceQueue(id))
                }
            }
            let lock = NSLock()
            var saveError: Error?
            let workers = min(8, jobs.count)
            DispatchQueue.concurrentPerform(iterations: workers) { worker in
                for index in stride(from: worker, to: jobs.count, by: workers) {
                    let job = jobs[index]
                    do {
                        try job.queue.sync { try self.refresh(id: job.id, discovered: job.candidate, on: subnet) }
                    } catch {
                        lock.lock()
                        if saveError == nil { saveError = error }
                        lock.unlock()
                    }
                }
            }
            if let saveError { throw saveError }
            return self.queue.sync { self.snapshot(subnet: subnet) }
        }
    }

    // Runs on the lamp's queue so a refresh can neither race a command nor overwrite a new key.
    private func refresh(id: String, discovered: LANDevice?, on subnet: LANSubnet) throws {
        let previous = queue.sync { devices[id] }
        guard var candidate = discovered ?? previous else { return }
        if let previous, discovered != nil {
            candidate.name = previous.name
            candidate.key = previous.key
            candidate.minKelvin = previous.minKelvin
            candidate.maxKelvin = previous.maxKelvin
            candidate.model = previous.model ?? candidate.model
            candidate.light = previous.light ?? candidate.light
        }
        guard candidate.vendor == "WiZ" || candidate.key != nil else {
            try save(candidate)
            return
        }
        func verify(_ device: LANDevice) -> LANDevice? {
            guard subnet.contains(device.ip) else { return nil }
            return try? transport.read(device, on: subnet)
        }
        var verified = verify(candidate)
        if verified == nil, let previous, previous.ip != candidate.ip || previous.version != candidate.version {
            verified = verify(previous)
        }
        var device = verified ?? previous ?? candidate
        if verified == nil { device.light?.available = false; device.state = nil }
        try save(device)
    }
    private func snapshot(subnet: LANSubnet?) -> LANInventory {
        let all = devices.values.sorted { $0.id < $1.id }
        let lights = all.compactMap(\.light).map { light in
            var light = light
            if subnet == nil { light.available = false }
            return light
        }
        return LANInventory(lights: lights,
                            pendingDevices: all.filter { $0.vendor == "Tuya" && $0.key == nil }.map { LANPendingDevice($0, reachable: subnet?.contains($0.ip) == true && $0.seenAt.timeIntervalSinceNow > -90) },
                            discovery: LANDiscoveryStatus(networkConnected: subnet != nil,
                                                          intervalSeconds: devices.isEmpty ? 8 : 60,
                                                          lastScanAt: lastScan.map { ISO8601DateFormatter().string(from: $0) },
                                                          found: ["wiz": all.filter { $0.vendor == "WiZ" }.count, "tuya": all.filter { $0.vendor == "Tuya" }.count], warnings: warnings))
    }
    public func update(id: String, change: LANChange) async throws -> LANLight {
        try await runForDevice(id) {
            try change.validate()
            let subnet = try self.transport.network()
            guard var device = self.queue.sync(execute: { self.devices[id] }), subnet.contains(device.ip), device.vendor == "WiZ" || device.key != nil else { throw LANError.invalidDevice }
            do {
                device = try self.transport.write(device, change: change, on: subnet)
                guard let light = device.light, light.available else { throw LANError.unconfirmed }
                try self.save(device)
                return light
            } catch LANError.unconfirmed {
                throw LANError.unconfirmed
            } catch {
                device.light?.available = false
                device.state = nil
                self.queue.sync {
                    self.devices[id] = device
                    try? self.store.save(device)
                }
                throw error
            }
        }
    }
    public func authorize(id: String, input: LANAuthorization) async throws -> LANInventory {
        try await runForDevice(id) {
            let subnet = try self.transport.network()
            guard var device = self.queue.sync(execute: { self.devices[id] }), device.vendor == "Tuya", subnet.contains(input.ip),
                  input.localKey.range(of: "^[\\x20-\\x7e]{16}$", options: .regularExpression) != nil,
                  input.localKey != device.productID,
                  ["3.1", "3.2", "3.3", "3.4", "3.5"].contains(input.version),
                  input.minKelvin >= 1000, input.maxKelvin <= 10000, input.minKelvin < input.maxKelvin else { throw LANError.authentication }
            device.ip = input.ip; device.version = input.version; device.key = input.localKey
            device.name = String(input.name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(45))
            if device.name.isEmpty { device.name = "Tuya light" }
            device.minKelvin = input.minKelvin; device.maxKelvin = input.maxKelvin
            device = try self.transport.read(device, on: subnet)
            guard device.light?.available == true else { throw LANError.authentication }
            try self.save(device)
            return self.queue.sync { self.snapshot(subnet: subnet) }
        }
    }
}
