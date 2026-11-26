import Capacitor
import Foundation
import UIKit
import LumaWidgetSupport

@objc(LumaLANPlugin)
public class LumaLANPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LumaLANPlugin"
    public let jsName = "LumaLAN"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "inventory", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deviceKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "copyKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSessionActive", returnType: CAPPluginReturnPromise)
    ]
    private let engine = Result { try DirectLights.configured() }
    private var directModeActive = false

    public override func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(applicationStateChanged(_:)), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(applicationStateChanged(_:)), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc private func applicationStateChanged(_ notification: Notification) {
        updateSessionActivity(foreground: notification.name == UIApplication.didBecomeActiveNotification)
    }

    private func updateSessionActivity(foreground: Bool) {
        try? engine.get().setTuyaSessionsActive(directModeActive && foreground)
    }

    @objc func setSessionActive(_ call: CAPPluginCall) {
        let active = call.getBool("active") ?? false
        DispatchQueue.main.async {
            self.directModeActive = active
            self.updateSessionActivity(foreground: UIApplication.shared.applicationState != .background)
            call.resolve()
        }
    }
    private func resolve<T: Encodable>(_ value: T, call: CAPPluginCall) throws {
        let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(value))
        guard let value = object as? [String: Any] else { call.reject("The light returned an invalid response."); return }
        call.resolve(value)
    }
    @objc func inventory(_ call: CAPPluginCall) {
        let discover = call.getBool("discover") ?? false
        let savedOnly = call.getBool("savedOnly") ?? false
        let allowDiscovery = call.getBool("allowDiscovery") ?? true
        let engine = self.engine
        Task {
            do {
                let lights = try engine.get()
                let value = try await (savedOnly ? lights.savedInventory() : lights.inventory(discover: discover, allowDiscovery: allowDiscovery))
                try resolve(value, call: call)
            }
            catch { call.reject(error.localizedDescription) }
        }
    }
    @objc func update(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let change = call.getObject("change") else { call.reject("Choose a light and setting."); return }
        let engine = self.engine
        Task {
            do {
                let value = try JSONDecoder().decode(LANChange.self, from: JSONSerialization.data(withJSONObject: change))
                let light = try await engine.get().update(id: id, change: value)
                try resolve(["light": light], call: call)
            } catch LANError.unconfirmed {
                call.reject(LANError.unconfirmed.localizedDescription, "unconfirmed")
            } catch { call.reject(error.localizedDescription) }
        }
    }
    @objc func authorize(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let input = call.getObject("input") else { call.reject("Choose a discovered bulb and its device key."); return }
        let engine = self.engine
        Task {
            do {
                let value = try JSONDecoder().decode(LANAuthorization.self, from: JSONSerialization.data(withJSONObject: input))
                try resolve(try await engine.get().authorize(id: id, input: value), call: call)
            } catch { call.reject(error.localizedDescription) }
        }
    }
    @objc func deviceKey(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Choose a Tuya light."); return }
        let engine = self.engine
        Task {
            do {
                let key = try await engine.get().savedDeviceKey(id: id)
                call.resolve(["localKey": key.map { $0 as Any } ?? NSNull()])
            } catch { call.reject(error.localizedDescription) }
        }
    }
    @objc func copyKey(_ call: CAPPluginCall) {
        guard let key = call.getString("localKey"), key.range(of: "^[\\x20-\\x7e]{16}$", options: .regularExpression) != nil else { call.reject("Choose a saved local device key."); return }
        DispatchQueue.main.async {
            UIPasteboard.general.string = key
            call.resolve()
        }
    }
}
