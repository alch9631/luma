import Foundation
import CommonCrypto
import CryptoKit
import Security

// Independent Swift implementation of the Tuya LAN formats documented by
// TinyTuya. Compatibility fixtures are generated with TinyTuya 1.20.0.

extension Data {
    func uint32(_ offset: Int) -> UInt32 {
        let bytes = [UInt8](self)
        return bytes[offset..<offset + 4].reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
    }
    mutating func append32(_ value: UInt32) { append(contentsOf: [UInt8(value >> 24), UInt8((value >> 16) & 255), UInt8((value >> 8) & 255), UInt8(value & 255)]) }
    func section(_ start: Int, _ end: Int) -> Data { Data(dropFirst(start).prefix(end - start)) }
}

enum TuyaCrypto {
    static let announcementKey = Data(Insecure.MD5.hash(data: Data("yGAdlopoPVldABfn".utf8)))
    static func random(_ count: Int) throws -> Data {
        var data = Data(count: count)
        let status = data.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, count, $0.baseAddress!) }
        guard status == errSecSuccess else { throw LANError.authentication }; return data
    }
    static func hmac(_ data: Data, key: Data) -> Data { Data(HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key))) }
    static func ecb(_ data: Data, key: Data, decrypt: Bool = false, padding: Bool = true) throws -> Data {
        guard key.count == 16, !data.isEmpty else { throw LANError.authentication }
        var output = [UInt8](repeating: 0, count: data.count + 16), written = 0
        let capacity = output.count
        let status = key.withUnsafeBytes { keyBytes in data.withUnsafeBytes { bytes in
            CCCrypt(CCOperation(decrypt ? kCCDecrypt : kCCEncrypt), CCAlgorithm(kCCAlgorithmAES),
                    CCOptions(kCCOptionECBMode | (padding ? kCCOptionPKCS7Padding : 0)),
                    keyBytes.baseAddress, key.count, nil, bytes.baseAddress, data.count, &output, capacity, &written)
        } }
        guard status == kCCSuccess else { throw LANError.authentication }
        return Data(output.prefix(written))
    }
    static func crc(_ data: Data) -> UInt32 {
        var value: UInt32 = 0xffffffff
        for byte in data {
            value ^= UInt32(byte)
            for _ in 0..<8 { value = value >> 1 ^ (value & 1 == 1 ? 0xedb88320 : 0) }
        }
        return value ^ 0xffffffff
    }
    static func equal(_ a: Data, _ b: Data) -> Bool {
        guard a.count == b.count else { return false }
        return zip(a, b).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
    }
}

struct TuyaFrame {
    let command: UInt32
    let payload: Data
    let sequence: UInt32
    let returnCode: UInt32
}

