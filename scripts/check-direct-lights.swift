import Foundation

@main
struct CheckDirectLights {
    static func main() async {
        do {
            if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--tuya-persistent", let port = UInt16(CommandLine.arguments[2]) {
                var device = LANDevice(id: "tuya.testdevice12345", ip: "127.0.0.1", vendor: "Tuya", version: "3.4", name: "Fixture bulb")
                device.key = "0123456789abcdef"
                let connection = Tuya34Connection { try TuyaLANSession(device: $0, port: port) }
                let before = try connection.read(device)
                guard jsonBool(before["20"]) == false else { throw LANError.invalidResponse }
                if CommandLine.arguments[3] == "reuse" { try await Task.sleep(nanoseconds: 7_100_000_000) }
                let after = try connection.write(device, change: LANChange(on: true))
                guard jsonBool(after["20"]) == true else { throw LANError.unconfirmed }
                if CommandLine.arguments[3] == "rapid" {
                    let off = try connection.write(device, change: LANChange(on: false))
                    let on = try connection.write(device, change: LANChange(on: true))
                    guard jsonBool(off["20"]) == false, jsonBool(on["20"]) == true else { throw LANError.unconfirmed }
                    let blue = try connection.write(device, change: LANChange(on: true, color: "#0000ff", mode: "color"))
                    let light = try TuyaBulb.light(device, dps: blue)
                    guard light.mode == "color", light.color == "#0000ff", light.brightness == 50 else { throw LANError.unconfirmed }
                    do {
                        _ = try connection.write(device, change: LANChange(on: true, color: "#ff0000", mode: "color"))
                        throw LANError.invalidResponse
                    } catch LANError.unconfirmed { }
                    let final = try connection.write(device, change: LANChange(on: false))
                    guard jsonBool(final["20"]) == false else { throw LANError.unconfirmed }
                }
                return
            }
            if CommandLine.arguments.count == 5, CommandLine.arguments[1] == "--tuya-session", let port = UInt16(CommandLine.arguments[3]) {
                var device = LANDevice(id: "tuya.testdevice12345", ip: "127.0.0.1", vendor: "Tuya", version: CommandLine.arguments[2], name: "Fixture bulb")
                device.key = "0123456789abcdef"
                let reject = CommandLine.arguments[4] == "reject"
                do {
                    let session = try TuyaLANSession(device: device, port: port)
                    if reject { throw NSError(domain: "Fixture", code: 1, userInfo: [NSLocalizedDescriptionKey: "An invalid handshake was accepted"]) }
                    let before = try session.readState(refresh: CommandLine.arguments[4] == "refresh-only")
                    let command = try TuyaBulb.command(LANChange(on: true), device: device, dps: before)
                    let after = try session.write(command, state: before)
                    guard jsonBool(after[try TuyaBulbSchema(before).power]) == true else { throw LANError.unconfirmed }
                } catch {
                    if !reject { throw error }
                    if (error as NSError).domain == "Fixture" { throw error }
                    guard case LANError.authentication = error else { throw error }
                }
                print("Native Tuya \(device.version) socket session passed (\(reject ? "rejected invalid handshake" : "verified state and command")).")
                return
            }
            try await DirectLightsChecks.runAll()
            print("Direct iPhone networking: \(DirectLightsChecks.assertions) native checks passed.")
        } catch {
            FileHandle.standardError.write(Data("Direct iPhone check failed: \(error)\n".utf8))
            exit(1)
        }
    }
}
