import Foundation

public protocol WidgetTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

public final class WidgetHTTPTransport: WidgetTransport, @unchecked Sendable {
    private let session: URLSession
    public init(resourceTimeout: TimeInterval = 20) {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil; config.httpShouldSetCookies = false
        config.urlCache = nil; config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 15; config.timeoutIntervalForResource = resourceTimeout
        session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }
    deinit { session.invalidateAndCancel() }
    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw WidgetClientError.invalidResponse }
        return (data, http)
    }
}

private struct LocalLight: Decodable {
    let id: String; let name: String; let room: String; let on: Bool; let available: Bool
    var widget: WidgetLight { WidgetLight(id: id, name: name, room: room, on: on, available: available) }
}
private struct GoogleTarget: Decodable { let id: String; let name: String; let displayName: String }
private struct GoogleInventory: Decodable { let authorized: Bool; let targets: [GoogleTarget] }
private struct Inventory: Decodable { let lights: [LocalLight]; let google: GoogleInventory? }
private struct LightResponse: Decodable { let light: LocalLight }
private struct GoogleResponse: Decodable { let submitted: Bool; let stateKnown: Bool }

public protocol WidgetDirectTransport: Sendable {
    func refreshSavedLights() async throws -> [LANLight]
    func update(id: String, change: LANChange) async throws -> LANLight
}
extension DirectLights: WidgetDirectTransport {
    public func refreshSavedLights() async throws -> [LANLight] {
        let value = try await inventory(allowDiscovery: false)
        guard value.discovery.networkConnected else { throw LANError.wifi }
        return value.lights
    }
}

