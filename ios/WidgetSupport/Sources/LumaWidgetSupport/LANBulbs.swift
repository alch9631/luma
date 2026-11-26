import Foundation
import CoreFoundation

func jsonBool(_ value: Any?) -> Bool? {
    guard let value = value as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { return nil }; return value.boolValue
}
func jsonNumber(_ value: Any?) -> Double? {
    guard let value = value as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(), value.doubleValue.isFinite else { return nil }; return value.doubleValue
}

enum WiZBulb {
    static func light(_ device: LANDevice, pilot: [String: Any]) throws -> LANLight {
        guard let mac = (pilot["mac"] as? String).flatMap(normalizedMAC), "wiz." + mac == device.id,
              let on = jsonBool(pilot["state"]) else { throw LANError.invalidDevice }
        let model = device.model.flatMap { try? jsonObject($0) } ?? [:]
        let range = (model["cctRange"] as? [Int] ?? [2200, 2700, 6500, 6500]).filter { (1000...10000).contains($0) }
        let minimum = range.min() ?? 2200, maximum = range.max() ?? 6500
        let r = Int(bounded(jsonNumber(pilot["r"]) ?? 255, 0, 255))
        let g = Int(bounded(jsonNumber(pilot["g"]) ?? 196, 0, 255))
        let b = Int(bounded(jsonNumber(pilot["b"]) ?? 124, 0, 255))
        let temperatureValue = jsonNumber(pilot["temp"]) ?? 0
        guard (0...10000).contains(temperatureValue) else { throw LANError.invalidResponse }
        let temperature = Int(temperatureValue)
        return LANLight(id: device.id, name: device.name, brand: "WiZ", on: on,
                        brightness: Int(bounded(jsonNumber(pilot["dimming"]) ?? 100, 1, 100)),
                        color: String(format: "#%02x%02x%02x", r, g, b), temperature: temperature > 0 ? temperature : minimum,
                        supportsBrightness: pilot["dimming"] != nil, supportsColor: pilot["r"] != nil || (model["moduleName"] as? String ?? "").contains("RGB"),
                        supportsTemperature: pilot["temp"] != nil || model["cctRange"] != nil,
                        minKelvin: minimum, maxKelvin: maximum, mode: temperature > 0 ? "temperature" : "color",
                        deviceInfo: LANDeviceInfo(ip: device.ip, mac: mac, module: model["moduleName"] as? String,
                                                  firmware: model["fwVersion"] as? String, protocolName: "WiZ UDP"))
    }
    static func command(_ change: LANChange, light: LANLight) throws -> [String: Any] {
        try change.validate()
        if change.on == false { return ["state": false] }
        var params: [String: Any] = [:]
        if let on = change.on { params["state"] = on }
        if let brightness = change.brightness { params["dimming"] = Int(brightness.rounded()) }
        let colorMode = change.mode == "color" || (change.mode == nil && change.color != nil && change.temperature == nil)
        if colorMode, let color = change.color {
            guard light.supportsColor else { throw LANError.unsupported }
            let bytes = RGB.hex(color)
            params["r"] = bytes.0; params["g"] = bytes.1; params["b"] = bytes.2
        } else if colorMode {
            let bytes = RGB.hex(light.color)
            params["r"] = bytes.0; params["g"] = bytes.1; params["b"] = bytes.2
        }
        if !colorMode, let temperature = change.temperature ?? (change.mode == "temperature" ? Double(light.temperature) : nil) {
            guard light.supportsTemperature else { throw LANError.unsupported }
            params["temp"] = Int(bounded(temperature, Double(light.minKelvin), Double(light.maxKelvin)).rounded())
        }
        return params
    }
    static func confirms(_ params: [String: Any], pilot: [String: Any]) -> Bool {
        params.allSatisfy { key, value in
            if let expected = jsonBool(value) { return jsonBool(pilot[key]) == expected }
            return jsonNumber(pilot[key]) == jsonNumber(value)
        }
    }
}

struct RGB {
    var h: Double; var s: Double; var v: Double
    static func hex(_ color: String) -> (Int, Int, Int) {
        let value = UInt32(color.dropFirst(), radix: 16) ?? 0xffc47c
        return (Int(value >> 16 & 255), Int(value >> 8 & 255), Int(value & 255))
    }
    init(hex: String) {
        let (ri, gi, bi) = Self.hex(hex), r = Double(ri) / 255, g = Double(gi) / 255, b = Double(bi) / 255
        let maximum = max(r, g, b), minimum = min(r, g, b), delta = maximum - minimum
        h = 0; s = maximum == 0 ? 0 : delta / maximum; v = maximum
        if delta > 0 {
            if maximum == r { h = 60 * ((g - b) / delta).truncatingRemainder(dividingBy: 6) }
            else if maximum == g { h = 60 * ((b - r) / delta + 2) }
            else { h = 60 * ((r - g) / delta + 4) }
            if h < 0 { h += 360 }
        }
    }
    init(h: Double, s: Double, v: Double) { self.h = h; self.s = s; self.v = v }
    var hex: String {
        let c = v * s, x = c * (1 - abs((h / 60).truncatingRemainder(dividingBy: 2) - 1)), m = v - c
        let channels: [Double] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
        return "#" + channels.map { String(format: "%02x", Int(bounded(($0 + m) * 255, 0, 255).rounded())) }.joined()
    }
}

