import Foundation
import XCTest
@testable import LumaWidgetSupport

private final class MemoryHome: WidgetHomeStore, @unchecked Sendable {
    private let lock = NSLock()
    private var value: WidgetHome?
    init(_ home: WidgetHome?) { value = home }
    func current() -> WidgetHome? { lock.lock(); defer { lock.unlock() }; return value }
    func replace(_ home: WidgetHome?) { lock.lock(); defer { lock.unlock() }; value = home }
    func save(_ home: WidgetHome) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard value?.connectionID == home.connectionID else { return false }
        value = home; return true
    }
}
private actor TestTransport: WidgetTransport {
    private var requests: [URLRequest] = []
    let response: @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)
    init(_ response: @escaping @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)) { self.response = response }
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request); return try await response(request)
    }
    func recorded() -> [URLRequest] { requests }
}
private func reply(_ request: URLRequest, _ value: [String: Any], status: Int = 200,
                   contentType: String = "application/json") throws -> (Data, HTTPURLResponse) {
    (try JSONSerialization.data(withJSONObject: value),
     HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil,
                     headerFields: ["Content-Type": contentType])!)
}
private func localLight(on: Bool = false) -> [String: Any] {
    ["id": "wiz.desk", "name": "Desk", "room": "Office", "on": on, "available": true]
}
private func home(origin: String = "http://192.168.1.20:5174", source: WidgetLightSource = .local) -> WidgetHome {
    WidgetHome(origin: origin, sessionToken: String(repeating: "a", count: 43),
               sessionExpiresAt: Date().addingTimeInterval(3600),
               lights: [WidgetLight(id: source == .local ? "wiz.desk" : "tuya.desk",
                                    source: source, name: "My desk", room: "Office", on: false)],
               updatedAt: Date(), issue: nil)
}

final class WidgetBridgeClientTests: XCTestCase {
    func testWidgetAppearanceUsesTheExplicitAppThemeInEitherSystemAppearance() {
        XCTAssertTrue(WidgetAppearance.dark.isDark(systemIsDark: false))
        XCTAssertFalse(WidgetAppearance.light.isDark(systemIsDark: true))
        XCTAssertTrue(WidgetAppearance.system.isDark(systemIsDark: true))
        XCTAssertFalse(WidgetAppearance.system.isDark(systemIsDark: false))
    }

    func testOnlyPrivateLANAndHTTPSOfTailscaleAreAccepted() throws {
        for address in ["http://10.0.0.2:5174", "https://172.16.1.2", "http://192.168.1.2", "https://home.example.ts.net"] {
            XCTAssertNoThrow(try BridgeAddress(address))
        }
        for address in ["http://127.0.0.1", "http://8.8.8.8", "http://169.254.1.2", "http://home.example.ts.net",
                        "https://example.com", "https://home.ts.net.attacker.test", "http://192.168.1.2/path",
                        "http://user:pass@192.168.1.2", "http://192.168.1.2?next=x", "http://192.168.1.2/#x",
                        "http://192.168.001.2", "http://192.168.1.2:0"] {
            XCTAssertThrowsError(try BridgeAddress(address), address)
        }
    }
    func testPowerUsesAnExplicitIdempotentNativeCommand() async throws {
        let store = MemoryHome(home())
        let transport = TestTransport { try reply($0, ["light": localLight(on: true)]) }
        let client = WidgetBridgeClient(store: store, transport: transport)
        let snapshot = await client.setPower(lightKey: "local:wiz.desk", on: true)
        let calls = await transport.recorded()
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(calls[0].url?.absoluteString, "http://192.168.1.20:5174/api/local/lights/wiz.desk")
        XCTAssertEqual(calls[0].httpMethod, "PATCH")
        XCTAssertEqual(calls[0].value(forHTTPHeaderField: "Cookie"), "luma_session=" + String(repeating: "a", count: 43))
        let body = try JSONSerialization.jsonObject(with: calls[0].httpBody!) as! [String: Bool]
        XCTAssertEqual(body, ["on": true])
        XCTAssertEqual(snapshot.lights.first?.on, true)
        XCTAssertNil(snapshot.issue)
    }
    func testSinglePowerControlFollowsConfirmedLocalState() async throws {
        let store = MemoryHome(home())
        let transport = TestTransport { request in
            let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Bool]
            return try reply(request, ["light": localLight(on: body["on"]!)])
        }
        let client = WidgetBridgeClient(store: store, transport: transport)
        var light = store.current()!.lights[0]
        XCTAssertTrue(light.nextPowerOn)

