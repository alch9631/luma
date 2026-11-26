import Foundation
import CryptoKit
import Darwin

private enum TuyaQueryError: Error { case legacyQueryRequired, rejected }

final class TuyaLANSession {
    let device: LANDevice
    let socket: LANSocket
    private var deadline: Date
    var key: Data
    var sequence: UInt32 = 1
    private var legacyQuery = false
    private(set) var usesRefreshQuery = false
    init(device: LANDevice, port: UInt16 = 6668) throws {
        guard let secret = device.key, secret.utf8.count == 16 else { throw LANError.authentication }
        self.device = device; key = Data(secret.utf8)
        deadline = Date().addingTimeInterval(7)
        socket = try LANSocket(udp: false)
        try socket.connectTCP(to: device.ip, port: port, deadline: min(deadline, Date().addingTimeInterval(2)))
        if ["3.4", "3.5"].contains(device.version) { try negotiate() }
    }
    func send(_ payload: Data, command: UInt32) throws {
        let packet = try TuyaLANCodec.encode(payload, command: command, sequence: sequence, key: key, version: device.version)
        sequence &+= 1; try socket.sendTCP(packet, deadline: deadline)
    }
    func receive() throws -> TuyaFrame {
        let prefix = try socket.readTCP(4, deadline: deadline)
        let modern = prefix.uint32(0) == 0x6699
        guard modern || prefix.uint32(0) == 0x55aa else { throw LANError.invalidResponse }
        let header = prefix + (try socket.readTCP(modern ? 14 : 12, deadline: deadline))
        let remaining = Int(header.uint32(modern ? 14 : 12)) + (modern ? 4 : 0)
        guard (8...65500).contains(remaining) else { throw LANError.invalidResponse }
        let packet = header + (try socket.readTCP(remaining, deadline: deadline))
        return try TuyaLANCodec.unpack(packet, key: ["3.4", "3.5"].contains(device.version) ? key : nil)
    }
    private func negotiate() throws {
        let local = try TuyaCrypto.random(16)
        try send(local, command: 3)
        let frame = try receive()
        guard frame.command == 4, frame.returnCode == 0 else { throw LANError.authentication }
        let response = device.version == "3.4" ? try TuyaCrypto.ecb(frame.payload, key: key, decrypt: true) : frame.payload
        guard response.count >= 48, TuyaCrypto.equal(response.section(16, 48), TuyaCrypto.hmac(local, key: key)) else { throw LANError.authentication }
        let remote = Data(response.prefix(16))
        try send(TuyaCrypto.hmac(remote, key: key), command: 5)
        let combined = Data(zip(local, remote).map { $0 ^ $1 })
        if device.version == "3.4" { key = try TuyaCrypto.ecb(combined, key: key, padding: false) }
        else {
            key = try AES.GCM.seal(combined, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: local.prefix(12))).ciphertext
        }
    }
    func readState(refresh: Bool = false, allowRefreshFallback: Bool = true) throws -> [String: Any] {
        deadline = Date().addingTimeInterval(7)
        return try queryState(refresh: refresh, allowRefreshFallback: allowRefreshFallback)
    }
    private func queryState(refresh: Bool = false, allowRefreshFallback: Bool = true,
                            confirming command: [String: Any]? = nil) throws -> [String: Any] {
        let modern = ["3.4", "3.5"].contains(device.version)
        var requestedRefresh = modern && (refresh || allowRefreshFallback && usesRefreshQuery)
        if requestedRefresh {
            try requestRefresh()
        } else if modern { try send(jsonData([:]), command: 16) }
        else {
            var payload: [String: Any] = ["gwId": device.deviceID, "devId": device.deviceID, "uid": device.deviceID, "t": String(Int(Date().timeIntervalSince1970))]
            if device.version == "3.2" || legacyQuery { payload["dps"] = ["1": NSNull(), "2": NSNull(), "3": NSNull(), "4": NSNull(), "5": NSNull(), "20": NSNull(), "21": NSNull(), "22": NSNull(), "23": NSNull(), "24": NSNull()] }
            try send(jsonData(payload), command: device.version == "3.2" || legacyQuery ? 13 : 10)
        }
        var state: [String: Any] = [:]
        var settle: Date?
        do {
            for _ in 0..<12 {
                if let settle, !(try hasResponse(until: settle)) { throw LANError.unconfirmed }
                let part = try receiveDPS()
                state.merge(part) { _, new in new }
                if (try? TuyaBulbSchema(state)) != nil {
                    usesRefreshQuery = requestedRefresh
                    if command.map({ TuyaBulb.confirms($0, dps: state) }) ?? true { return state }
                    // An older status can arrive just before the changed values.
                    if settle == nil { settle = min(deadline, Date().addingTimeInterval(0.35)) }
                } else if modern && allowRefreshFallback && !requestedRefresh && command == nil {
                    // Some devices only acknowledge DP_QUERY_NEW.
                    try requestRefresh()
                    requestedRefresh = true
                }
            }
        } catch TuyaQueryError.legacyQueryRequired {
            // TinyTuya's device22 firmware uses command 13 for a read. Only
            // retry after a successfully decrypted, explicit compatibility error.
            guard device.version == "3.3", !legacyQuery else { throw LANError.unsupported }
            legacyQuery = true
            return try queryState(confirming: command)
        }
        if settle != nil { throw LANError.unconfirmed }
        throw LANError.unsupported
    }
    private func hasResponse(until limit: Date) throws -> Bool {
        do { try socket.ready(Int16(POLLIN), until: limit); return true }
        catch LANError.timeout { return false }
    }
    private func requestRefresh() throws {
        try send(jsonData(["dpId": [1, 2, 3, 4, 5, 20, 21, 22, 23, 24, 25, 26]]), command: 18)
    }
    func receiveDPS() throws -> [String: Any] {
        let frame = try receive()
        guard [7, 8, 10, 13, 16, 18].contains(frame.command) else { return [:] }
        guard frame.returnCode == 0 else {
            if device.version == "3.4" { throw TuyaQueryError.rejected }
            throw LANError.authentication
        }
        if frame.payload.isEmpty { return [:] }
        let body = try TuyaLANCodec.decode(frame.payload, key: key, version: device.version)
        if body.isEmpty { return [:] }
        if String(data: body, encoding: .utf8)?.contains("data unvalid") == true {
            throw device.version == "3.4" ? TuyaQueryError.rejected : TuyaQueryError.legacyQueryRequired
        }
        let row = try jsonObject(body)
        return row["dps"] as? [String: Any] ?? (row["data"] as? [String: Any])?["dps"] as? [String: Any] ?? [:]
    }
    func write(_ command: [String: Any], state: [String: Any]) throws -> [String: Any] {
        deadline = Date().addingTimeInterval(7)
        let modern = ["3.4", "3.5"].contains(device.version)
        let time = Int(Date().timeIntervalSince1970)
        let payload: [String: Any] = modern ? ["protocol": 5, "t": time, "data": ["dps": command]]
            : ["devId": device.deviceID, "uid": device.deviceID, "t": String(time), "dps": command]
        // Explicit values only. A failed write is never automatically replayed.
        try send(jsonData(payload), command: modern ? 13 : 7)
        let changed = command.filter { !TuyaBulb.confirms([$0.key: $0.value], dps: state) }
        let expected = changed.isEmpty ? command : changed
        let notificationDeadline = Date().addingTimeInterval(0.25)
        var observed: [String: Any] = [:]
        for _ in 0..<8 {
            guard try hasResponse(until: notificationDeadline) else { break }
            let part = try receiveDPS(); observed.merge(part) { _, new in new }
            let merged = state.merging(observed) { _, new in new }
            if TuyaBulb.confirms(expected, dps: observed), TuyaBulb.confirms(command, dps: merged) {
                return merged
            }
            if part.isEmpty { break }
        }
        // A bulb may acknowledge only some fields or send nothing until queried.
        let verified = try queryState(refresh: usesRefreshQuery, allowRefreshFallback: device.version != "3.4", confirming: command)
        return state.merging(verified) { _, new in new }
    }
}