enum TuyaLANCodec {
    static let noHeader: Set<UInt32> = [3, 4, 5, 9, 10, 16, 18, 64]
    static func pack(_ payload: Data, command: UInt32, sequence: UInt32, key: Data?, gcm: Bool = false, nonce: Data? = nil) throws -> Data {
        var header = Data()
        if gcm {
            guard let key else { throw LANError.authentication }
            header.append32(0x6699); header.append(contentsOf: [0, 0]); header.append32(sequence)
            header.append32(command); header.append32(UInt32(payload.count + 28))
            let iv = try nonce ?? TuyaCrypto.random(12)
            let box = try AES.GCM.seal(payload, using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: iv), authenticating: header.dropFirst(4))
            var frame = header + iv + box.ciphertext + box.tag; frame.append32(0x9966); return frame
        }
        header.append32(0x55aa); header.append32(sequence); header.append32(command)
        header.append32(UInt32(payload.count + (key == nil ? 8 : 36)))
        var frame = header + payload
        if let key { frame.append(TuyaCrypto.hmac(frame, key: key)) }
        else { frame.append32(TuyaCrypto.crc(frame)) }
        frame.append32(0xaa55); return frame
    }
    static func unpack(_ data: Data, key: Data?, response: Bool = true) throws -> TuyaFrame {
        guard data.count >= 24 && data.count <= 65536 else { throw LANError.invalidResponse }
        if data.uint32(0) == 0x6699 {
            guard data.count >= 50, let key, data[4] == 0, data[5] == 0,
                  Int(data.uint32(14)) + 22 == data.count, data.uint32(data.count - 4) == 0x9966 else { throw LANError.invalidResponse }
            let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: data.section(18, 30)),
                                            ciphertext: data.section(30, data.count - 20), tag: data.section(data.count - 20, data.count - 4))
            var payload = try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: data.section(4, 18))
            guard !response || payload.count >= 4 else { throw LANError.invalidResponse }
            let returnCode = response ? payload.uint32(0) : 0
            if response { payload = Data(payload.dropFirst(4)) }
            return TuyaFrame(command: data.uint32(10), payload: payload, sequence: data.uint32(6), returnCode: returnCode)
        }
        let tail = key == nil ? 8 : 36
        guard data.uint32(0) == 0x55aa, data.count >= 16 + tail + (response ? 4 : 0),
              Int(data.uint32(12)) + 16 == data.count, data.uint32(data.count - 4) == 0xaa55 else { throw LANError.invalidResponse }
        let signed = Data(data.prefix(data.count - tail))
        if let key {
            guard TuyaCrypto.equal(TuyaCrypto.hmac(signed, key: key), data.section(data.count - 36, data.count - 4)) else { throw LANError.authentication }
        } else { guard TuyaCrypto.crc(signed) == data.uint32(data.count - 8) else { throw LANError.invalidResponse } }
        return TuyaFrame(command: data.uint32(8), payload: data.section(response ? 20 : 16, data.count - tail),
                         sequence: data.uint32(4), returnCode: response ? data.uint32(16) : 0)
    }
    static func encode(_ payload: Data, command: UInt32, sequence: UInt32, key: Data, version: String) throws -> Data {
        var body = payload
        let header = Data(version.utf8) + Data(repeating: 0, count: 12)
        if version == "3.5" || version == "3.4" {
            if !noHeader.contains(command) { body = header + body }
            if version == "3.5" { return try pack(body, command: command, sequence: sequence, key: key, gcm: true) }
            body = try TuyaCrypto.ecb(body, key: key)
        } else if version == "3.3" || version == "3.2" {
            body = try TuyaCrypto.ecb(body, key: key)
            if !noHeader.contains(command) { body = header + body }
        } else if command == 7 {
            body = Data(try TuyaCrypto.ecb(body, key: key).base64EncodedString().utf8)
            let hash = Insecure.MD5.hash(data: Data("data=".utf8) + body + Data("||lpv=3.1||".utf8) + key).map { String(format: "%02x", $0) }.joined()
            body = Data(("3.1" + String(hash.dropFirst(8).prefix(16))).utf8) + body
        }
        return try pack(body, command: command, sequence: sequence, key: version == "3.4" ? key : nil)
    }
    static func decode(_ payload: Data, key: Data, version: String) throws -> Data {
        if payload.isEmpty { return payload }
        var body = payload
        if version == "3.4" { body = try TuyaCrypto.ecb(body, key: key, decrypt: true) }
        if body.starts(with: Data("3.1".utf8)) {
            guard body.count > 19 else { throw LANError.invalidResponse }
            let base64 = Data(body.dropFirst(19))
            let hash = Insecure.MD5.hash(data: Data("data=".utf8) + base64 + Data("||lpv=3.1||".utf8) + key).map { String(format: "%02x", $0) }.joined()
            guard TuyaCrypto.equal(body.section(3, 19), Data(hash.dropFirst(8).prefix(16).utf8)),
                  let encoded = Data(base64Encoded: base64) else { throw LANError.authentication }
            return try TuyaCrypto.ecb(encoded, key: key, decrypt: true)
        }
        if body.starts(with: Data(version.utf8)) {
            guard body.count >= 15 else { throw LANError.invalidResponse }; body = Data(body.dropFirst(15))
        }
        if version == "3.2" || version == "3.3" { body = try TuyaCrypto.ecb(body, key: key, decrypt: true) }
        return body
    }
    static func announcement(_ data: Data) -> [String: Any]? {
        do {
            guard (16...8192).contains(data.count) else { return nil }
            var body: Data
            if data.uint32(0) == 0x6699 {
                let frame = try unpack(data, key: TuyaCrypto.announcementKey, response: false)
                guard [0, 19, 35, 37].contains(frame.command) else { return nil }; body = frame.payload
            } else if data.uint32(0) == 0x55aa {
                let frame = try unpack(data, key: nil)
                guard frame.returnCode == 0, [0, 19, 35, 37].contains(frame.command) else { return nil }; body = frame.payload
                if body.first != 123 { body = try TuyaCrypto.ecb(body, key: TuyaCrypto.announcementKey, decrypt: true) }
            } else {
                body = data.first == 123 ? data : try TuyaCrypto.ecb(data, key: TuyaCrypto.announcementKey, decrypt: true)
            }
            if body.count > 4 && body.uint32(0) == 0 { body = Data(body.dropFirst(4)) }
            while body.last == 0 { body.removeLast() }
            return try jsonObject(body)
        } catch { return nil }
    }
    static func discoveryRequest(address: String) throws -> Data {
        guard LANSubnet.isPrivate(address) else { throw LANError.wifi }
        return try pack(jsonData(["from": "app", "ip": address]), command: 37, sequence: 0, key: TuyaCrypto.announcementKey, gcm: true)
    }
}
