import Capacitor
import Foundation
import LumaWidgetSupport
import WidgetKit

@objc(LumaWidgetsPlugin)
public class LumaWidgetsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LumaWidgetsPlugin"
    public let jsName = "LumaWidgets"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "synchronize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]
    private let queue = DispatchQueue(label: "com.almohab.luma.widget-sync")

    @objc func configure(_ call: CAPPluginCall) {
        guard let origin = call.getString("origin") else { call.reject("A home server is required."); return }
        queue.async {
            do {
                _ = try KeychainWidgetStore.configured().configure(origin: origin)
                WidgetCenter.shared.reloadAllTimelines()
                call.resolve()
            } catch { call.reject("Could not prepare widgets for this home connection.") }
        }
    }

    @objc func synchronize(_ call: CAPPluginCall) {
        guard let origin = call.getString("origin"), let values = call.getArray("lights") else {
            call.reject("A home connection and lights are required."); return
        }
        queue.async {
            do {
                let data = try JSONSerialization.data(withJSONObject: values)
                let lights = Array(try JSONDecoder().decode([WidgetLight].self, from: data).filter(\.isValid).prefix(200))
                let store = try KeychainWidgetStore.configured()
                // A late response from the previous home must never reconfigure the widgets.
                guard var home = try store.current() else {
                    call.reject("Open Luma and reconnect the home server to prepare widgets."); return
                }
                let normalized = origin == directWiFiOrigin ? directWiFiOrigin : try BridgeAddress(origin).origin
                guard home.origin == normalized else { call.resolve(); return }
                if normalized == directWiFiOrigin {
                    let changed = home.lights != lights || home.issue != nil
                    home.lights = lights; home.updatedAt = Date(); home.issue = nil
                    if try store.save(home), changed { WidgetCenter.shared.reloadAllTimelines() }
                    call.resolve(["lightCount": lights.count]); return
                }
                let address = try BridgeAddress(origin)
                let before = home.lights
                let previousIssue = home.issue
                let previousToken = home.sessionToken
                let previousUpdate = home.updatedAt
                let session = try store.bridgeSession(for: address)
                home.sessionToken = session?.token
                home.sessionExpiresAt = session?.expiresAt
                home.lights = lights; home.updatedAt = Date()
                home.issue = session != nil || address.isTailscale ? nil : .reconnect
                let changed = before != lights || previousIssue != home.issue || previousToken != home.sessionToken
                let shouldSave = changed || (previousUpdate?.timeIntervalSinceNow ?? -.infinity) < -60
                let saved = shouldSave ? try store.save(home) : true
                if saved && (before != lights || previousIssue != home.issue) { WidgetCenter.shared.reloadAllTimelines() }
                call.resolve(["lightCount": lights.count])
            } catch { call.reject("Could not update Home Screen widgets. Open Luma and reconnect your home server.") }
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        queue.async {
            do {
                try KeychainWidgetStore.configured().clear()
                WidgetCenter.shared.reloadAllTimelines()
                call.resolve()
            } catch { call.reject("Could not clear the widget connection.") }
        }
    }
}