        for requestedPower in [true, false] {
            let snapshot = await client.setPower(lightKey: light.key, on: light.nextPowerOn)
            light = try XCTUnwrap(snapshot.lights.first)
            XCTAssertNil(snapshot.issue)
            XCTAssertEqual(light.on, requestedPower)
            XCTAssertEqual(light.nextPowerOn, !requestedPower)
        }
        let calls = await transport.recorded()
        let powers = try calls.map {
            try JSONSerialization.jsonObject(with: $0.httpBody!) as! [String: Bool]
        }
        XCTAssertEqual(powers, [["on": true], ["on": false]])
    }
    func testSingleGoogleControlKeepsItsNextActionAcrossRefreshAndFailedRequests() async throws {
        let store = MemoryHome(home(source: .google))
        let transport = TestTransport { request in
            if request.httpMethod == "GET" {
                return try reply(request, ["lights": [], "google": [
                    "authorized": true, "targets": [["id": "tuya.desk", "name": "Device", "displayName": "Desk"]]
                ]])
            }
            let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: String]
            if body["action"] == "off" { throw URLError(.timedOut) }
            return try reply(request, ["submitted": true, "stateKnown": false])
        }
        let client = WidgetBridgeClient(store: store, transport: transport)
        let initial = store.current()!.lights[0]
        XCTAssertNil(initial.on)
        XCTAssertTrue(initial.nextPowerOn)

        let submitted = await client.setPower(lightKey: initial.key, on: initial.nextPowerOn)
        XCTAssertNil(submitted.lights.first?.on)
        XCTAssertEqual(submitted.lights.first?.lastCommand, "On requested")
        XCTAssertEqual(submitted.lights.first?.nextPowerOn, false)

        let refreshed = await client.refresh()
        let light = try XCTUnwrap(refreshed.lights.first)
        XCTAssertNil(light.on)
        XCTAssertFalse(light.nextPowerOn)

        let failed = await client.setPower(lightKey: light.key, on: light.nextPowerOn)
        XCTAssertEqual(failed.issue, .unconfirmed)
        XCTAssertNil(failed.lights.first?.on)
        XCTAssertEqual(failed.lights.first?.lastCommand, "On requested")
        XCTAssertEqual(failed.lights.first?.nextPowerOn, false)
        let calls = await transport.recorded()
        XCTAssertEqual(calls.map(\.httpMethod), ["POST", "GET", "POST"])
    }
    func testGoogleCommandAcknowledgementDoesNotInventPowerState() async throws {
        let store = MemoryHome(home(source: .google))
        let transport = TestTransport { try reply($0, ["submitted": true, "stateKnown": false]) }
        let snapshot = await WidgetBridgeClient(store: store, transport: transport).setPower(lightKey: "google:tuya.desk", on: false)
        let calls = await transport.recorded()
        XCTAssertEqual(calls.first?.url?.path, "/api/local/google/lights/tuya.desk/command")
        XCTAssertEqual(calls.first?.httpMethod, "POST")
        let body = try JSONSerialization.jsonObject(with: calls[0].httpBody!) as! [String: String]
        XCTAssertEqual(body, ["action": "off"])
        XCTAssertNil(snapshot.lights.first?.on)
        XCTAssertEqual(snapshot.lights.first?.lastCommand, "Off requested")
        XCTAssertEqual(snapshot.lights.first?.nextPowerOn, true)
        XCTAssertNil(snapshot.issue)
    }
    func testExpiredPairingDoesNotSendACommand() async {
        var state = home(); state.sessionExpiresAt = Date().addingTimeInterval(-1)
        let transport = TestTransport { try reply($0, ["light": localLight(on: true)]) }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(state), transport: transport).setPower(lightKey: "local:wiz.desk", on: true)
        let calls = await transport.recorded()
        XCTAssertTrue(calls.isEmpty)
        XCTAssertEqual(snapshot.issue, .reconnect)
        XCTAssertEqual(snapshot.lights.first?.on, false)
    }
    func testUnauthorizedCommandPreservesStateAndIsNotRetried() async {
        let transport = TestTransport { try reply($0, ["error": "Pair again"], status: 401) }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(home()), transport: transport).setPower(lightKey: "local:wiz.desk", on: true)
        let calls = await transport.recorded()
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(snapshot.issue, .reconnect)
        XCTAssertEqual(snapshot.lights.first?.on, false)
    }
    func testRedirectResponseIsNotReplayedAndDoesNotChangeState() async {
        let transport = TestTransport { request in
            (Data(), HTTPURLResponse(url: request.url!, statusCode: 302, httpVersion: nil,
                                     headerFields: ["Location": "https://attacker.test"])!)
        }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(home()), transport: transport).setPower(lightKey: "local:wiz.desk", on: true)
        let calls = await transport.recorded()
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(calls.first?.url?.host, "192.168.1.20")
        XCTAssertEqual(snapshot.issue, .unconfirmed)
        XCTAssertEqual(snapshot.lights.first?.on, false)
    }
    func testMalformedServerResponseCannotConfirmTheCommand() async {
        let transport = TestTransport { try reply($0, ["light": localLight(on: true)], contentType: "text/html") }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(home()), transport: transport).setPower(lightKey: "local:wiz.desk", on: true)
        XCTAssertEqual(snapshot.issue, .unconfirmed)
        XCTAssertEqual(snapshot.lights.first?.on, false)
    }
    func testUnavailableAndUnsafeLightIDsNeverSendCommands() async {
        for id in ["missing", "wiz.desk/../../google"] {
            var state = home()
            if id != "missing" { state.lights[0].id = id }
            let transport = TestTransport { try reply($0, ["light": localLight(on: true)]) }
            let snapshot = await WidgetBridgeClient(store: MemoryHome(state), transport: transport).setPower(lightKey: "local:" + id, on: true)
            let calls = await transport.recorded()
            XCTAssertTrue(calls.isEmpty)
            XCTAssertEqual(snapshot.issue, .unavailable)
        }
    }
    func testAResponseFromAnotherLightCannotOverwriteTheSelectedLight() async {
        let transport = TestTransport { request in
            var light = localLight(on: true); light["id"] = "wiz.other"
            return try reply(request, ["light": light])
        }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(home()), transport: transport).setPower(lightKey: "local:wiz.desk", on: true)
        XCTAssertEqual(snapshot.issue, .unconfirmed)
        XCTAssertEqual(snapshot.lights.first?.id, "wiz.desk")
        XCTAssertEqual(snapshot.lights.first?.on, false)
    }
    func testLateResponseCannotRestoreThePreviousHome() async {
        let store = MemoryHome(home())
        let next = WidgetHome(origin: "https://other.example.ts.net")
        let transport = TestTransport { request in
            store.replace(next)
            return try reply(request, ["light": localLight(on: true)])
        }
        let snapshot = await WidgetBridgeClient(store: store, transport: transport).setPower(lightKey: "local:wiz.desk", on: true)
        XCTAssertTrue(snapshot.lights.isEmpty)
        XCTAssertEqual(store.current()?.connectionID, next.connectionID)
        XCTAssertNil(store.current()?.sessionToken)
    }
    func testReadOnlyRefreshIncludesGoogleAndRetainsPersonalLightNames() async {
        let transport = TestTransport { request in
            try reply(request, ["lights": [localLight(on: true)], "google": [
                "authorized": true, "targets": [["id": "tuya.desk", "name": "Device", "displayName": "Google desk"]]
            ]])
        }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(home()), transport: transport).refresh()
        let calls = await transport.recorded()
        XCTAssertEqual(calls.map(\.httpMethod), ["GET"])
        XCTAssertEqual(snapshot.lights.count, 2)
        XCTAssertEqual(snapshot.lights[0].name, "My desk")
        XCTAssertEqual(snapshot.lights[0].on, true)
        XCTAssertEqual(snapshot.lights[1].source, .google)
        XCTAssertNil(snapshot.lights[1].on)
    }
    func testNetworkFailureKeepsLastKnownValuesAndReportsUnconfirmedCommand() async {
        let transport = TestTransport { _ in throw URLError(.timedOut) }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(home()), transport: transport).setPower(lightKey: "local:wiz.desk", on: true)
        let calls = await transport.recorded()
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(snapshot.lights.first?.on, false)
        XCTAssertEqual(snapshot.issue, .unconfirmed)
    }
    func testNoConnectionDoesNotContactAnyServer() async {
        let transport = TestTransport { try reply($0, ["lights": []]) }
        let snapshot = await WidgetBridgeClient(store: MemoryHome(nil), transport: transport).refresh()
        let calls = await transport.recorded()
        XCTAssertTrue(calls.isEmpty); XCTAssertTrue(snapshot.lights.isEmpty)
        XCTAssertEqual(snapshot.issue, .connect)
    }
    func testReadOnlyRefreshDoesNotEraseAnUnconfirmedCommand() async {
        let transport = TestTransport { request in
            if request.httpMethod == "PATCH" { throw URLError(.timedOut) }
            return try reply(request, ["lights": [localLight()]])
        }
        let client = WidgetBridgeClient(store: MemoryHome(home()), transport: transport)
        let result = await client.setPower(lightKey: "local:wiz.desk", on: true)
        XCTAssertEqual(result.issue, .unconfirmed)
        let refreshed = await client.refresh()
        XCTAssertEqual(refreshed.issue, .unconfirmed)
        XCTAssertEqual(refreshed.lights.first?.on, false)
    }
}
