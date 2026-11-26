import Foundation

public let directWiFiOrigin = "luma-local://wifi"

public enum LANError: LocalizedError {
    case wifi, permission, timeout, invalidDevice, invalidResponse, authentication, unsupported, unconfirmed, storage
    public var errorDescription: String? {
        switch self {
        case .wifi: return "Connect your iPhone to the same home Wi-Fi as your lights."
        case .permission: return "Allow Luma in Settings → Privacy & Security → Local Network, then scan again."
        case .timeout: return "The light did not respond. Check its power and home Wi-Fi."
        case .invalidDevice: return "Scan your home Wi-Fi again before controlling this light."
        case .invalidResponse: return "The light returned an invalid response."
        case .authentication: return "The bulb could not verify its device key. Check the key and protocol."
        case .unsupported: return "This device does not expose a supported light."
        case .unconfirmed: return "The light did not confirm the requested setting. Scan to refresh its state."
        case .storage: return "Luma could not save the connection in this iPhone’s Keychain."
        }
    }
}

public struct LANLight: Codable, Sendable {
    public var id: String
    public var name: String
    public var room = "Home"
    public var brand: String
    public var on: Bool
    public var brightness: Int
    public var color: String
    public var temperature: Int
    public var available = true
    public var supportsBrightness = true
    public var supportsColor = true
    public var supportsTemperature = true
    public var minKelvin: Int
    public var maxKelvin: Int
    public var mode: String
    public var deviceInfo: LANDeviceInfo
    public var widget: WidgetLight { WidgetLight(id: id, name: name, room: room, on: on, available: available) }
}

public struct LANDeviceInfo: Codable, Sendable {
    public var ip: String
    public var mac: String
    public var module: String?
    public var firmware: String?
    public var protocolName: String
    public var importedAt: String? = nil
    public var matterObserved: Bool? = nil
    enum CodingKeys: String, CodingKey { case ip, mac, module, firmware, importedAt, matterObserved; case protocolName = "protocol" }
}

// Only this record contains credentials. It stays in the native device-only
// Keychain and is excluded from inventory responses and WidgetKit timelines.
// A separate Device information request can reveal its saved key to the owner.
public struct LANDevice: Codable, Sendable {
    public var id: String
    public var ip: String
    public var mac: String
    public var vendor: String
    public var version: String
    public var name: String
    public var productID: String?
    public var key: String?
    public var minKelvin = 2700
    public var maxKelvin = 6500
    public var light: LANLight?
    public var state: Data?
    public var model: Data?
    public var seenAt = Date()
    public var deviceID: String { String(id.dropFirst(5)) }
    public init(id: String, ip: String, mac: String = "", vendor: String, version: String = "3.3", name: String) {
        self.id = id; self.ip = ip; self.mac = mac; self.vendor = vendor; self.version = version; self.name = name
    }
}

public struct LANPendingDevice: Encodable, Sendable {
    public let id: String
    public let ecosystem = "Tuya"
    public let name: String
    public let ip: String
    public let mac: String
    public let deviceId: String
    public let productId: String?
    public let protocolName: String
    public let port = 6668
    public let status = "needs_key"
    public let source = "lan"
    public let reachable: Bool
    public let lastSeen: String
    enum CodingKeys: String, CodingKey { case id, ecosystem, name, ip, mac, deviceId, productId, port, status, source, reachable, lastSeen; case protocolName = "protocol" }
    init(_ device: LANDevice, reachable: Bool) {
        id = device.id; name = device.name; ip = device.ip; mac = device.mac
        deviceId = device.deviceID; productId = device.productID; protocolName = device.version
        self.reachable = reachable; lastSeen = ISO8601DateFormatter().string(from: device.seenAt)
    }
}

public struct LANDiscoveryStatus: Encodable, Sendable {
    public var networkConnected: Bool
    public var scanning = false
    public var automatic = true
    public var intervalSeconds = 60
    public var lastScanAt: String?
    public var found: [String: Int]
    public var warnings: [String]
}

public struct LANInventory: Encodable, Sendable {
    public var lights: [LANLight]
    public var pendingDevices: [LANPendingDevice]
    public var discovery: LANDiscoveryStatus
}

public struct LANChange: Codable, Sendable {
    public var on: Bool?
    public var brightness: Double?
    public var color: String?
    public var temperature: Double?
    public var mode: String?
    public init(on: Bool? = nil, brightness: Double? = nil, color: String? = nil, temperature: Double? = nil, mode: String? = nil) {
        self.on = on; self.brightness = brightness; self.color = color; self.temperature = temperature; self.mode = mode
    }
    func validate() throws {
        guard on != nil || brightness != nil || color != nil || temperature != nil || mode != nil,
              brightness.map({ $0.isFinite && (1...100).contains($0) }) ?? true,
              temperature.map({ $0.isFinite && (1000...10000).contains($0) }) ?? true,
              color.map({ $0.range(of: "^#[a-fA-F0-9]{6}$", options: .regularExpression) != nil }) ?? true,
              mode.map({ ["color", "temperature"].contains($0) }) ?? true else { throw LANError.invalidResponse }
    }
}

func jsonObject(_ data: Data) throws -> [String: Any] {
    guard data.count <= 65536, let value = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw LANError.invalidResponse }
    return value
}

func jsonData(_ value: [String: Any]) throws -> Data { try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) }
func bounded(_ value: Double, _ low: Double, _ high: Double) -> Double { min(high, max(low, value)) }
func normalizedMAC(_ value: String) -> String? {
    let value = value.lowercased().replacingOccurrences(of: ":", with: "").replacingOccurrences(of: "-", with: "")
    return value.range(of: "^[a-f0-9]{12}$", options: .regularExpression) != nil ? value : nil
}
