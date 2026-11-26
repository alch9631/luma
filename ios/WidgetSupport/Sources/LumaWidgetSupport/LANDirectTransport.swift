import Foundation
import Darwin

struct LANScan {
    var devices: [LANDevice]
    var warnings: [String] = []
}

protocol LANDirectTransport {
    func network() throws -> LANSubnet
    func discover(on subnet: LANSubnet) throws -> LANScan
    func read(_ device: LANDevice, on subnet: LANSubnet) throws -> LANDevice
    func write(_ device: LANDevice, change: LANChange, on subnet: LANSubnet) throws -> LANDevice
}

final class NativeLampTransport: LANDirectTransport {
    private struct TuyaEndpoint: Equatable {
        let ip: String
        let key: String?
        let subnet: LANSubnet
    }
    private let sessionsLock = NSLock()
    private var keepSessions = false
    private var sessionSubnet: LANSubnet?
    private var sessions: [String: (TuyaEndpoint, Tuya34Connection)] = [:]

    func setTuyaSessionsActive(_ active: Bool) {
        sessionsLock.lock(); defer { sessionsLock.unlock() }
        keepSessions = active
        if !active { sessions.removeAll() }
    }

    private func tuya34(_ device: LANDevice, subnet: LANSubnet) -> Tuya34Connection {
        sessionsLock.lock(); defer { sessionsLock.unlock() }
        let endpoint = TuyaEndpoint(ip: device.ip, key: device.key, subnet: subnet)
        if let (saved, connection) = sessions[device.id], saved == endpoint { return connection }
        let connection = Tuya34Connection()
        if keepSessions && sessionSubnet == subnet { sessions[device.id] = (endpoint, connection) }
        return connection
    }

