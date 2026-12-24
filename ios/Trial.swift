#if DEBUG
import WebKit

/// Lets ios/try.sh use the app in the simulator: runs the script given in TRY, and prints its result and any errors
/// in the page.
enum Trial {
    private static let environment = ProcessInfo.processInfo.environment

    static func listen(in controller: WKUserContentController) {
        controller.add(Printer(), name: "trial")
        let script = """
            const tell = (...parts) => webkit.messageHandlers.trial.postMessage(parts.map(String).join(' '));
            for (const level of ['warn', 'error']) console[level] = (...parts) => tell(level, ...parts);
            addEventListener('error', (event) => tell('error', event.message ?? event.target.src));
            addEventListener('unhandledrejection', (event) => tell('error', event.reason));
            """
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    static func run(in view: WKWebView) {
        Task {
            if environment["LOOK"] != nil { await BackgroundLook.run() }
            guard let script = environment["TRY"] else { return }
            do {
                let result = try await view.callAsyncJavaScript(script, contentWorld: .page)
                say("DONE \(result ?? "nothing")")
            } catch {
                say("DONE with an error: \(error)")
            }
        }
    }

    private static func say(_ text: String) {
        FileHandle.standardError.write(Data("\(text)\n".utf8))
    }

    private final class Printer: NSObject, WKScriptMessageHandler {
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            Trial.say("PAGE \(message.body)")
        }
    }
}
#endif
