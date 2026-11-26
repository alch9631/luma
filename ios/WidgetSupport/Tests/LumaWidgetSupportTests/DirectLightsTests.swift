import Foundation
#if SWIFT_PACKAGE && canImport(XCTest)
import XCTest
@testable import LumaWidgetSupport
#endif

private struct LANCheckFailure: Error, CustomStringConvertible { let description: String }
private final class MemoryLamps: LANDeviceStore {
    var devices: [String: LANDevice] = [:]
    func load() -> [LANDevice] { Array(devices.values) }
    func save(_ device: LANDevice) { devices[device.id] = device }
}
private final class TestLampTransport: LANDirectTransport {
    let subnet = LANSubnet(address: "192.168.1.10", mask: "255.255.255.0")
    var found: [LANDevice] = []
    var offline = false
    var unreadable = false
    var unreadableAddresses: Set<String> = []
    var failScan = false
    var failWrite = false
    var validKey = "0123456789abcdef"
    var beforeScan: (() -> Void)?
    var beforeRead: ((LANDevice) -> Void)?
    var scans = 0
    var writes = 0
    private let lock = NSLock()
    func network() throws -> LANSubnet { if offline { throw LANError.wifi }; return subnet }
    func discover(on subnet: LANSubnet) throws -> LANScan {
        beforeScan?()
        scans += 1
        if failScan { throw LANError.permission }
        return LANScan(devices: found)
    }
    func read(_ original: LANDevice, on subnet: LANSubnet) throws -> LANDevice {
        beforeRead?(original)
        lock.lock(); defer { lock.unlock() }
        if unreadable || unreadableAddresses.contains(original.ip) { throw LANError.timeout }
        var device = original
        if device.vendor == "WiZ" {
            let pilot: [String: Any] = ["mac": device.mac, "state": false, "dimming": 35, "temp": 2700, "r": 255, "g": 0, "b": 0]
            device.state = try jsonData(pilot); device.light = try WiZBulb.light(device, pilot: pilot)
        } else {
            guard device.key == validKey else { throw LANError.authentication }
            let dps: [String: Any] = ["20": false, "21": "white", "22": 500, "23": 400, "24": "000003e803e8"]
            device.state = try jsonData(dps); device.light = try TuyaBulb.light(device, dps: dps)
        }
        return device
    }
    func write(_ original: LANDevice, change: LANChange, on subnet: LANSubnet) throws -> LANDevice {
        writes += 1
        if failWrite { throw LANError.unconfirmed }
        var device = try read(original, on: subnet)
        if let on = change.on { device.light?.on = on }
        return device
    }
}
private final class DirectWidgetHome: WidgetHomeStore {
    var home: WidgetHome?
    init(_ home: WidgetHome) { self.home = home }
    func current() -> WidgetHome? { home }
    func save(_ value: WidgetHome) -> Bool { guard home?.connectionID == value.connectionID else { return false }; home = value; return true }
}
private struct RejectHTTP: WidgetTransport {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) { throw LANCheckFailure(description: "Direct widget attempted HTTP") }
}
private final class MemoryBridgeSessions: BridgeSessionStore {
    private var records: [String: Data] = [:]
    func bridgeSession(for address: BridgeAddress) throws -> BridgeSession? {
        try records[address.origin].map { try JSONDecoder().decode(BridgeSession.self, from: $0) }
    }
    func saveBridgeSession(_ session: BridgeSession, for address: BridgeAddress) throws {
        records[address.origin] = try JSONEncoder().encode(session)
    }
}
private actor PairingTransport: WidgetTransport {
    let token = String(repeating: "a", count: 43)
    var requests: [URLRequest] = []
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request)
        var headers = ["Content-Type": "application/json"]
        let pairing = request.url?.lastPathComponent == "pair"
        if pairing { headers["Set-Cookie"] = "luma_session=\(token); HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000" }
        let cookie = request.value(forHTTPHeaderField: "Cookie")
        let body = try jsonData(["paired": pairing || cookie == "luma_session=" + token])
        return (body, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: headers)!)
    }
}