    func network() throws -> LANSubnet {
        let subnet = Result { try LANSubnet.current() }
        sessionsLock.lock()
        let current = try? subnet.get()
        if current != sessionSubnet { sessions.removeAll(); sessionSubnet = current }
        sessionsLock.unlock()
        return try subnet.get()
    }
    func discover(on subnet: LANSubnet) throws -> LANScan {
        let wiz = try LANSocket(udp: true, address: subnet.address, broadcast: true)
        var tuya: [LANSocket] = [], warnings: [String] = []
        for port: UInt16 in [6666, 6667, 7000] {
            do { tuya.append(try LANSocket(udp: true, port: port, broadcast: true)) }
            catch { warnings.append("Tuya discovery could not open port \(port). Close other light apps and scan again.") }
        }
        let request = try jsonData(["method": "getPilot", "params": [:]])
        let tuyaRequest = try TuyaLANCodec.discoveryRequest(address: subnet.address)
        let sockets = [wiz] + tuya
        var found: [String: LANDevice] = [:], denied = false
        // WiZ unicast also works without Apple's restricted broadcast entitlement.
        // Tuya announces on its standard ports; the app target declares multicast.
        try? wiz.sendUDP(request, to: subnet.broadcast, port: 38899)
        if let sender = tuya.last { try? sender.sendUDP(tuyaRequest, to: subnet.broadcast, port: 7000) }
        let hosts = subnet.hosts
        var cursor = 0
        // Older Tuya/Fitop bulbs announce roughly every five seconds. Keep
        // listening for a full cycle even when they ignore active discovery.
        let deadline = Date().addingTimeInterval(6)
        while deadline.timeIntervalSinceNow > 0 {
            for _ in 0..<32 where cursor < hosts.count {
                let ip = hosts[cursor]; cursor += 1
                do { try wiz.sendUDP(request, to: ip, port: 38899) }
                catch LANError.permission { denied = true }
                catch { }
                if let sender = tuya.last { try? sender.sendUDP(tuyaRequest, to: ip, port: 7000) }
            }
            var polling = sockets.map { pollfd(fd: $0.fd, events: Int16(POLLIN), revents: 0) }
            _ = poll(&polling, nfds_t(polling.count), cursor < hosts.count ? 5 : 40)
            for (index, item) in polling.enumerated() where item.revents & Int16(POLLIN) != 0 {
                for _ in 0..<100 {
                    guard let packet = sockets[index].receiveUDP() else { break }
                    guard subnet.contains(packet.ip), found.count < 200 else { continue }
                    if let device = Self.discoveredDevice(packet, on: subnet, wiz: index == 0) {
                        found[device.id] = device
                    }
                }
            }
        }
        if found.isEmpty && denied { throw LANError.permission }
        if (LANSubnet.number(subnet.mask) ?? UInt32.max) < 0xfffffc00 { warnings.append("This Wi-Fi uses a large subnet. Discovery checks nearby addresses and all saved lights.") }
        return LANScan(devices: Array(found.values), warnings: warnings)
    }
    static func discoveredDevice(_ packet: LANPacket, on subnet: LANSubnet, wiz: Bool) -> LANDevice? {
        guard subnet.contains(packet.ip) else { return nil }
        if wiz {
            guard packet.port == 38899,
                  let message = try? jsonObject(packet.data), message["method"] as? String == "getPilot",
                  let pilot = message["result"] as? [String: Any],
                  let mac = (pilot["mac"] as? String).flatMap(normalizedMAC), jsonBool(pilot["state"]) != nil else { return nil }
            var device = LANDevice(id: "wiz." + mac, ip: packet.ip, mac: mac, vendor: "WiZ", name: "WiZ light")
            device.state = try? jsonData(pilot); device.light = try? WiZBulb.light(device, pilot: pilot)
            return device
        }
        // The receiving socket is bound to a Tuya discovery destination port.
        // Real Fitop bulbs announce from ephemeral source ports (e.g. 59727).
        guard let row = TuyaLANCodec.announcement(packet.data),
              row["ip"] == nil || row["ip"] as? String == packet.ip,
              let id = (row["gwId"] ?? row["devId"] ?? row["id"]) as? String,
              id.range(of: "^[A-Za-z0-9_-]{8,64}$", options: .regularExpression) != nil else { return nil }
        let version = (row["version"] as? String) ?? "3.3"
        guard ["3.1", "3.2", "3.3", "3.4", "3.5"].contains(version) else { return nil }
        var device = LANDevice(id: "tuya." + id, ip: packet.ip,
                               mac: (row["mac"] as? String).flatMap(normalizedMAC) ?? "",
                               vendor: "Tuya", version: version, name: "Tuya device")
        device.productID = (row["productKey"] ?? row["productId"]) as? String
        return device
    }
    private func validate(_ device: LANDevice, subnet: LANSubnet) throws {
        guard subnet.contains(device.ip),
              (device.vendor == "WiZ" ? device.id == "wiz." + device.mac : device.vendor == "Tuya" && device.id.range(of: "^tuya\\.[A-Za-z0-9_-]{8,64}$", options: .regularExpression) != nil) else { throw LANError.invalidDevice }
    }
    private func queryWiZ(_ device: LANDevice, method: String, params: [String: Any] = [:], subnet: LANSubnet) throws -> [String: Any] {
        try validate(device, subnet: subnet)
        let socket = try LANSocket(udp: true, address: subnet.address)
        try socket.sendUDP(jsonData(["method": method, "params": params]), to: device.ip, port: 38899)
        let deadline = Date().addingTimeInterval(1.8)
        while deadline.timeIntervalSinceNow > 0 {
            try socket.ready(Int16(POLLIN), until: deadline)
            guard let packet = socket.receiveUDP(), packet.ip == device.ip, packet.port == 38899,
                  let row = try? jsonObject(packet.data), row["method"] as? String == method else { continue }
            guard row["error"] == nil, let result = row["result"] as? [String: Any] else { throw LANError.invalidResponse }
            return result
        }
        throw LANError.timeout
    }
    func read(_ original: LANDevice, on subnet: LANSubnet) throws -> LANDevice {
        try validate(original, subnet: subnet)
        var device = original
        if device.vendor == "WiZ" {
            let pilot = try queryWiZ(device, method: "getPilot", subnet: subnet)
            // Verify the saved MAC before trusting an address reassigned by DHCP.
            _ = try WiZBulb.light(device, pilot: pilot)
            if device.model == nil {
                let system = (try? queryWiZ(device, method: "getSystemConfig", subnet: subnet)) ?? [:]
                let model = (try? queryWiZ(device, method: "getModelConfig", subnet: subnet)) ?? [:]
                device.model = try? jsonData(system.merging(model) { _, new in new })
            }
            device.light = try WiZBulb.light(device, pilot: pilot); device.state = try jsonData(pilot)
        } else {
            let dps = try device.version == "3.4" ? tuya34(device, subnet: subnet).read(device) : tuyaState(device).1
            device.light = try TuyaBulb.light(device, dps: dps); device.state = try jsonData(dps)
        }
        device.seenAt = Date(); return device
    }
    private func tuyaState(_ device: LANDevice) throws -> (TuyaLANSession, [String: Any]) {
        sessionsLock.lock()
        sessions.removeValue(forKey: device.id)
        sessionsLock.unlock()
        do {
            let session = try TuyaLANSession(device: device)
            return (session, try session.readState())
        } catch LANError.authentication { throw LANError.authentication }
        catch {
            guard device.version == "3.5" else { throw error }
            // Only the initial read may fall back. Commands are sent once.
            let session = try TuyaLANSession(device: device)
            return (session, try session.readState(refresh: true))
        }
    }
    func write(_ original: LANDevice, change: LANChange, on subnet: LANSubnet) throws -> LANDevice {
        try validate(original, subnet: subnet); try change.validate()
        var device = original
        if device.vendor == "WiZ" {
            let before = try queryWiZ(device, method: "getPilot", subnet: subnet)
            let light = try WiZBulb.light(device, pilot: before)
            let params = try WiZBulb.command(change, light: light)
            _ = try queryWiZ(device, method: "setPilot", params: params, subnet: subnet)
            let after = try queryWiZ(device, method: "getPilot", subnet: subnet)
            guard WiZBulb.confirms(params, pilot: after) else { throw LANError.unconfirmed }
            device.light = try WiZBulb.light(device, pilot: after); device.state = try jsonData(after)
        } else if device.version == "3.4" {
            let after = try tuya34(device, subnet: subnet).write(device, change: change)
            device.light = try TuyaBulb.light(device, dps: after); device.state = try jsonData(after)
        } else {
            let (session, before) = try tuyaState(device)
            let command = try TuyaBulb.command(change, device: device, dps: before)
            let after = try session.write(command, state: before)
            device.light = try TuyaBulb.light(device, dps: after); device.state = try jsonData(after)
        }
        device.seenAt = Date(); return device
    }
}
