// Runs the finished Scriptable script with the engines it meets on the phone: JavaScriptCore plays Scriptable, and a
// WKWebView plays its web view. There is no WebKit for Windows, but GitHub's Macs have it.
//
//   swiftc -swift-version 5 stand-in.swift -o stand-in
//   ./stand-in stand-in.js "Torino Transit.js" <folder for pictures and kept files>

import AppKit
import JavaScriptCore
import WebKit

struct Trouble: Error, CustomStringConvertible {
    let description: String
}

@MainActor
final class StandIn: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private let prelude: String
    private let script: String
    private let folder: URL
    private let library: URL
    private let web: WKWebView
    private let window: NSWindow
    private var context: JSContext!
    private var timers: [Int: Timer] = [:]
    private var lastTimer = 0
    private var pieces = 0
    private var most: UInt64 = 0 // of the page's memory, since the last stage()
    private var loads = 0
    private var ended: String?
    private var whenLoaded: JSValue?
    private var whenTold: JSValue?
    private var whenClosed: JSValue?

    init(prelude: String, script: String, folder: URL) throws {
        self.prelude = prelude
        self.script = script
        self.folder = folder
        library = folder.appending(path: "library")
        try? FileManager.default.removeItem(at: library)
        try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
        let settings = WKWebViewConfiguration()
        web = WKWebView(frame: .zero, configuration: settings) // in no window yet: Scriptable loads a page before it shows it
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 430, height: 850), styleMask: [.titled], backing: .buffered, defer: false)
        super.init()
        web.navigationDelegate = self
        settings.userContentController.add(self, name: "completion")
        settings.userContentController.add(self, name: "log")
        settings.userContentController.addUserScript(WKUserScript(source: """
            const log = (text) => webkit.messageHandlers.log.postMessage(text);
            window.completion = (value) => webkit.messageHandlers.completion.postMessage(value);
            for (const kind of ['warn', 'error']) console[kind] = (...what) => log(`page ${kind}: ${what.join(' ')}`);
            addEventListener('error', (event) => log(`PAGE ERROR: ${event.message}`));
            addEventListener('unhandledrejection', (event) => log(`PAGE ERROR: ${event.reason}`));
            addEventListener('securitypolicyviolation', (event) => log(`PAGE ERROR: not allowed: ${event.violatedDirective} ${event.blockedURI}`));
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    // MARK: what Scriptable does

    private func run(config: String) {
        ended = nil
        whenClosed = nil
        context = JSContext()
        context.exceptionHandler = { _, error in print("SCRIPT ERROR: \(error?.toString() ?? "?")") }
        let native = JSValue(newObjectIn: context)!

        let fetch: @convention(block) (String, [String: String], JSValue) -> Void = { address, headers, done in
            var request = URLRequest(url: URL(string: address)!, cachePolicy: .reloadIgnoringLocalCacheData)
            request.allHTTPHeaderFields = headers
            URLSession.shared.dataTask(with: request) { body, reply, error in
                DispatchQueue.main.async {
                    guard let reply = reply as? HTTPURLResponse, let body else {
                        done.call(withArguments: [error?.localizedDescription ?? "no answer"])
                        return
                    }
                    if address.hasSuffix(".zip"), body.count > 1 { self.stage("the download has arrived") }
                    var fields: [String: String] = [:]
                    for (name, value) in reply.allHeaderFields { fields["\(name)"] = "\(value)" }
                    let answer: [String: Any] = [
                        "statusCode": reply.statusCode, "headers": fields, "body": body.base64EncodedString(),
                    ]
                    done.call(withArguments: [NSNull(), answer])
                }
            }.resume()
        }
        let disk: @convention(block) (String, String, String) -> Any? = { what, path, body in
            let files = FileManager.default
            switch what {
            case "exists": return files.fileExists(atPath: path)
            case "make": return (try? files.createDirectory(atPath: path, withIntermediateDirectories: false)) != nil
            case "list": return (try? files.contentsOfDirectory(atPath: path)) ?? []
            case "read": return files.contents(atPath: path)?.base64EncodedString()
            case "write":
                if path.hasSuffix("timetable.json") { self.stage("the timetable is converted") }
                return files.createFile(atPath: path, contents: Data(base64Encoded: body))
            default: return (try? files.removeItem(atPath: path)) != nil
            }
        }
        let encode: @convention(block) (String) -> String = { Data($0.utf8).base64EncodedString() }
        let decode: @convention(block) (String) -> String = { String(decoding: Data(base64Encoded: $0) ?? Data(), as: UTF8.self) }
        let log: @convention(block) (String) -> Void = { print("  \($0)") }
        let load: @convention(block) (String, String, JSValue) -> Void = { [unowned self] html, base, done in
            whenLoaded = done
            web.loadHTMLString(html, baseURL: URL(string: base))
        }
        let evaluate: @convention(block) (String, Bool, JSValue) -> Void = { [unowned self] code, waits, done in
            if waits { whenTold = done }
            if code.utf8.count > 1_000_000 {
                pieces += 1
            } else if pieces > 0 {
                stage("the page has the download, in \(pieces) pieces")
                pieces = 0
            }
            web.evaluateJavaScript(code) { value, error in
                if let error {
                    done.call(withArguments: [error.localizedDescription])
                } else if !waits {
                    done.call(withArguments: [NSNull(), value ?? NSNull()])
                }
            }
        }
        let present: @convention(block) (JSValue) -> Void = { [unowned self] done in
            whenClosed = done
            window.contentView = web
            window.orderFrontRegardless()
        }
        let shrink: @convention(block) () -> Void = { [unowned self] in ended = "ran code in the page while it slid in" }
        let alert: @convention(block) (String, String, String, JSValue) -> Void = { title, message, _, done in
            print("  ALERT: \(title) \(message)")
            done.call(withArguments: [NSNull(), 0])
        }
        let schedule: @convention(block) (Double, JSValue) -> Int = { [unowned self] ms, then in
            lastTimer += 1
            let id = lastTimer
            timers[id] = Timer.scheduledTimer(withTimeInterval: ms / 1000, repeats: false) { _ in
                MainActor.assumeIsolated {
                    self.timers[id] = nil
                    then.call(withArguments: [])
                }
            }
            return id
        }
        let cancel: @convention(block) (Int) -> Void = { [unowned self] id in timers.removeValue(forKey: id)?.invalidate() }

        let offered: [(String, Any)] = [
            ("fetch", fetch), ("disk", disk), ("encode", encode), ("decode", decode), ("log", log), ("load", load),
            ("evaluate", evaluate), ("present", present), ("shrink", shrink), ("alert", alert), ("schedule", schedule),
            ("cancel", cancel),
            ("library", library.path(percentEncoded: false)),
        ]
        for (name, what) in offered { native.setObject(what, forKeyedSubscript: name as NSString) }
        context.setObject(native, forKeyedSubscript: "native" as NSString)
        let finish: @convention(block) (String) -> Void = { [unowned self] how in ended = how }
        context.setObject(finish, forKeyedSubscript: "finish" as NSString)

        context.evaluateScript(prelude)
        context.evaluateScript("""
            const config = \(config);
            (async () => {
            \(script)
            })().then(() => finish('completed'), (error) => finish(`failed: ${error}`));
            """)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        loads += 1
        whenLoaded?.call(withArguments: [])
        whenLoaded = nil
    }

    func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
        print("  the page's process has ended")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "completion" else { return print("  \(message.body)") }
        let done = whenTold
        whenTold = nil
        done?.call(withArguments: [NSNull(), message.body])
    }

    // MARK: what a person does

    private func page(_ code: String) async throws -> Any? {
        try await web.callAsyncJavaScript(code, arguments: [:], in: nil, contentWorld: .page)
    }

    private func until(_ what: String, seconds: Double = 60, _ test: () async throws -> Bool) async throws {
        let started = Date()
        while !((try? await test()) ?? false) {
            if let ended, ended != "completed" { throw Trouble(description: "\(what): the script \(ended)") }
            if Date().timeIntervalSince(started) > seconds {
                let notice = try? await page("return document.getElementById('notice')?.textContent")
                throw Trouble(description: "\(what): not within \(seconds) s; notice: \(String(describing: notice ?? nil))")
            }
            try await Task.sleep(for: .milliseconds(100))
        }
        print("\(what): \(String(format: "%.1f", Date().timeIntervalSince(started))) s")
    }

    /// The memory the page takes now, and the most it has ever taken. iOS ends pages that take too much.
    private func memory() -> (now: UInt64, ever: UInt64) {
        guard let page = web.value(forKey: "_webProcessIdentifier") as? Int32 else { return (0, 0) }
        var usage = rusage_info_v4()
        let failed = withUnsafeMutablePointer(to: &usage) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(page, RUSAGE_INFO_V4, $0) }
        }
        return failed == 0 ? (usage.ri_phys_footprint, usage.ri_lifetime_max_phys_footprint) : (0, 0)
    }

    private func stage(_ what: String) {
        let now = memory().now
        print("  \(what): the page takes \(now / 1_000_000) MB, and took up to \(max(most, now) / 1_000_000) MB on the way")
        most = 0
    }

    private func live() async throws -> Bool {
        try await page("return /^(GTT only sends positions.*)?$/.test(document.getElementById('notice').textContent)") as? Bool == true
    }

    private func picture(_ name: String) async throws {
        let image = try await web.takeSnapshot(configuration: nil)
        guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
              let png = bitmap.representation(using: .png, properties: [:]) else { return }
        try png.write(to: folder.appending(path: "\(name).png"))
    }

    /// Notifications for two trips of tomorrow: set, set to another time in the menu, tapped while the app is open, and removed.
    private func notifications() async throws {
        let told = { try await self.page("return document.querySelector('.trip .told')?.textContent") as? String }
        let set = { () -> String in
            try await self.until("the offer to tell when to leave", seconds: 20) {
                try await self.page("return !!document.querySelector('.trip [data-key=\"tell me\"]')") as? Bool == true
            }
            _ = try await self.page("document.querySelector('.trip [data-key=\"tell me\"]').click()")
            try await self.until("a notification", seconds: 20) { try await told() != nil }
            return try await told()!
        }
        let choose = { (minutes: Int) -> String in
            let before = try await told()
            _ = try await self.page("const menu = document.querySelector('.trip select'); menu.value = '\(minutes)'; menu.dispatchEvent(new Event('change'))")
            try await self.until("\(minutes) minutes before", seconds: 20) { try await told() != before }
            return try await told()!
        }
        let arrive = { (time: String) in
            _ = try await self.page("const field = document.getElementById('trip-by'); field.value = '\(time)'; field.dispatchEvent(new Event('change'))")
        }
        _ = try await page("document.querySelector('input[name=when][value=by]').click()")
        let usual = try await set()
        let early = try await choose(15)
        try await arrive("13:00")
        let other = try await [set(), choose(30)]
        try await arrive("09:00") // its menu takes the place of the other one
        try await until("the first trip again", seconds: 20) { try await told() == early }
        let menu = try await page("return document.querySelector('.trip select').selectedOptions[0].textContent") as? String
        guard menu == "15 min before" else { throw Trouble(description: "the menu says \(menu ?? "nothing")") }
        guard try await choose(5) == usual else { throw Trouble(description: "the menu has changed another notification") }
        print("notifications:", usual, early, other)
        try await picture("notification")

        _ = context.evaluateScript("Notification.tapped = [...Notification.pending.values()][0]")
        _ = try await page("document.dispatchEvent(new Event('visibilitychange'))") // as when a tap brings the app back
        try await until("a tap opens the trip", seconds: 20) { try await self.page("return !!document.querySelector('#sheet[open] .told')") as? Bool == true }
        try await Task.sleep(for: .milliseconds(500))
        try await picture("tapped")
        _ = try await page("document.querySelector('#sheet [data-key=remove]').click()")
        try await until("only the other one is left", seconds: 20) {
            try await self.page("return !document.querySelector('#sheet[open], .trip .told') && document.querySelectorAll('.told-list li').length === 1") as? Bool == true
        }
        _ = try await page("document.querySelector('.told-list .close').click()")
        try await until("both are removed", seconds: 20) {
            guard self.context.evaluateScript("Notification.pending.size").toInt32() == 0 else { return false }
            return try await self.page("return !document.querySelector('.told-list')") as? Bool == true
        }
    }

    func check() async throws {
        run(config: "{ runsInWidget: true }")
        try await until("the widget has looked") { self.ended == "completed" }

        run(config: "{ runsInApp: true }")
        try await until("the app is on screen") { self.whenClosed != nil }
        let start = Date()
        try await Task.sleep(for: .milliseconds(700))
        try await picture("start")
        let watch = Task {
            while !Task.isCancelled {
                most = max(most, memory().now)
                try await Task.sleep(for: .milliseconds(20))
            }
        }
        try await until("first start") { try await self.live() }
        watch.cancel()
        stage("the first start is done")
        let limit: UInt64 = 700 // MB; iPhones are said to end a page at about 1500
        guard memory().ever / 1_000_000 < limit else { throw Trouble(description: "the page took \(memory().ever / 1_000_000) MB") }
        try await Task.sleep(for: .seconds(4))
        try await picture("map")

        _ = try await page("document.querySelector('.maplibregl-ctrl-geolocate').click()")
        try await until("the location dot", seconds: 15) {
            try await self.page("return !!document.querySelector('.maplibregl-user-location-dot')") as? Bool == true
        }
        try await Task.sleep(for: .seconds(2))
        try await picture("here")

        // The line chooser, the first line with its path and vehicles, and the list of its stops.
        for (name, button) in [("chooser", "#pick-line"), ("line", ".line-grid button:not(.wide)"), ("stops", "#card .actions button")] {
            _ = try await page("document.querySelector('\(button)').click()")
            try await Task.sleep(for: .seconds(2))
            try await picture(name)
        }
        _ = try await page("document.getElementById('close-sheet').click()")
        _ = try await page("document.querySelector('input[name=show][value=late]').click()")
        try await Task.sleep(for: .seconds(2))
        try await picture("late")
        _ = try await page("document.querySelector('input[name=show][value=now]').click()")

        // What leaves around here, and the vehicle of the first one that somebody sees. Late at night there may be none.
        _ = try await page("document.querySelector('[data-view=near]').click()")
        try await until("what leaves near here", seconds: 20) {
            try await self.page("return !!document.querySelector('#near-list :is(li, .card)')") as? Bool == true
        }
        print("near:", try await page("return document.getElementById('near-view').innerText.slice(0, 200)") ?? "none")
        try await picture("near")
        _ = try await page("const rows = '#near-list li > button'; (document.querySelector(`${rows}:has(.dot)`) ?? document.querySelector(rows))?.click()")
        try await Task.sleep(for: .seconds(2))
        try await picture("departure")

        // A trip from here to a stop that is looked up by its name.
        _ = try await page("document.querySelector('[data-view=trips]').click()")
        _ = try await page("document.getElementById('trip-to').click()")
        try await until("the list of stops", seconds: 20) {
            try await self.page("return !!document.querySelector('#sheet input')") as? Bool == true
        }
        _ = try await page("const field = document.querySelector('#sheet input'); field.value = 'politecnico'; field.dispatchEvent(new Event('input'))")
        try await picture("search")
        _ = try await page("document.querySelector('#sheet li button').click()")
        try await until("an answer", seconds: 20) {
            try await self.page("return /^(?!Working|Finding|Where|The app)./.test(document.getElementById('trip-answer').innerText)") as? Bool == true
        }
        print("trip:", try await page("return document.getElementById('trip-answer').innerText.slice(0, 200)") ?? "none")
        try await notifications()

        for view in ["trips", "lines", "about"] {
            _ = try await page("document.querySelector('[data-view=\(view)]').click()")
            try await Task.sleep(for: .milliseconds(300))
            try await picture(view)
        }
        print("lines listed:", try await page("return document.querySelectorAll('#line-list li').length") ?? "none")
        print("about says:", try await page("return document.getElementById('seen').innerText") ?? "nothing")
        _ = try await page("document.querySelector('#about-view a').click()")

        let refused = try await page("""
            try {
              await fetch('https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.css', { integrity: 'sha384-' + btoa('x'.repeat(48)) });
              return 'NO, it was accepted';
            } catch { return 'yes'; }
            """)
        print("a file with the wrong fingerprint is refused:", refused ?? "?")

        // What iOS does to pages in the background when memory is short. WebKit has a method for that, but on macOS 26.3 it leaves
        // the process alive and the web view stuck, so this ends the process from outside.
        try await Task.sleep(for: .seconds(max(0, 21 - Date().timeIntervalSince(start))))
        let before = loads
        guard let process = web.value(forKey: "_webProcessIdentifier") as? Int32, kill(process, SIGKILL) == 0 else {
            throw Trouble(description: "the page's process could not be ended")
        }
        try await until("the page is back after its process was ended", seconds: 40) {
            guard self.loads > before else { return false }
            return try await self.live()
        }
        whenClosed?.call(withArguments: [])
        try await until("closed") { self.ended == "completed" }
        print("kept:", try FileManager.default.contentsOfDirectory(atPath: library.appending(path: "torino-transit").path(percentEncoded: false)))
    }
}

setvbuf(stdout, nil, _IONBF, 0)
let words = CommandLine.arguments
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
Task { @MainActor in
    do {
        let stand = try StandIn(
            prelude: String(contentsOfFile: words[1], encoding: .utf8), script: String(contentsOfFile: words[2], encoding: .utf8),
            folder: URL(filePath: words[3]))
        try await stand.check()
        exit(0)
    } catch {
        print("FAILED: \(error)")
        exit(1)
    }
}
app.run()
