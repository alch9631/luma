import Foundation
import Security

public protocol WidgetHomeStore: AnyObject {
    func current() throws -> WidgetHome?
    @discardableResult func save(_ home: WidgetHome) throws -> Bool
}

public struct BridgeSession: Codable, Sendable {
    public let token: String
    public let expiresAt: Date

    init?(token: String, expiresAt: Date?, now: Date) {
        guard let expiresAt, expiresAt > now,
              token.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil else { return nil }
        self.token = token
        self.expiresAt = expiresAt
    }

    public init?(setCookie: String, url: URL, now: Date = Date()) {
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": setCookie], for: url)
        guard let cookie = cookies.first(where: {
            $0.name == "luma_session" && $0.isHTTPOnly && $0.path == "/" && $0.domain == url.host
                && (!$0.isSecure || url.scheme == "https")
        }) else { return nil }
        self.init(token: cookie.value, expiresAt: cookie.expiresDate, now: now)
    }
}

public final class KeychainWidgetStore: WidgetHomeStore, BridgeSessionStore, @unchecked Sendable {
    private let group: String
    private let service = "com.almohab.luma.widgets"
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(accessGroup: String) { group = accessGroup }

    public static func configured(bundle: Bundle = .main) throws -> KeychainWidgetStore {
        guard let group = bundle.object(forInfoDictionaryKey: "LumaWidgetKeychainAccessGroup") as? String,
              !group.contains("$"), group.hasSuffix(".com.almohab.luma.widgets") else {
            throw WidgetClientError.invalidResponse
        }
        return KeychainWidgetStore(accessGroup: group)
    }

    private func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
         kSecAttrAccount as String: account, kSecAttrAccessGroup as String: group,
         kSecAttrSynchronizable as String: false]
    }
    private func read(_ account: String) throws -> Data? {
        var attributes = query(account)
        attributes[kSecReturnData as String] = true
        attributes[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw WidgetClientError.unauthorized }
        return data
    }
    private func write(_ account: String, _ data: Data) throws {
        let attributes = query(account)
        let updates: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let status = SecItemUpdate(attributes as CFDictionary, updates as CFDictionary)
        if status == errSecItemNotFound {
            var item = attributes
            updates.forEach { item[$0.key] = $0.value }
            guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw WidgetClientError.unauthorized }
        } else if status != errSecSuccess { throw WidgetClientError.unauthorized }
    }
    // Keep this preference separate from inventory so a widget refresh cannot overwrite it.
    public func appearance() throws -> WidgetAppearance {
        try read("appearance").flatMap { String(data: $0, encoding: .utf8) }
            .flatMap(WidgetAppearance.init(rawValue:)) ?? .system
    }

    @discardableResult public func setAppearance(_ appearance: WidgetAppearance) throws -> Bool {
        guard try self.appearance() != appearance else { return false }
        try write("appearance", Data(appearance.rawValue.utf8))
        return true
    }

    private func currentID() throws -> String? {
        try read("current").flatMap { String(data: $0, encoding: .utf8) }
    }
    public func current() throws -> WidgetHome? {
        guard let id = try currentID(), let data = try read("home." + id) else { return nil }
        let home = try decoder.decode(WidgetHome.self, from: data)
        return home.connectionID == id ? home : nil
    }
    public func bridgeSession(for address: BridgeAddress) throws -> BridgeSession? {
        let now = Date()
        if let data = try read("bridge-session." + address.origin) {
            let session = try decoder.decode(BridgeSession.self, from: data)
            return BridgeSession(token: session.token, expiresAt: session.expiresAt, now: now)
        }
        // Upgrade from the pairing session already saved by build 11 for widgets.
        guard let home = try current(), home.origin == address.origin, let token = home.sessionToken,
              let session = BridgeSession(token: token, expiresAt: home.sessionExpiresAt, now: now) else { return nil }
        var item = query("bridge-session." + address.origin)
        item[kSecValueData as String] = try encoder.encode(session)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecDuplicateItem { return try bridgeSession(for: address) }
        guard status == errSecSuccess else { throw WidgetClientError.unauthorized }
        return session
    }
    public func saveBridgeSession(_ session: BridgeSession, for address: BridgeAddress) throws {
        try write("bridge-session." + address.origin, encoder.encode(session))
    }
    // Only the app changes the current-home pointer. In-flight extension work can
    // update its old record, but can never switch the widget back to an old home.
    @discardableResult public func configure(origin: String) throws -> WidgetHome {
        let address = origin == directWiFiOrigin ? directWiFiOrigin : try BridgeAddress(origin).origin
        if let existing = try current() {
            if existing.origin == address { return existing }
            if existing.origin != directWiFiOrigin { _ = try bridgeSession(for: BridgeAddress(existing.origin)) }
        }
        let previous = try currentID()
        let home = WidgetHome(origin: address)
        try write("home." + home.connectionID, encoder.encode(home))
        try write("current", Data(home.connectionID.utf8))
        if let previous { SecItemDelete(query("home." + previous) as CFDictionary) }
        return home
    }
    @discardableResult public func save(_ home: WidgetHome) throws -> Bool {
        guard try currentID() == home.connectionID else { return false }
        try write("home." + home.connectionID, encoder.encode(home))
        return true
    }
    public func clear() throws {
        let id = try currentID()
        let status = SecItemDelete(query("current") as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw WidgetClientError.unauthorized }
        if let id { SecItemDelete(query("home." + id) as CFDictionary) }
    }
}
