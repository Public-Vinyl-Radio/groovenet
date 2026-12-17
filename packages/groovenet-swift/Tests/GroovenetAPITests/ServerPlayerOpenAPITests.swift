import Foundation
@testable import GroovenetAPI
import XCTest

/// Every players endpoint the Swift client calls exists in the app's OpenAPI
/// document with that verb, and every command validates against its schema.
/// Run `just generate-spec` first; set GROOVENET_REQUIRE_OPENAPI=1 to fail
/// instead of skipping when the document is missing (it is never committed).
final class ServerPlayerOpenAPITests: XCTestCase {
    private func loadSpec() throws -> [String: Any] {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // GroovenetAPITests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // groovenet-swift
            .deletingLastPathComponent() // packages
            .deletingLastPathComponent() // repo root
        let url = root.appendingPathComponent("openapi-generated.json")
        guard let data = try? Data(contentsOf: url) else {
            if ProcessInfo.processInfo.environment["GROOVENET_REQUIRE_OPENAPI"] == "1" {
                XCTFail("Run just generate-spec before the required OpenAPI contract check")
            }
            throw XCTSkip("Run just generate-spec to check paths/verbs against the app contract")
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testEveryEndpointExistsWithItsVerb() async throws {
        let spec = try loadSpec()
        let paths = try XCTUnwrap(spec["paths"] as? [String: [String: Any]])
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PlayerStubProtocol.self]
        PlayerStubProtocol.requests = []
        PlayerStubProtocol.handler = { _ in (500, "{}") }
        defer {
            PlayerStubProtocol.handler = nil
            PlayerStubProtocol.requests = []
        }
        let client = ServerPlayerClient(serverURL: URL(string: "https://app.test")!, session: URLSession(configuration: configuration))
        _ = try? await client.list()
        _ = try? await client.get("lounge")
        _ = try? await client.devices("lounge")
        _ = try? await client.command("lounge", ServerPlayerCommandRequest(.pause))
        do { for try await _ in client.events("lounge") {} } catch {}
        do { for try await _ in client.allEvents() {} } catch {}
        let calls = PlayerStubProtocol.requests.map { ($0.httpMethod ?? "GET", $0.url?.path ?? "") }
        XCTAssertEqual(calls.count, 6)

        for (method, path) in calls {
            let match = paths.first { template, operations in
                guard operations[method.lowercased()] != nil else { return false }
                let pattern = "^" + NSRegularExpression.escapedPattern(for: template)
                    .replacingOccurrences(of: #"\\\{[^}]+\\\}"#, with: "[^/]+", options: .regularExpression) + "$"
                return path.range(of: pattern, options: .regularExpression) != nil
            }
            XCTAssertNotNil(match, "\(method) \(path) is missing from OpenAPI")
        }
    }

    func testEveryCommandValidatesAgainstTheDocumentedRequestBody() throws {
        let spec = try loadSpec()
        let schemas = try XCTUnwrap((spec["components"] as? [String: Any])?["schemas"] as? [String: Any])
        let command = try XCTUnwrap(schemas["ServerPlayerCommand"])
        let validator = SchemaValidator(schemas: schemas)
        for (value, _) in commandCases {
            for revision in [nil, 3] {
                let body = try JSONSerialization.jsonObject(
                    with: JSONEncoder().encode(ServerPlayerCommandRequest(value, expectedRevision: revision))
                )
                XCTAssertTrue(validator.validate(body, command), "\(value) does not match ServerPlayerCommand")
            }
        }
        XCTAssertFalse(validator.validate(["type": "pause", "extra": 1], command), "the validator rejects extra keys")
    }

    func testDecodingFixturesMatchTheDocumentedResponses() throws {
        let spec = try loadSpec()
        let schemas = try XCTUnwrap((spec["components"] as? [String: Any])?["schemas"] as? [String: Any])
        let validator = SchemaValidator(schemas: schemas)
        let fixtures = [
            ("ServerPlayer", playerJSON),
            ("ServerPlayerList", #"{"players":[\#(playerJSON)]}"#),
            ("ServerPlayerDeviceList", #"{"devices":[\#(deviceJSON)]}"#),
            ("ServerPlayerCommandResult", #"{"player":\#(playerJSON)}"#),
        ]
        for (name, fixture) in fixtures {
            let body = try JSONSerialization.jsonObject(with: Data(fixture.utf8))
            XCTAssertTrue(validator.validate(body, try XCTUnwrap(schemas[name])), "fixture does not match \(name)")
        }
    }
}

/// The slice of JSON Schema the generated document uses.
private struct SchemaValidator {
    let schemas: [String: Any]

    func validate(_ value: Any, _ schema: Any) -> Bool {
        guard let schema = schema as? [String: Any] else { return true }
        if let ref = schema["$ref"] as? String {
            guard let name = ref.split(separator: "/").last, let target = schemas[String(name)] else { return false }
            return validate(value, target)
        }
        if let options = schema["oneOf"] as? [Any] {
            if options.filter({ validate(value, $0) }).count != 1 { return false }
        }
        if let options = schema["anyOf"] as? [Any], !options.contains(where: { validate(value, $0) }) { return false }
        if let options = schema["allOf"] as? [Any], !options.allSatisfy({ validate(value, $0) }) { return false }
        if let constant = schema["const"], !(constant as AnyObject).isEqual(value) { return false }
        if let choices = schema["enum"] as? [Any], !choices.contains(where: { ($0 as AnyObject).isEqual(value) }) { return false }
        if let type = schema["type"] {
            let types = (type as? [String]) ?? [type as? String].compactMap { $0 }
            if !types.contains(where: { matches(value, $0) }) { return false }
        }
        if let object = value as? [String: Any] {
            let properties = schema["properties"] as? [String: Any] ?? [:]
            for key in schema["required"] as? [String] ?? [] where object[key] == nil { return false }
            if (schema["additionalProperties"] as? Bool) == false, object.keys.contains(where: { properties[$0] == nil }) {
                return false
            }
            for (key, item) in object {
                if let property = properties[key], !validate(item, property) { return false }
            }
        }
        if let array = value as? [Any] {
            if let minimum = schema["minItems"] as? Int, array.count < minimum { return false }
            if let items = schema["items"], !array.allSatisfy({ validate($0, items) }) { return false }
        }
        if let number = value as? NSNumber, !(value is Bool) {
            if let minimum = schema["minimum"] as? Double, number.doubleValue < minimum { return false }
            if let maximum = schema["maximum"] as? Double, number.doubleValue > maximum { return false }
        }
        if let string = value as? String, let minimum = schema["minLength"] as? Int, string.count < minimum { return false }
        return true
    }

    private func matches(_ value: Any, _ type: String) -> Bool {
        let isBool = (value as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() } ?? false
        switch type {
        case "object": return value is [String: Any]
        case "array": return value is [Any]
        case "string": return value is String
        case "boolean": return isBool
        case "integer": return !isBool && (value as? NSNumber).map { $0.doubleValue.rounded() == $0.doubleValue } == true
        case "number": return !isBool && value is NSNumber
        case "null": return value is NSNull
        default: return true
        }
    }
}
