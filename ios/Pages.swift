import WebKit

/// Answers everything the page asks for: the app's own files, GTT's feeds, and what the app has saved.
final class Pages: NSObject, WKURLSchemeHandler {
    static let scheme = "transit"
    static let start = URL(string: "transit://localhost/index.html")!

    private static let types = [
        "html": "text/html", "css": "text/css", "js": "text/javascript", "mjs": "text/javascript",
        "json": "application/json", "svg": "image/svg+xml",
    ]
    private let web = Bundle.main.bundleURL.appending(path: "web")
    private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

    func webView(_ view: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        running[id] = Task {
            let (status, headers, body) = await answer(task.request)
            guard !Task.isCancelled, let url = task.request.url else { return } // the page has stopped waiting
            task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
            task.didReceive(body)
            task.didFinish()
            running[id] = nil
        }
    }

    func webView(_ view: WKWebView, stop task: any WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }

    private func answer(_ request: URLRequest) async -> (Int, [String: String], Data) {
        let path = String(request.url?.path(percentEncoded: false).dropFirst() ?? "")
        let json = ["Content-Type": "application/json"]
        do {
            if path.hasPrefix("gtt/") {
                let (body, reply) = try await GTT.fetch(String(path.dropFirst(4)), method: request.httpMethod ?? "GET")
                return (200, ["ETag": reply.value(forHTTPHeaderField: "ETag") ?? ""], body)
            }
            if path == "app.json" {
                let expires = Expiry.date.map { "\(Int($0.timeIntervalSince1970))" } ?? "null"
                return (200, json, Data("{\"expires\": \(expires)}".utf8))
            }
            if path == "saved/" {
                return (200, json, try JSONEncoder().encode(Files.list()))
            }
            if path.hasPrefix("saved/") {
                return (200, [:], try Files.read(String(path.dropFirst(6))))
            }
            let file = web.appending(path: path)
            let type = Self.types[file.pathExtension] ?? "application/octet-stream"
            return (200, ["Content-Type": type], try Data(contentsOf: file))
        } catch CocoaError.fileReadNoSuchFile {
            return (404, [:], Data())
        } catch {
            return (502, [:], Data()) // the page must not take this for a file that does not exist
        }
    }
}

/// When the app stops opening. Apps installed with a free Apple Account carry a pass that lasts seven days.
enum Expiry {
    static var date: Date? {
        guard let file = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let pass = try? Data(contentsOf: file),
              let start = pass.range(of: Data("<?xml".utf8)), let end = pass.range(of: Data("</plist>".utf8)),
              let content = try? PropertyListSerialization.propertyList(
                  from: pass.subdata(in: start.lowerBound..<end.upperBound), format: nil) as? [String: Any]
        else { return nil } // the simulator needs no pass
        return content["ExpirationDate"] as? Date
    }
}