// One connection per device identity. DirectLights serializes work for each lamp.
final class Tuya34Connection {
    private let open: (LANDevice) throws -> TuyaLANSession
    private var session: TuyaLANSession?
    private var refreshQuery: Bool?

    init(open: @escaping (LANDevice) throws -> TuyaLANSession = { try TuyaLANSession(device: $0) }) {
        self.open = open
    }

    func read(_ device: LANDevice) throws -> [String: Any] {
        try verifiedState(device).1
    }

    private func verifiedState(_ device: LANDevice) throws -> (TuyaLANSession, [String: Any]) {
        func query(refresh: Bool) throws -> (TuyaLANSession, [String: Any]) {
            let active = try session ?? open(device)
            session = active
            let state = try active.readState(refresh: refresh, allowRefreshFallback: false)
            refreshQuery = active.usesRefreshQuery
            return (active, state)
        }

        let reused = session != nil
        let refresh = refreshQuery ?? true
        do { return try query(refresh: refresh) }
        catch TuyaQueryError.rejected {
            // The authenticated socket is still usable after a query rejection.
            do { return try query(refresh: !refresh) }
            catch TuyaQueryError.rejected { session = nil; throw LANError.unsupported }
            catch { session = nil; throw error }
        }
        catch {
            session = nil
            if case LANError.authentication = error, !reused { throw error }
        }

        // Give single-client firmware time to release the previous socket.
        // After a dropped session, start with the last successful query type.
        Thread.sleep(forTimeInterval: 0.25)
        do { return try query(refresh: reused ? refresh : !refresh) }
        catch { session = nil; throw error }
    }

    func write(_ device: LANDevice, change: LANChange) throws -> [String: Any] {
        let (active, before) = try verifiedState(device)
        let command = try TuyaBulb.command(change, device: device, dps: before)
        do { return try active.write(command, state: before) }
        catch LANError.unconfirmed { throw LANError.unconfirmed }
        catch TuyaQueryError.rejected { throw LANError.unconfirmed }
        catch {
            // A disconnect after transmission leaves the outcome unknown.
            // Use a fresh authenticated read to recover without resending it.
            active.socket.close()
            session = nil
            Thread.sleep(forTimeInterval: 0.25)
            guard let state = try? read(device), TuyaBulb.confirms(command, dps: state) else { throw error }
            return state
        }
    }
}
