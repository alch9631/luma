import Foundation

public enum BridgeSessionError: Error {
    case missingSession
    case storage
}

protocol BridgeSessionStore {
    func bridgeSession(for address: BridgeAddress) throws -> BridgeSession?
    func saveBridgeSession(_ session: BridgeSession, for address: BridgeAddress) throws
}

public struct BridgeSessionClient {
    private let store: BridgeSessionStore
    private let transport: WidgetTransport

    public init(store: KeychainWidgetStore, transport: WidgetHTTPTransport) {
        self.init(sessionStore: store, transport: transport)
    }

    init(sessionStore: BridgeSessionStore, transport: WidgetTransport) {
        self.store = sessionStore
        self.transport = transport
    }

    public func send(to address: BridgeAddress, path: String, method: String, timeout: TimeInterval, body: Data?) async throws
        -> (data: Data, response: HTTPURLResponse) {
        let url = try address.url(for: path)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        do {
            if let session = try store.bridgeSession(for: address) {
                request.setValue("luma_session=" + session.token, forHTTPHeaderField: "Cookie")
            }
        } catch { throw BridgeSessionError.storage }
        let (data, response) = try await transport.send(request)
        if path == "pair", method == "POST", (200..<300).contains(response.statusCode),
           let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], json["paired"] as? Bool == true {
            guard let cookie = response.value(forHTTPHeaderField: "Set-Cookie"),
                  let session = BridgeSession(setCookie: cookie, url: url) else { throw BridgeSessionError.missingSession }
            do { try store.saveBridgeSession(session, for: address) }
            catch { throw BridgeSessionError.storage }
        }
        return (data, response)
    }
}
