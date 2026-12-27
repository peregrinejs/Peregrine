@testable import Peregrine
import WebKit
import XCTest

/// Fetches files from a real web view, since WebKit decides which URLs reach
/// the servers.
@available(iOS 15, *)
@MainActor
final class WebViewFileAccessTests: XCTestCase {
    func testWebContentCannotReadFilesOutsideFolders() async throws {
        let folder = try TemporaryFolder()
        defer { try? folder.remove() }
        try folder.write("photo", to: "photos/a.txt")

        let photos = folder.root.appendingPathComponent("photos")
        let frame = WebFrame(
            configuration: WebFrame.Configuration(
                baseURL: folder.served,
                pathHandlers: ["photos": InternalStoragePathHandler(directory: photos)]
            )
        )

        let loaded = expectation(
            for: NSPredicate { _, _ in
                frame.webView.url != nil && !frame.webView.isLoading
            },
            evaluatedWith: nil
        )
        frame.loadBaseURL()
        await fulfillment(of: [loaded], timeout: 60)

        let app = "app:///"
        let user = "peregrine:///__user__/photos/"

        // The routes work, so a 404 below is not for some other reason.
        try await assertFetch(app + "index.html", in: frame, returns: "200 index")
        try await assertFetch(user + "a.txt", in: frame, returns: "200 photo")

        try await assertFetch(app + "..%2Fsecret.txt", in: frame, returns: "404 Not Found")
        try await assertFetch(user + "..%2Fsecret.txt", in: frame, returns: "404 Not Found")
    }

    private func assertFetch(
        _ url: String,
        in frame: WebFrame,
        returns expected: String,
        line: UInt = #line
    ) async throws {
        let result = try await frame.webView.callAsyncJavaScript(
            """
            const response = await fetch(url)
            return `${response.status} ${await response.text()}`
            """,
            arguments: ["url": url],
            contentWorld: .page
        )

        XCTAssertEqual(result as? String, expected, url, line: line)
    }
}