struct TuyaBulbSchema {
    let power: String; let mode: String; let brightness: String; let temperature: String; let color: String
    let maximum: Double; let minimum: Double
    init(_ dps: [String: Any]) throws {
        if jsonBool(dps["20"]) != nil, dps["21"] is String, jsonNumber(dps["22"]) != nil {
            power = "20"; mode = "21"; brightness = "22"; temperature = "23"; color = "24"; maximum = 1000; minimum = 10
        } else if jsonBool(dps["1"]) != nil, dps["2"] is String, jsonNumber(dps["3"]) != nil {
            power = "1"; mode = "2"; brightness = "3"; temperature = "4"; color = "5"; maximum = 255; minimum = 25
        } else { throw LANError.unsupported }
    }
    func color(_ dps: [String: Any]) -> RGB? {
        guard let value = dps[color] as? String, value.range(of: "^[a-fA-F0-9]+$", options: .regularExpression) != nil else { return nil }
        if maximum == 1000 && value.count == 12 {
            let chars = Array(value)
            return RGB(h: bounded(Double(Int(String(chars[0..<4]), radix: 16) ?? 0), 0, 360),
                       s: bounded(Double(Int(String(chars[4..<8]), radix: 16) ?? 0) / 1000, 0, 1),
                       v: bounded(Double(Int(String(chars[8..<12]), radix: 16) ?? 0) / 1000, 0, 1))
        }
        if maximum == 255 && value.count == 14 { return RGB(hex: "#" + value.prefix(6)) }
        return nil
    }
    func encoded(_ color: RGB) -> String {
        if maximum == 1000 { return String(format: "%04x%04x%04x", Int(color.h.rounded()), Int((color.s * 1000).rounded()), Int((color.v * 1000).rounded())) }
        return String(color.hex.dropFirst()) + String(format: "%04x%02x%02x", Int(color.h.rounded()), Int((color.s * 255).rounded()), Int((color.v * 255).rounded()))
    }
}

enum TuyaBulb {
    static func light(_ device: LANDevice, dps: [String: Any]) throws -> LANLight {
        let schema = try TuyaBulbSchema(dps), hsv = schema.color(dps)
        let colorMode = ["colour", "color"].contains(dps[schema.mode] as? String ?? "")
        var fullColor = hsv; fullColor?.v = 1
        return LANLight(id: device.id, name: device.name, brand: "Tuya", on: jsonBool(dps[schema.power])!,
                        brightness: Int(bounded((colorMode ? hsv?.v : nil).map { $0 * 100 } ?? (jsonNumber(dps[schema.brightness])! / schema.maximum * 100), 1, 100).rounded()),
                        color: fullColor?.hex ?? "#ffc47c",
                        temperature: device.minKelvin + Int((bounded((jsonNumber(dps[schema.temperature]) ?? 0) / schema.maximum, 0, 1) * Double(device.maxKelvin - device.minKelvin)).rounded()),
                        supportsColor: dps[schema.color] is String, supportsTemperature: jsonNumber(dps[schema.temperature]) != nil,
                        minKelvin: device.minKelvin, maxKelvin: device.maxKelvin, mode: colorMode ? "color" : "temperature",
                        deviceInfo: LANDeviceInfo(ip: device.ip, mac: device.mac, module: "Tuya bulb", protocolName: "Tuya \(device.version) TCP"))
    }
    static func command(_ change: LANChange, device: LANDevice, dps: [String: Any]) throws -> [String: Any] {
        try change.validate()
        let schema = try TuyaBulbSchema(dps), light = try light(device, dps: dps)
        if change.on == false { return [schema.power: false] }
        var result: [String: Any] = [schema.power: change.on ?? light.on]
        if change.mode == "color" || (change.mode == nil && change.color != nil && change.temperature == nil) {
            guard light.supportsColor else { throw LANError.unsupported }
            var hsv = RGB(hex: change.color ?? light.color); hsv.v = (change.brightness ?? Double(light.brightness)) / 100
            result[schema.mode] = "colour"; result[schema.color] = schema.encoded(hsv)
        } else if change.temperature != nil || change.mode == "temperature" {
            guard light.supportsTemperature else { throw LANError.unsupported }
            result[schema.mode] = "white"
            result[schema.temperature] = Int((bounded(((change.temperature ?? Double(light.temperature)) - Double(device.minKelvin)) / Double(device.maxKelvin - device.minKelvin), 0, 1) * schema.maximum).rounded())
            if let brightness = change.brightness { result[schema.brightness] = Int(bounded(brightness / 100 * schema.maximum, schema.minimum, schema.maximum).rounded()) }
        } else if let brightness = change.brightness {
            if light.mode == "color", var hsv = schema.color(dps) { hsv.v = brightness / 100; result[schema.color] = schema.encoded(hsv) }
            else { result[schema.brightness] = Int(bounded(brightness / 100 * schema.maximum, schema.minimum, schema.maximum).rounded()) }
        }
        return result
    }
    static func confirms(_ command: [String: Any], dps: [String: Any]) -> Bool {
        command.allSatisfy { key, value in
            if let value = jsonBool(value) { return jsonBool(dps[key]) == value }
            if let value = value as? String {
                guard let observed = dps[key] as? String else { return false }
                if ["21", "2"].contains(key), value == "colour" { return ["colour", "color"].contains(observed) }
                if ["24", "5"].contains(key) { return observed.lowercased() == value.lowercased() }
                return observed == value
            }
            return jsonNumber(dps[key]) == jsonNumber(value)
        }
    }
}
