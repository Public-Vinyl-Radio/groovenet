import Foundation
import GroovenetAPI
import XCTest

final class BearerTokenTests: XCTestCase {
    override func tearDown() {
        APICredentials.provider = nil
        BearerStub.handler = nil
        super.tearDown()
    }

    func testSendsBearerHeaderFromTheExplicitProvider() async throws {
        var seen: String?
        let client = bearerClient(token: { _ in "secret-1" }) { request in
            seen = request.value(forHTTPHeaderField: "Authorization")
            return (200, "{}")
        }
        _ = try await client.rawRequest(path: "/api/home")
        XCTAssertEqual(seen, "Bearer secret-1")
    }

    func testFallsBackToTheGlobalProviderWithTheServerURL() async throws {
        var asked: URL?
        APICredentials.provider = { url in asked = url; return "global" }
        var seen: String?
        let client = makeClient { request in
            seen = request.value(forHTTPHeaderField: "Authorization")
            return (200, "{}")
        }
        _ = try await client.rawRequest(path: "/api/home")
        XCTAssertEqual(seen, "Bearer global")
        XCTAssertEqual(asked, URL(string: "https://groovenet.test"))
    }

    func testSendsNoHeaderWhenUnpairedOrTheTokenIsEmpty() async throws {
        for token in [nil, ""] as [String?] {
            var header: String? = "unset"
            let client = bearerClient(token: { _ in token }) { request in
                header = request.value(forHTTPHeaderField: "Authorization")
                return (200, "{}")
            }
            _ = try await client.rawRequest(path: "/api/home")
            XCTAssertNil(header)
        }
    }

    func testRejectedTokenIsUnauthorizedAndNotified() async {
        let client = bearerClient(token: { _ in "stale" }) { _ in (401, "nope") }
        let notified = expectation(forNotification: .apiTokenRejected, object: nil)
        do {
            _ = try await client.rawRequest(path: "/api/players")
            XCTFail("expected unauthorized")
        } catch APIError.unauthorized {
            XCTAssertTrue(APIError.unauthorized.localizedDescription.contains("Pair again"))
        } catch {
            XCTFail("unexpected \(error)")
        }
        await fulfillment(of: [notified], timeout: 1)
    }

    func testA401WithoutATokenStaysAServerError() async {
        let client = makeClient { _ in (401, "login") }
        do {
            _ = try await client.rawRequest(path: "/api/players")
            XCTFail("expected an error")
        } catch let APIError.serverError(status, _) {
            XCTAssertEqual(status, 401)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testFetchTokenIdentityDecodesProfileAndScope() async throws {
        let client = bearerClient(token: { _ in "t" }) { request in
            XCTAssertEqual(request.url?.path, "/api/profiles/me")
            return (200, #"{"user":{"id":"u1","name":"Sam","is_owner":false},"scope":"write"}"#)
        }
        let identity = try await client.fetchTokenIdentity()
        XCTAssertEqual(identity.user.id, "u1")
        XCTAssertEqual(identity.user.name, "Sam")
        XCTAssertEqual(identity.scope, "write")
    }

    private func bearerClient(
        token: APICredentials.Provider? = nil,
        handler: @escaping (URLRequest) throws -> (Int, String)
    ) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [BearerStub.self]
        BearerStub.handler = handler
        return APIClient(
            serverURL: URL(string: "https://groovenet.test")!,
            session: URLSession(configuration: configuration),
            tokenProvider: token
        )
    }
}

private final class BearerStub: URLProtocol {
    static var handler: ((URLRequest) throws -> (Int, String))?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            let (status, body) = try XCTUnwrap(Self.handler)(request)
            let response = try XCTUnwrap(HTTPURLResponse(
                url: try XCTUnwrap(request.url), statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil))
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
    override func stopLoading() {}
}