public actor WidgetBridgeClient {
    private let store: WidgetHomeStore
    private let transport: WidgetTransport
    private let now: @Sendable () -> Date
    private let direct: WidgetDirectTransport?
    public init(store: WidgetHomeStore, transport: WidgetTransport = WidgetHTTPTransport(),
                now: @escaping @Sendable () -> Date = { Date() }, direct: WidgetDirectTransport? = nil) {
        self.store = store; self.transport = transport; self.now = now; self.direct = direct
    }
    public func cached() -> WidgetSnapshot { (try? store.current())?.snapshot ?? WidgetSnapshot() }

    private func request(home: WidgetHome, path: String, body: [String: Any]? = nil, method: String = "GET") throws -> URLRequest {
        let address = try BridgeAddress(home.origin)
        var request = URLRequest(url: try address.url(for: path))
        request.httpMethod = method; request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token = home.sessionToken {
            guard token.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil,
                  let expiry = home.sessionExpiresAt, expiry > now() else { throw WidgetClientError.unauthorized }
            request.setValue("luma_session=" + token, forHTTPHeaderField: "Cookie")
        } else if !address.isTailscale { throw WidgetClientError.unauthorized }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return request
    }
    private func data(for request: URLRequest) async throws -> Data {
        let (data, response) = try await transport.send(request)
        if response.statusCode == 401 || response.statusCode == 403 { throw WidgetClientError.unauthorized }
        guard (200..<300).contains(response.statusCode), data.count <= 512 * 1024,
              response.value(forHTTPHeaderField: "Content-Type")?.lowercased().contains("application/json") == true
        else { throw WidgetClientError.invalidResponse }
        return data
    }
    private func failure(_ error: Error, home original: WidgetHome, command: Bool = false) -> WidgetSnapshot {
        guard var latest = try? store.current(), latest.connectionID == original.connectionID else { return cached() }
        switch error {
        case WidgetClientError.unauthorized: latest.issue = .reconnect
        case WidgetClientError.unavailable: latest.issue = .unavailable
        default: latest.issue = command ? .unconfirmed : .offline
        }
        _ = try? store.save(latest)
        return latest.snapshot
    }
    public func refresh() async -> WidgetSnapshot {
        guard let home = try? store.current() else { return WidgetSnapshot() }
        do {
            if home.origin == directWiFiOrigin {
                let engine = try direct ?? DirectLights.configured()
                let lights = try await engine.refreshSavedLights()
                guard var latest = try store.current(), latest.connectionID == home.connectionID else { return cached() }
                latest.lights = lights.map { light in
                    var value = light.widget
                    if let saved = latest.lights.first(where: { $0.key == value.key }) { value.name = saved.name; value.room = saved.room }
                    return value
                }
                latest.updatedAt = now(); latest.issue = nil
                guard try store.save(latest) else { return cached() }; return latest.snapshot
            }
            let data = try await data(for: request(home: home, path: "lights"))
            let inventory = try JSONDecoder().decode(Inventory.self, from: data)
            guard var latest = try store.current(), latest.connectionID == home.connectionID else { return cached() }
            var lights = inventory.lights.map(\.widget)
            if let google = inventory.google {
                lights += google.targets.map { WidgetLight(id: $0.id, source: .google, name: $0.displayName,
                                                            room: "Google Home", available: google.authorized) }
            }
            latest.lights = Array(lights.filter(\.isValid).prefix(200)).map { light in
                var light = light
                if let saved = latest.lights.first(where: { $0.key == light.key }) {
                    light.name = saved.name; light.room = saved.room; light.lastCommand = saved.lastCommand
                }
                return light
            }
            latest.updatedAt = now()
            // A successful inventory read cannot confirm a timed-out command,
            // particularly for Google lights that never report power state.
            if latest.issue != .unconfirmed { latest.issue = nil }
            guard try store.save(latest) else { return cached() }
            return latest.snapshot
        } catch { return failure(error, home: home) }
    }
    public func setPower(lightKey: String, on: Bool) async -> WidgetSnapshot {
        guard let home = try? store.current() else { return WidgetSnapshot() }
        do {
            guard let light = home.lights.first(where: { $0.key == lightKey }), light.isValid, light.available else {
                throw WidgetClientError.unavailable
            }
            if home.origin == directWiFiOrigin {
                let engine = try direct ?? DirectLights.configured()
                guard try store.current()?.connectionID == home.connectionID else { return cached() }
                let verified = try await engine.update(id: light.id, change: LANChange(on: on))
                guard verified.id == light.id, verified.on == on else { throw WidgetClientError.invalidResponse }
                guard var latest = try store.current(), latest.connectionID == home.connectionID else { return cached() }
                latest.lights = latest.lights.map { value in
                    guard value.key == lightKey else { return value }
                    var value = value; value.on = verified.on; value.available = verified.available; return value
                }
                latest.updatedAt = now(); latest.issue = nil
                guard try store.save(latest) else { return cached() }; return latest.snapshot
            }
            let path = light.source == .google ? "google/lights/\(light.id)/command" : "lights/\(light.id)"
            let body: [String: Any] = light.source == .google ? ["action": on ? "on" : "off"] : ["on": on]
            let command = try request(home: home, path: path, body: body, method: light.source == .google ? "POST" : "PATCH")
            guard try store.current()?.connectionID == home.connectionID else { return cached() }
            let response = try await data(for: command)
            var updated = light
            if light.source == .google {
                let result = try JSONDecoder().decode(GoogleResponse.self, from: response)
                guard result.submitted, !result.stateKnown else { throw WidgetClientError.invalidResponse }
                updated.on = nil; updated.lastCommand = on ? "On requested" : "Off requested"
            } else {
                let result = try JSONDecoder().decode(LightResponse.self, from: response).light
                guard result.id == light.id, result.on == on else { throw WidgetClientError.invalidResponse }
                updated.on = result.on; updated.available = result.available; updated.lastCommand = nil
            }
            guard var latest = try store.current(), latest.connectionID == home.connectionID else { return cached() }
            latest.lights = latest.lights.map { $0.key == updated.key ? updated : $0 }
            latest.updatedAt = now(); latest.issue = nil
            guard try store.save(latest) else { return cached() }
            return latest.snapshot
        } catch { return failure(error, home: home, command: true) }
    }
}
