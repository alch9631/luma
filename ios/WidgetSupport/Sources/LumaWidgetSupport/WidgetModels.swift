import Foundation

public enum WidgetAppearance: String, CaseIterable, Sendable {
    case system, light, dark

    public func isDark(systemIsDark: Bool) -> Bool {
        self == .dark || (self == .system && systemIsDark)
    }
}

public enum WidgetLightSource: String, Codable, Sendable { case local, google }

public struct WidgetLight: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var source: WidgetLightSource
    public var name: String
    public var room: String
    public var on: Bool?
    public var available: Bool
    public var lastCommand: String?
    public var key: String { "\(source.rawValue):\(id)" }

    // Google reports command acknowledgement, never live power state. Use its
    // last accepted request only to choose the next explicit, idempotent action.
    public var nextPowerOn: Bool {
        if source == .google { return lastCommand != "On requested" }
        return on != true
    }

    public init(id: String, source: WidgetLightSource = .local, name: String, room: String,
                on: Bool? = nil, available: Bool = true, lastCommand: String? = nil) {
        self.id = id; self.source = source; self.name = name; self.room = room
        self.on = source == .google ? nil : on; self.available = available; self.lastCommand = lastCommand
    }

    public var isValid: Bool {
        id.range(of: #"^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$"#, options: .regularExpression) != nil
            && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && name.count <= 120 && room.count <= 80
    }
}

public enum WidgetIssue: String, Codable, Sendable {
    case connect, reconnect, offline, unavailable, unconfirmed
    public var message: String {
        switch self {
        case .connect: return "Open Luma to connect"
        case .reconnect: return "Reconnect in Luma"
        case .offline: return "Home connection unavailable"
        case .unavailable: return "Light unavailable"
        case .unconfirmed: return "Command not confirmed"
        }
    }
}

// Only this non-secret projection is handed to WidgetKit and its timeline cache.
public struct WidgetSnapshot: Sendable {
    public var lights: [WidgetLight]
    public var updatedAt: Date?
    public var issue: WidgetIssue?
    public init(lights: [WidgetLight] = [], updatedAt: Date? = nil, issue: WidgetIssue? = .connect) {
        self.lights = lights; self.updatedAt = updatedAt; self.issue = issue
    }
}

// Stored exclusively in the shared, device-only Keychain access group.
public struct WidgetHome: Codable, Sendable {
    public var connectionID: String
    public var origin: String
    public var sessionToken: String?
    public var sessionExpiresAt: Date?
    public var lights: [WidgetLight]
    public var updatedAt: Date?
    public var issue: WidgetIssue?
    public init(connectionID: String = UUID().uuidString, origin: String,
                sessionToken: String? = nil, sessionExpiresAt: Date? = nil,
                lights: [WidgetLight] = [], updatedAt: Date? = nil, issue: WidgetIssue? = .connect) {
        self.connectionID = connectionID; self.origin = origin
        self.sessionToken = sessionToken; self.sessionExpiresAt = sessionExpiresAt
        self.lights = lights; self.updatedAt = updatedAt; self.issue = issue
    }
    public var snapshot: WidgetSnapshot { WidgetSnapshot(lights: lights, updatedAt: updatedAt, issue: issue) }
}

public struct BridgeAddress: Sendable {
    public let origin: String
    public let isTailscale: Bool
    public init(_ input: String) throws {
        guard let parts = URLComponents(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = parts.scheme?.lowercased(), let host = parts.host?.lowercased(),
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.path.isEmpty || parts.path == "/",
              parts.port == nil || (1...65535).contains(parts.port!) else { throw WidgetClientError.invalidAddress }
        let octets = host.split(separator: ".", omittingEmptySubsequences: false)
        let values = octets.compactMap { Int($0) }
        let privateIP = octets.count == 4 && values.count == 4
            && zip(octets, values).allSatisfy { String($0.1) == String($0.0) && (0...255).contains($0.1) }
            && (values[0] == 10 || values[0] == 172 && (16...31).contains(values[1])
                || values[0] == 192 && values[1] == 168)
        isTailscale = scheme == "https"
            && host.range(of: #"^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$"#, options: .regularExpression) != nil
        guard isTailscale || privateIP && ["http", "https"].contains(scheme) else {
            throw WidgetClientError.invalidAddress
        }
        var clean = URLComponents()
        clean.scheme = scheme; clean.host = host; clean.port = parts.port
        guard let normalized = clean.url?.absoluteString else { throw WidgetClientError.invalidAddress }
        origin = normalized
    }

    public func url(for path: String) throws -> URL {
        guard path.range(of: #"^[a-zA-Z0-9][a-zA-Z0-9/%_.-]*$"#, options: .regularExpression) != nil,
              path.components(separatedBy: "/").allSatisfy({ part in
                  guard let decoded = part.removingPercentEncoding else { return false }
                  return decoded != "." && decoded != ".." && decoded.rangeOfCharacter(from: CharacterSet(charactersIn: "/\\?#")) == nil
              }),
              let result = URL(string: origin + "/api/local/" + path) else { throw WidgetClientError.invalidAddress }
        return result
    }
}

public enum WidgetClientError: Error { case invalidAddress, invalidResponse, unauthorized, changedConnection, unavailable }
