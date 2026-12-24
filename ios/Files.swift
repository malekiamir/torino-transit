import WebKit

/// What the app keeps on the phone: the timetable, what it has seen, and feeds fetched while it was closed.
enum Files {
    private static let folder: URL = {
        let folder = URL.applicationSupportDirectory.appending(path: "saved")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }()

    static func list() throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false))
    }

    static func read(_ name: String) throws -> Data {
        try Data(contentsOf: folder.appending(path: name))
    }

    static func write(_ data: Data, to name: String) throws {
        try data.write(to: folder.appending(path: name), options: .atomic)
    }

    static func remove(_ name: String) throws {
        try FileManager.default.removeItem(at: folder.appending(path: name))
    }
}

/// Writes and removes files for the page: { name, body } or just { name }. Reading goes through Pages.
final class FileWriter: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        guard let order = message.body as? [String: Any], let name = order["name"] as? String else {
            return (nil, "no file name")
        }
        do {
            if let body = order["body"] as? String {
                try Files.write(Data(body.utf8), to: name)
            } else {
                try Files.remove(name)
            }
            return (nil, nil)
        } catch {
            return (nil, "\(name): \(error.localizedDescription)")
        }
    }
}