// Also runnable by scripts/check-direct-lights.mjs on Macs with Command Line
// Tools but no Xcode/XCTest. The same assertions run in XCTest on cloud builds.
enum DirectLightsChecks {
    static var assertions = 0
    static func check(_ value: Bool, _ message: String) throws {
        assertions += 1; if !value { throw LANCheckFailure(description: message) }
    }
    static func rejects(_ message: String, _ operation: () throws -> Void) throws {
        do { try operation() } catch { assertions += 1; return }
        throw LANCheckFailure(description: message)
    }
    static func hex(_ value: String) -> Data {
        let chars = Array(value)
        return Data(stride(from: 0, to: chars.count, by: 2).map { UInt8(String(chars[$0..<$0 + 2]), radix: 16)! })
    }
    static func wiz() -> LANDevice { LANDevice(id: "wiz.aabbccddeeff", ip: "192.168.1.20", mac: "aabbccddeeff", vendor: "WiZ", name: "Desk") }
    static func tuya() -> LANDevice { LANDevice(id: "tuya.testdevice12345", ip: "192.168.1.30", vendor: "Tuya", version: "3.4", name: "Tuya device") }

    static func networkBoundary() throws {
        let subnet = LANSubnet(address: "192.168.1.10", mask: "255.255.255.0")
        try check(subnet.hosts.count == 253, "Wrong Wi-Fi subnet size")
        try check(subnet.contains("192.168.1.20"), "Home bulb excluded")
        for address in ["8.8.8.8", "127.0.0.1", "192.168.2.20", "192.168.1.0", "192.168.1.255", "192.168.001.20"] {
            try check(!subnet.contains(address), "Discovery escaped the home subnet: " + address)
        }
        try check(subnet.broadcast == "192.168.1.255", "Wrong broadcast address")
        try check(LANSubnet(address: "10.8.2.4", mask: "255.0.0.0").hosts.count == 1021, "Large subnet discovery must stay bounded")
    }
    static func protocolFixtures() throws {
        struct Fixtures: Decodable { let key: String; let fixtures: [Fixture] }
        struct Fixture: Decodable { let version: String; let command: UInt32; let outgoing: String; let response: String; let json: String }
        #if SWIFT_PACKAGE
        let path = Bundle.module.url(forResource: "tuya-protocol", withExtension: "json", subdirectory: "Fixtures")!
        #else
        let path = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures/tuya-protocol.json")
        #endif
        let data = try JSONDecoder().decode(Fixtures.self, from: Data(contentsOf: path)), key = Data(data.key.utf8)
        for fixture in data.fixtures {
            let modern = ["3.4", "3.5"].contains(fixture.version)
            let packet = hex(fixture.response)
            let frame = try TuyaLANCodec.unpack(packet, key: modern ? key : nil)
            let body = try TuyaLANCodec.decode(frame.payload, key: key, version: fixture.version)
            try check(body == Data(fixture.json.utf8), "Could not decode independent Tuya " + fixture.version + " fixture")
            var oversized = packet
            let sizeOffset = fixture.version == "3.5" ? 14 : 12
            for offset in sizeOffset..<sizeOffset + 4 { oversized[offset] = 255 }
            try rejects("Oversized packet length was accepted") { _ = try TuyaLANCodec.unpack(oversized, key: modern ? key : nil) }
            if fixture.version == "3.1" {
                let encrypted = try TuyaLANCodec.unpack(hex(fixture.outgoing), key: nil, response: false).payload
                try check(try TuyaLANCodec.decode(encrypted, key: key, version: "3.1") == Data(fixture.json.utf8), "Legacy encrypted response was not decoded")
                var forged = encrypted; forged[3] ^= 1
                try rejects("Accepted a forged legacy signature") { _ = try TuyaLANCodec.decode(forged, key: key, version: "3.1") }
            }
            let encoded = try TuyaLANCodec.encode(Data(fixture.json.utf8), command: fixture.command, sequence: 1, key: key, version: fixture.version)
            if fixture.version != "3.5" { try check(encoded == hex(fixture.outgoing), "Tuya command differs from TinyTuya " + fixture.version) }
            else {
                let outgoing = try TuyaLANCodec.unpack(encoded, key: key, response: false)
                let clear = try TuyaLANCodec.decode(outgoing.payload, key: key, version: fixture.version)
                try check(clear == Data(fixture.json.utf8), "Incorrect AES-GCM outgoing data")
                let another = try TuyaLANCodec.encode(Data(fixture.json.utf8), command: fixture.command, sequence: 1, key: key, version: fixture.version)
                try check(another != encoded, "GCM nonce was reused")
            }
            for index in [14, 35, packet.count - 5, packet.count - 1] {
                var corrupt = packet; corrupt[index] ^= 0x10
                try rejects("Accepted corrupted " + fixture.version + " frame") { _ = try TuyaLANCodec.unpack(corrupt, key: modern ? key : nil) }
            }
        }
    }
    static func discoveryFixtures() throws {
        let packets = [
            "000055aa000000010000001300000064000000007b2267774964223a22746573746465766963653132333435222c226970223a223139322e3136382e312e3330222c2276657273696f6e223a22332e34222c2270726f647563744b6579223a2270726f64756374313233227dfd979aed0000aa55",
            "000055aa00000001000000130000006c000000005b16587967840ffb9c74c099d4e4314d834939f483bbd045858bd2efe86fafffda872028ff2bc74ac1edc21b3daa27963e436080e74cc3873a6627b489fc11cbb37ec1778192939b51169519bbe0aeb5777eb2623b858feb49188c99562c0c736b29f2970000aa55",
            "000066990000000000010000002500000078303132333435363738396162042ce52c1986e7acd8e0c84872dfbc716b639162ebebd8183640b5a576e80f864918d8b52f6c2d2e16803b131780f0b6fa8815fa964c78a1c774a1ef63295ac17745d771f02049a294d91016ce8c2cfbb16ac9c1786dd74a73993c05c73f6ddddb82b36a42c522061af3341600009966"
        ]
        for value in packets {
            let packet = hex(value)
            try check(TuyaLANCodec.announcement(packet)?["gwId"] as? String == "testdevice12345", "Could not discover an independently encoded Tuya device")
            let subnet = LANSubnet(address: "192.168.1.10", mask: "255.255.255.0")
            // The real Fitop sends to port 6667 from an ephemeral source port.
            for port: UInt16 in [6666, 6667, 7000, 59727] {
                let datagram = LANPacket(data: packet, ip: "192.168.1.30", port: port)
                let found = NativeLampTransport.discoveredDevice(datagram, on: subnet, wiz: false)
                try check(found?.id == "tuya.testdevice12345" && found?.version == "3.4", "Dropped a valid Tuya announcement because of its source port")
                try check(found?.key == nil && found?.light == nil, "Discovery enabled unauthenticated controls")
                try check(NativeLampTransport.discoveredDevice(datagram, on: subnet, wiz: true) == nil, "Tuya packet was accepted on the WiZ socket")
            }
            for ip in ["192.168.2.30", "8.8.8.8", "192.168.1.31"] {
                let datagram = LANPacket(data: packet, ip: ip, port: 59727)
                try check(NativeLampTransport.discoveredDevice(datagram, on: subnet, wiz: false) == nil, "Accepted an off-subnet or spoofed announcement")
            }
            for index in [8, 14, 35, packet.count - 6, packet.count - 1] {
                var corrupt = packet; corrupt[index] ^= 0x10
                try check(TuyaLANCodec.announcement(corrupt) == nil, "Accepted corrupted discovery packet")
                let datagram = LANPacket(data: corrupt, ip: "192.168.1.30", port: 59727)
                try check(NativeLampTransport.discoveredDevice(datagram, on: subnet, wiz: false) == nil, "Accepted corrupted discovery from an ephemeral port")
            }
        }
        let request = try TuyaLANCodec.discoveryRequest(address: "192.168.1.10")
        try check(TuyaLANCodec.announcement(request)?["from"] as? String == "app", "Invalid read-only Tuya discovery request")
        try check(request.uint32(10) == 37, "Discovery used a control command")
        try rejects("Discovery allowed a public destination") { _ = try TuyaLANCodec.discoveryRequest(address: "8.8.8.8") }
    }
    static func bulbMappings() throws {
        let device = wiz()
        let pilot: [String: Any] = ["mac": device.mac, "state": true, "dimming": 45, "temp": 2700, "r": 255, "g": 0, "b": 0]
        let light = try WiZBulb.light(device, pilot: pilot)
        try check(light.on && light.brightness == 45, "WiZ state mapping failed")
        var impostor = pilot; impostor["mac"] = "112233445566"
        try rejects("WiZ accepted a reassigned IP") { _ = try WiZBulb.light(device, pilot: impostor) }
        var malformed = pilot; malformed["temp"] = 1e100
        try rejects("WiZ accepted an unrepresentable temperature") { _ = try WiZBulb.light(device, pilot: malformed) }
        let colorScene = try WiZBulb.command(LANChange(color: "#ff0000", temperature: 4000, mode: "color"), light: light)
        try check(colorScene["temp"] == nil && colorScene["r"] as? Int == 255, "WiZ color scene incorrectly changed temperature")
        let whiteScene = try WiZBulb.command(LANChange(color: "#ff0000", temperature: 4000, mode: "temperature"), light: light)
        try check(whiteScene["r"] == nil && whiteScene["temp"] as? Int == 4000, "WiZ white scene incorrectly changed color")
        try rejects("Accepted invalid brightness") { _ = try WiZBulb.command(LANChange(brightness: 101), light: light) }
        let modern: [String: Any] = ["20": true, "21": "white", "22": 500, "23": 400, "24": "000003e803e8"]
        let tuyaLight = try TuyaBulb.light(tuya(), dps: modern)
        try check(tuyaLight.brightness == 50 && tuyaLight.temperature == 4220 && tuyaLight.on, "Tuya modern DPS mapping failed")
        let command = try TuyaBulb.command(LANChange(brightness: 35, color: "#ff0000", temperature: 4000, mode: "color"), device: tuya(), dps: modern)
        try check(command["24"] as? String == "000003e8015e" && command["23"] == nil, "Tuya color scaling or mode precedence failed")
        let off = try TuyaBulb.command(LANChange(on: false, brightness: 80), device: tuya(), dps: modern)
        try check(off.count == 1 && jsonBool(off["20"]) == false, "Power-off changed other settings")
        let legacy: [String: Any] = ["1": false, "2": "white", "3": 128, "4": 127, "5": "ff00000000ffff"]
        try check(try TuyaBulb.light(tuya(), dps: legacy).brightness == 50, "Tuya legacy DPS mapping failed")
        try rejects("Promoted a non-bulb appliance") { _ = try TuyaBulbSchema(["20": true]) }
        try check(!TuyaBulb.confirms(["20": true], dps: ["20": false]), "Unconfirmed power was reported as successful")
    }
    static func lifecycle() async throws {
        let store = MemoryLamps(), driver = TestLampTransport(), lamp = wiz()
        driver.found = [lamp]
        let engine = DirectLights(store: store, transport: driver)
        let first = try await engine.inventory(discover: true)
        try check(first.lights.count == 1 && first.lights[0].available, "Automatic Wi-Fi discovery failed")
        try check(driver.writes == 0, "Discovery changed a physical light")
        let on = try await engine.update(id: lamp.id, change: LANChange(on: true))
        try check(on.on && driver.writes == 1, "Direct command did not use the native transport")
        driver.unreadable = true
        let offline = try await engine.inventory()
        try check(offline.lights.count == 1 && !offline.lights[0].available, "Stale state remained controllable")
        driver.unreadable = false
        let restored = try await engine.inventory()
        try check(restored.lights[0].available && driver.writes == 1, "Reconnect replayed a command")
        driver.failWrite = true
        do { _ = try await engine.update(id: lamp.id, change: LANChange(on: false)); throw LANCheckFailure(description: "Failed write reported success") }
        catch LANError.unconfirmed { assertions += 1 }
        _ = try await engine.inventory()
        try check(driver.writes == 2, "Failed command was replayed")
        driver.offline = true
        let noWiFi = try await engine.inventory()
        try check(!noWiFi.discovery.networkConnected && noWiFi.lights.first?.available == false, "No-Wi-Fi launch lost the saved light or showed stale controls")
        try check(driver.writes == 2, "Network loss issued a command")
    }
    static func credentialBoundary() async throws {
        let store = MemoryLamps(), driver = TestLampTransport(), device = tuya()
        driver.found = [device]
        let engine = DirectLights(store: store, transport: driver)
        let discovered = try await engine.inventory(discover: true)
        try check(discovered.lights.isEmpty && discovered.pendingDevices.count == 1, "Unauthenticated Tuya discovery enabled controls")
        let missingKey = try await engine.savedDeviceKey(id: device.id)
        try check(missingKey == nil, "Discovery invented a device key")
        let input = LANAuthorization(name: "Fitop", localKey: "0123456789abcdef", ip: device.ip, version: "3.4", minKelvin: 2700, maxKelvin: 6500)
        let authorized = try await engine.authorize(id: device.id, input: input)
        try check(authorized.pendingDevices.isEmpty && authorized.lights.count == 1, "Tuya read-only authorization failed")
        let response = String(data: try JSONEncoder().encode(authorized), encoding: .utf8)!
        try check(!response.contains(input.localKey) && !response.contains("localKey"), "Device key escaped to JavaScript")
        try check(store.devices[device.id]?.key == input.localKey, "Credential was not saved natively")
        let revealedKey = try await engine.savedDeviceKey(id: device.id)
        try check(revealedKey == input.localKey, "Device information could not reveal the saved key")
        try check(driver.writes == 0, "Authorization changed a physical light")
        var invalid = input; invalid.localKey = "wrongwrongwrong12"
        do { _ = try await engine.authorize(id: device.id, input: invalid); throw LANCheckFailure(description: "Accepted an unverified key") }
        catch LANError.authentication { assertions += 1 }
        try check(store.devices[device.id]?.key == input.localKey, "Failed authorization replaced the working key")
        let restarted = DirectLights(store: store, transport: driver)
        driver.offline = true
        let cached = try await restarted.savedInventory()
        try check(cached.lights.first?.name == "Fitop" && cached.lights.first?.available == false, "Relaunch did not restore the saved Fitop before starting Wi-Fi")
        let offline = try await restarted.inventory()
        try check(!offline.discovery.networkConnected && offline.lights.count == 1 && offline.pendingDevices.isEmpty, "An offline launch treated the authorized Fitop as a new bulb")
        driver.offline = false
        let restored = try await restarted.inventory(allowDiscovery: false)
        try check(restored.lights.count == 1 && restored.lights[0].available, "Saved key did not survive restart")
        driver.failScan = true
        let scanFailed = try await restarted.inventory(discover: true)
        try check(scanFailed.lights[0].available && !scanFailed.discovery.warnings.isEmpty, "Broadcast failure prevented reconnection to a saved address")
        driver.failScan = false
        var moved = device
        moved.ip = "192.168.1.42"
        driver.found = [moved]
        driver.unreadableAddresses = [moved.ip]
        let unverified = try await restarted.inventory(discover: true)
        try check(unverified.lights[0].available && store.devices[device.id]?.ip == device.ip, "An unverified announcement replaced the working address")
        driver.unreadableAddresses = [device.ip]
        let verified = try await restarted.inventory(discover: true)
        try check(verified.lights[0].available && store.devices[device.id]?.ip == moved.ip && store.devices[device.id]?.key == input.localKey,
                  "The saved Fitop did not reconnect after its IP changed")
        driver.validKey = "1234567890abcdef"
        let unavailable = try await restarted.inventory(allowDiscovery: false)
        try check(unavailable.lights.first?.available == false, "A bulb that changed its key still had usable controls")
        var replacement = input
        replacement.ip = moved.ip
        replacement.localKey = driver.validKey
        let repaired = try await restarted.authorize(id: device.id, input: replacement)
        try check(repaired.lights.first?.available == true && store.devices[device.id]?.key == replacement.localKey,
                  "A saved bulb could not be reauthorized with a new key")
    }
    static func independentLightCommands() async throws {
        let store = MemoryLamps(), driver = TestLampTransport(), healthy = wiz()
        var slow = wiz()
        slow.mac = "aabbccddeeee"
        slow.id = "wiz." + slow.mac
        slow.ip = "192.168.1.21"
        store.save(healthy); store.save(slow)
        let engine = DirectLights(store: store, transport: driver)
        let scanning = DispatchSemaphore(value: 0), finishScan = DispatchSemaphore(value: 0)
        let reading = DispatchSemaphore(value: 0), finishRead = DispatchSemaphore(value: 0)
        driver.beforeScan = {
            scanning.signal()
            _ = finishScan.wait(timeout: .now() + 5)
        }
        driver.beforeRead = { device in
            if device.id == slow.id {
                reading.signal()
                _ = finishRead.wait(timeout: .now() + 5)
            }
        }
        defer { finishScan.signal(); finishRead.signal() }
        func observed(_ semaphore: DispatchSemaphore) async -> Bool {
            await withCheckedContinuation { continuation in
                DispatchQueue.global().async {
                    continuation.resume(returning: semaphore.wait(timeout: .now() + 2) == .success)
                }
            }
        }
        let inventory = Task.detached { try await engine.inventory(discover: true) }
        try check(await observed(scanning), "Discovery did not start")
        func commandDuringInventory(_ on: Bool) async throws {
            let completed = DispatchSemaphore(value: 0)
            let command = Task.detached {
                defer { completed.signal() }
                return try await engine.update(id: healthy.id, change: LANChange(on: on))
            }
            try check(await observed(completed), "A healthy light command waited for unrelated inventory work")
            let light = try await command.value
            try check(light.on == on, "The healthy light did not receive its command")
        }
        try await commandDuringInventory(true)
        finishScan.signal()
        try check(await observed(reading), "Refresh of the other bulb did not start")
        try await commandDuringInventory(false)
        finishRead.signal()
        _ = try await inventory.value
    }
    static func directWidget() async throws {
        let devices = MemoryLamps(), driver = TestLampTransport(), device = wiz()
        devices.save(device)
        let engine = DirectLights(store: devices, transport: driver)
        let home = DirectWidgetHome(WidgetHome(origin: directWiFiOrigin, lights: [WidgetLight(id: device.id, name: "Custom desk", room: "Office", on: false)], issue: nil))
        let client = WidgetBridgeClient(store: home, transport: RejectHTTP(), direct: engine)
        let refreshed = await client.refresh()
        try check(refreshed.issue == nil && refreshed.lights[0].name == "Custom desk", "Direct widget did not preserve display metadata")
        try check(driver.scans == 0, "Widget attempted broadcast discovery")
        let commanded = await client.setPower(lightKey: "local:" + device.id, on: true)
        try check(commanded.lights[0].on == true && commanded.issue == nil && driver.writes == 1, "Widget power still depended on a home bridge")
        driver.offline = true
        let offline = await client.refresh()
        try check(offline.issue == .offline, "Widget did not report lost home Wi-Fi")
    }
    static func bridgeRelaunch() async throws {
        let address = try BridgeAddress("http://192.168.1.20:5174")
        let otherPort = try BridgeAddress("http://192.168.1.20:5175")
        let store = MemoryBridgeSessions(), transport = PairingTransport()
        let original = BridgeSessionClient(sessionStore: store, transport: transport)
        _ = try await original.send(to: address, path: "pair", method: "POST", timeout: 12, body: jsonData(["code": "12345678"]))
        let saved = try store.bridgeSession(for: address)
        try check(saved?.token == transport.token && saved?.expiresAt.timeIntervalSinceNow ?? 0 > 0, "Pairing did not persist the HttpOnly cookie")

        let reopened = BridgeSessionClient(sessionStore: store, transport: transport)
        let status = try await reopened.send(to: address, path: "status", method: "GET", timeout: 8, body: nil)
        try check(try jsonBool(jsonObject(status.data)["paired"]) == true, "The relaunched bridge client did not reuse the pairing session")
        let otherStatus = try await reopened.send(to: otherPort, path: "status", method: "GET", timeout: 8, body: nil)
        try check(try jsonBool(jsonObject(otherStatus.data)["paired"]) == false, "Pairing session leaked to a different server origin")
        let methods = await transport.requests.map(\.httpMethod)
        try check(methods == ["POST", "GET", "GET"], "Reopening the app submitted another pairing or control request")

        let url = try address.url(for: "pair")
        let cookie = "luma_session=" + transport.token
        try check(BridgeSession(setCookie: cookie + "; Path=/; Max-Age=2592000", url: url) == nil, "A non-HttpOnly cookie was accepted")
        try check(BridgeSession(setCookie: cookie + "; HttpOnly; Secure; Path=/; Max-Age=2592000", url: url) == nil, "A secure cookie was accepted over HTTP")
        try check(BridgeSession(setCookie: cookie + "; HttpOnly; Path=/; Max-Age=0", url: url) == nil, "An expired pairing cookie was accepted")
        try rejects("Native bridge request escaped the API path") { _ = try address.url(for: "lights/%2e%2e/status") }
    }
    static func runAll() async throws {
        try networkBoundary(); try protocolFixtures(); try discoveryFixtures(); try bulbMappings()
        try await lifecycle(); try await credentialBoundary(); try await independentLightCommands()
        try await directWidget(); try await bridgeRelaunch()
    }
}

#if SWIFT_PACKAGE && canImport(XCTest)
final class DirectLightsTests: XCTestCase {
    func testHomeWiFiBoundary() throws { try DirectLightsChecks.networkBoundary() }
    func testIndependentTuyaProtocolFixtures() throws { try DirectLightsChecks.protocolFixtures() }
    func testIndependentDiscoveryPackets() throws { try DirectLightsChecks.discoveryFixtures() }
    func testBulbMappingsAndIdentity() throws { try DirectLightsChecks.bulbMappings() }
    func testDiscoveryCommandsAndRecovery() async throws { try await DirectLightsChecks.lifecycle() }
    func testNativeCredentialBoundary() async throws { try await DirectLightsChecks.credentialBoundary() }
    func testHealthyLampCommandsDuringDiscoveryAndOtherLampRefresh() async throws { try await DirectLightsChecks.independentLightCommands() }
    func testStandaloneWidgetControl() async throws { try await DirectLightsChecks.directWidget() }
    func testSavedBridgeSessionAfterRelaunch() async throws { try await DirectLightsChecks.bridgeRelaunch() }
}
#endif
