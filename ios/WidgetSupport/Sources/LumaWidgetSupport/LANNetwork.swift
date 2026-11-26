import Foundation
import Darwin

struct LANSubnet: Equatable, Sendable {
    let address: String
    let mask: String
    static func number(_ ip: String) -> UInt32? {
        let parts = ip.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return nil }
        var value: UInt32 = 0
        for part in parts {
            guard let n = UInt8(part), String(n) == part else { return nil }
            value = value << 8 | UInt32(n)
        }
        return value
    }
    static func string(_ value: UInt32) -> String { [24, 16, 8, 0].map { String((value >> $0) & 255) }.joined(separator: ".") }
    static func isPrivate(_ ip: String) -> Bool {
        guard let n = number(ip) else { return false }
        return n >> 24 == 10 || n >> 20 == 0xac1 || n >> 16 == 0xc0a8
    }
    var broadcast: String { Self.string(Self.number(address)! | ~Self.number(mask)!) }
    func contains(_ ip: String) -> Bool {
        guard Self.isPrivate(ip), let ip = Self.number(ip), let own = Self.number(address), let mask = Self.number(mask) else { return false }
        return ip & mask == own & mask && ip != own & mask && ip != own | ~mask
    }
    var hosts: [String] {
        guard let own = Self.number(address), let mask = Self.number(mask), (~mask &+ 1).nonzeroBitCount == 1,
              mask != UInt32.max else { return [] }
        // Bound discovery on unusually large LANs to the phone's current /22.
        // Saved bulbs elsewhere on the same subnet are still read individually.
        let scanMask = mask | 0xfffffc00
        let first = own & scanMask, last = own | ~scanMask
        guard last > first + 1 else { return [] }
        return ((first + 1)..<last).filter { $0 != own }.map(Self.string)
    }
    static func current() throws -> LANSubnet {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0 else { throw LANError.wifi }
        defer { freeifaddrs(list) }
        var cursor = list
        while let item = cursor {
            defer { cursor = item.pointee.ifa_next }
            let value = item.pointee
            guard String(cString: value.ifa_name) == "en0", let addr = value.ifa_addr,
                  addr.pointee.sa_family == UInt8(AF_INET), let netmask = value.ifa_netmask,
                  value.ifa_flags & UInt32(IFF_UP) != 0 else { continue }
            func ip(_ pointer: UnsafeMutablePointer<sockaddr>) -> String {
                var addr = UnsafeRawPointer(pointer).assumingMemoryBound(to: sockaddr_in.self).pointee.sin_addr
                var bytes = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
                inet_ntop(AF_INET, &addr, &bytes, socklen_t(bytes.count))
                return String(cString: bytes)
            }
            let address = ip(addr)
            if isPrivate(address) { return LANSubnet(address: address, mask: ip(netmask)) }
        }
        throw LANError.wifi
    }
}

func socketError() -> LANError { [EACCES, EPERM, EHOSTUNREACH].contains(errno) ? .permission : .timeout }

func socketAddress(_ ip: String, port: UInt16) -> sockaddr_in {
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size); addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    ip.withCString { _ = inet_pton(AF_INET, $0, &addr.sin_addr) }
    return addr
}

struct LANPacket {
    let data: Data
    let ip: String
    let port: UInt16
}

final class LANSocket {
    private(set) var fd: Int32
    init(udp: Bool, address: String = "0.0.0.0", port: UInt16 = 0, broadcast: Bool = false) throws {
        fd = socket(AF_INET, udp ? SOCK_DGRAM : SOCK_STREAM, 0)
        guard fd >= 0 else { throw socketError() }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout.size(ofValue: yes)))
        if udp {
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout.size(ofValue: yes)))
            if broadcast { setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout.size(ofValue: yes))) }
            var addr = socketAddress(address, port: port)
            let result = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
            if result != 0 { let error = socketError(); Darwin.close(fd); fd = -1; throw error }
        }
        _ = fcntl(fd, F_SETFL, O_NONBLOCK)
    }
    deinit { close() }
    func close() {
        guard fd >= 0 else { return }
        Darwin.close(fd)
        fd = -1
    }
    func ready(_ events: Int16, until deadline: Date) throws {
        while deadline.timeIntervalSinceNow > 0 {
            var item = pollfd(fd: fd, events: events, revents: 0)
            let remaining = deadline.timeIntervalSinceNow
            let result = poll(&item, 1, Int32(max(1, min(remaining * 1000, 3000))))
            // A poll slice expiring is not the session deadline. Some Tuya
            // bulbs take more than three seconds to return their initial state.
            if result == 0 || (result < 0 && errno == EINTR) { continue }
            guard result > 0, item.revents & Int16(POLLERR | POLLNVAL) == 0 else { throw socketError() }
            guard item.revents & events != 0 else { throw LANError.timeout }
            return
        }
        throw LANError.timeout
    }
    func sendUDP(_ data: Data, to ip: String, port: UInt16) throws {
        var addr = socketAddress(ip, port: port)
        let result = data.withUnsafeBytes { bytes in
            withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                sendto(fd, bytes.baseAddress, bytes.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            } }
        }
        guard result == data.count else { throw socketError() }
    }
    func receiveUDP() -> LANPacket? {
        var bytes = [UInt8](repeating: 0, count: 8193), addr = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let count = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { recvfrom(fd, &bytes, bytes.count, 0, $0, &length) } }
        guard count > 0 && count <= 8192 else { return nil }
        var ip = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
        inet_ntop(AF_INET, &addr.sin_addr, &ip, socklen_t(ip.count))
        return LANPacket(data: Data(bytes.prefix(count)), ip: String(cString: ip), port: UInt16(bigEndian: addr.sin_port))
    }
    func connectTCP(to ip: String, port: UInt16 = 6668, deadline: Date) throws {
        var addr = socketAddress(ip, port: port)
        let result = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        if result != 0 && errno != EINPROGRESS { throw socketError() }
        try ready(Int16(POLLOUT), until: deadline)
        var error: Int32 = 0, size = socklen_t(MemoryLayout<Int32>.size)
        getsockopt(fd, SOL_SOCKET, SO_ERROR, &error, &size)
        guard error == 0 else { throw [EACCES, EPERM, EHOSTUNREACH].contains(error) ? LANError.permission : LANError.timeout }
    }
    func sendTCP(_ data: Data, deadline: Date) throws {
        var offset = 0
        while offset < data.count {
            try ready(Int16(POLLOUT), until: deadline)
            let count = data.withUnsafeBytes { send(fd, $0.baseAddress!.advanced(by: offset), data.count - offset, 0) }
            guard count > 0 else { throw socketError() }; offset += count
        }
    }
    func readTCP(_ size: Int, deadline: Date) throws -> Data {
        guard (1...65536).contains(size) else { throw LANError.invalidResponse }
        var data = Data()
        while data.count < size {
            try ready(Int16(POLLIN), until: deadline)
            var bytes = [UInt8](repeating: 0, count: size - data.count)
            let count = recv(fd, &bytes, bytes.count, 0)
            guard count > 0 else { throw LANError.timeout }
            data.append(contentsOf: bytes.prefix(count))
        }
        return data
    }
}
