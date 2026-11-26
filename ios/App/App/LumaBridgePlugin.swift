import Capacitor
import Foundation
import LumaWidgetSupport

@objc(LumaBridgePlugin)
public class LumaBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LumaBridgePlugin"
    public let jsName = "LumaBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise)
    ]
    private let transport = WidgetHTTPTransport(resourceTimeout: 60)

    @objc func request(_ call: CAPPluginCall) {
        guard let origin = call.getString("origin"), let path = call.getString("path"),
              let method = call.getString("method"), ["GET", "PATCH", "POST", "DELETE"].contains(method),
              let timeout = call.getDouble("timeout"), (1...55000).contains(timeout),
              let address = try? BridgeAddress(origin), (try? address.url(for: path)) != nil else {
            call.reject("Invalid bridge request."); return
        }
        let body: Data?
        do { body = try call.getObject("data").map { try JSONSerialization.data(withJSONObject: $0) } }
        catch { call.reject("Invalid bridge request body."); return }

        Task {
            do {
                let store = try KeychainWidgetStore.configured()
                let client = BridgeSessionClient(store: store, transport: transport)
                let (data, response) = try await client.send(to: address, path: path, method: method, timeout: timeout / 1000, body: body)
                let contentType = response.value(forHTTPHeaderField: "Content-Type") ?? ""
                let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
                // The HttpOnly session stays in native code and out of response headers exposed to JavaScript.
                call.resolve(["status": response.statusCode, "contentType": contentType, "data": json.map { $0 as Any } ?? NSNull()])
            } catch BridgeSessionError.missingSession {
                call.reject("The home server did not provide a reusable pairing session.", "SESSION_STORAGE")
            } catch BridgeSessionError.storage {
                call.reject("Luma could not access the pairing session in this iPhone’s Keychain.", "SESSION_STORAGE")
            } catch {
                call.reject("Could not reach your home server.")
            }
        }
    }
}
