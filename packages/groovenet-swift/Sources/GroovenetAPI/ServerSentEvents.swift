import Foundation

/// One dispatched server-sent event.
public struct ServerSentEvent: Equatable, Sendable {
    /// The `event:` field, or "message" when the server named none.
    public var name: String
    public var data: String

    public init(name: String = "message", data: String) {
        self.name = name
        self.data = data
    }
}

/// A byte-at-a-time parser for `text/event-stream`, per the HTML spec's
/// interpretation rules. It splits lines itself because
/// `URLSession.AsyncBytes.lines` drops the blank lines that end each event.
public struct ServerSentEventParser: Sendable {
    private var line: [UInt8] = []
    private var afterCarriageReturn = false
    private var name = ""
    private var data = ""
    private var hasData = false

    public init() {}

    /// Feeds one byte; returns an event when it completes one.
    public mutating func consume(_ byte: UInt8) -> ServerSentEvent? {
        switch byte {
        case UInt8(ascii: "\n"):
            if afterCarriageReturn {
                afterCarriageReturn = false
                return nil
            }
            return endLine()
        case UInt8(ascii: "\r"):
            afterCarriageReturn = true
            return endLine()
        default:
            afterCarriageReturn = false
            line.append(byte)
            return nil
        }
    }

    /// Feeds a chunk; returns every event it completes, in order.
    public mutating func consume<S: Sequence>(_ bytes: S) -> [ServerSentEvent] where S.Element == UInt8 {
        bytes.compactMap { consume($0) }
    }

    private mutating func endLine() -> ServerSentEvent? {
        let text = String(decoding: line, as: UTF8.self)
        line.removeAll(keepingCapacity: true)
        if text.isEmpty { return dispatch() }
        if text.hasPrefix(":") { return nil }
        let field: Substring
        var value: Substring
        if let colon = text.firstIndex(of: ":") {
            field = text[..<colon]
            value = text[text.index(after: colon)...]
            if value.hasPrefix(" ") { value = value.dropFirst() }
        } else {
            field = Substring(text)
            value = ""
        }
        switch field {
        case "event":
            name = String(value)
        case "data":
            data += hasData ? "\n" + value : String(value)
            hasData = true
        default:
            break // id, retry and unknown fields: nothing a session uses.
        }
        return nil
    }

    private mutating func dispatch() -> ServerSentEvent? {
        defer {
            name = ""
            data = ""
            hasData = false
        }
        guard hasData else { return nil }
        return ServerSentEvent(name: name.isEmpty ? "message" : name, data: data)
    }
}
