// Runs the finished Scriptable script in the iPhone simulator: see phone.sh. Like Scriptable, it loads the page while it
// is out of sight and then shows it on the whole screen, with one button to close it and one to share it.

import JavaScriptCore
import UIKit
import WebKit

@main
final class StandInApp: UIResponder, UIApplicationDelegate {}

@objc(Scene)
final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var standIn: StandIn?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let list = UIViewController() // in Scriptable, the list of scripts
        list.view.backgroundColor = .systemTeal // cannot be mistaken for a white page
        let window = UIWindow(windowScene: scene)
        window.rootViewController = list
        window.makeKeyAndVisible()
        self.window = window
        standIn = StandIn(over: list, variant: ProcessInfo.processInfo.environment["VARIANT"] ?? "as-is")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { MainActor.assumeIsolated { self.standIn!.run() } }
    }
}

@MainActor
final class StandIn: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private let list: UIViewController
    private let variant: String
    private let library = URL.libraryDirectory
    private let clock: DateFormatter = {
        let clock = DateFormatter()
        clock.dateFormat = "HH:mm:ss.SS"
        clock.timeZone = .gmt
        return clock
    }()
    private let web: WKWebView
    private var context: JSContext!
    private var timers: [Int: Timer] = [:]
    private var lastTimer = 0
    private var whenLoaded: JSValue?
    private var whenTold: JSValue?
    private var whenClosed: JSValue?

    init(over list: UIViewController, variant: String) {
        self.list = list
        self.variant = variant
        let settings = WKWebViewConfiguration()
        web = WKWebView(frame: .zero, configuration: settings)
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
            document.addEventListener('visibilitychange', () => log(`the page is now ${document.visibilityState}`));
            let frames = 0;
            const count = () => { frames++; requestAnimationFrame(count); };
            requestAnimationFrame(count);
            const box = (which) => {
              const r = document.querySelector(which)?.getBoundingClientRect();
              return `${which} ${r ? [r.x, r.y, r.width, r.height].map(Math.round).join(' ') : 'none'}`;
            };
            window.look = () => [
              `${frames} frames`, document.visibilityState, `inner ${innerWidth}x${innerHeight}`,
              `visual ${Math.round(visualViewport.width)}x${Math.round(visualViewport.height)} at ${Math.round(visualViewport.pageTop)}`,
              box('body'), box('#notice'), box('.tabs'), box('canvas'),
              `painted ${performance.getEntriesByType('paint').map((e) => Math.round(e.startTime)).join(' ') || 'never'}`,
              `"${document.getElementById('notice')?.textContent ?? document.body?.innerText.slice(0, 40)}"`,
            ].join(', ');
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if !variant.hasSuffix("map") { // on virtual Macs, the simulator's graphics driver may crash when the map draws
            settings.userContentController.addUserScript(WKUserScript(source: """
                for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
                  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
                    if (kind?.prototype[name]) kind.prototype[name] = () => {};
                  }
                }
                """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
    }

    private func say(_ text: String) {
        fputs("\(clock.string(from: Date()))  \(text)\n", stderr)
    }

    private func script() -> String {
        if variant.hasPrefix("control") {
            return """
                const web = new WebView();
                await web.loadHTML(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
                  <body style="font: 40px system-ui; background: gold"><p>A plain page</p>`, 'https://torino-transit.invalid/');
                await web.present(true);
                """
        }
        let file = Bundle.main.url(forResource: "Torino Transit", withExtension: "js")!
        var text = try! String(contentsOf: file, encoding: .utf8)
        func swap(_ old: String, _ new: String) {
            if !text.contains(old) { say("FAILED: the script has no \(old)") }
            text = text.replacingOccurrences(of: old, with: new)
        }
        if variant.hasPrefix("shown-first") {
            let present = "let closed = false;\n  const closing = web.present(true).then(() => (closed = true));"
            swap("await web.loadHTML(PAGE, HOME);\n  \(present)", "\(present)\n  await web.loadHTML(PAGE, HOME);")
        }
        if variant.hasPrefix("layout") {
            swap("height: 100dvh;", "height: 100%;")
            swap(".view { position: fixed;", ".view { position: absolute;")
            swap(".tabs {\n  position: fixed;", ".tabs {\n  position: absolute;")
        }
        return text
    }

    func run() {
        say("variant \(variant), iOS \(UIDevice.current.systemVersion), screen \(list.view.bounds.size)")
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            MainActor.assumeIsolated {
                self.web.evaluateJavaScript("window.look?.() ?? 'no page'") { found, error in
                    self.say("web view \(self.web.frame), \(found ?? error?.localizedDescription ?? "nothing")")
                }
            }
        }
        context = JSContext()
        context.exceptionHandler = { [unowned self] _, error in say("SCRIPT ERROR: \(error?.toString() ?? "?")") }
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
                    self.say("\(address): \(reply.statusCode), \(body.count) bytes")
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
            case "write": return files.createFile(atPath: path, contents: Data(base64Encoded: body))
            default: return (try? files.removeItem(atPath: path)) != nil
            }
        }
        let encode: @convention(block) (String) -> String = { Data($0.utf8).base64EncodedString() }
        let decode: @convention(block) (String) -> String = { String(decoding: Data(base64Encoded: $0) ?? Data(), as: UTF8.self) }
        let log: @convention(block) (String) -> Void = { [unowned self] in say($0) }
        let load: @convention(block) (String, String, JSValue) -> Void = { [unowned self] html, base, done in
            say("load")
            whenLoaded = done
            web.loadHTMLString(html, baseURL: URL(string: base))
        }
        let evaluate: @convention(block) (String, Bool, JSValue) -> Void = { [unowned self] code, waits, done in
            if waits { whenTold = done }
            web.evaluateJavaScript(code) { value, error in
                if let error {
                    done.call(withArguments: [error.localizedDescription])
                } else if !waits {
                    done.call(withArguments: [NSNull(), value ?? NSNull()])
                }
            }
        }
        let present: @convention(block) (JSValue) -> Void = { [unowned self] done in
            say("present")
            whenClosed = done
            let screen = UIViewController()
            screen.view.backgroundColor = .systemBackground
            web.frame = screen.view.bounds
            web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            screen.view.addSubview(web)
            screen.navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .close, target: nil, action: nil)
            screen.navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .action, target: nil, action: nil)
            let bars = UINavigationController(rootViewController: screen)
            bars.modalPresentationStyle = .fullScreen
            list.present(bars, animated: true) { self.say("on screen") }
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
            ("evaluate", evaluate), ("present", present), ("schedule", schedule), ("cancel", cancel),
            ("library", library.path(percentEncoded: false)),
        ]
        for (name, what) in offered { native.setObject(what, forKeyedSubscript: name as NSString) }
        context.setObject(native, forKeyedSubscript: "native" as NSString)
        let finish: @convention(block) (String) -> Void = { [unowned self] how in say("the script \(how)") }
        context.setObject(finish, forKeyedSubscript: "finish" as NSString)

        let prelude = Bundle.main.url(forResource: "stand-in", withExtension: "js")!
        context.evaluateScript(try! String(contentsOf: prelude, encoding: .utf8))
        context.evaluateScript("""
            const config = { runsInApp: true };
            (async () => {
            \(script())
            })().then(() => finish('completed'), (error) => finish(`failed: ${error}`));
            """)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        say("loaded")
        whenLoaded?.call(withArguments: [])
        whenLoaded = nil
    }

    func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
        say("THE PAGE'S PROCESS HAS ENDED")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "completion" else { return say("\(message.body)") }
        let done = whenTold
        whenTold = nil
        done?.call(withArguments: [NSNull(), message.body])
    }
}
