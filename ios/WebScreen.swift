import SwiftUI
import WebKit

struct WebScreen: UIViewRepresentable {
    func makeCoordinator() -> Guide { Guide() }

    func makeUIView(context: Context) -> WKWebView {
        let settings = WKWebViewConfiguration()
        settings.setURLSchemeHandler(Pages(), forURLScheme: Pages.scheme)
        settings.userContentController.addScriptMessageHandler(FileWriter(), contentWorld: .page, name: "files")
        settings.userContentController.add(Locator(), name: "location")
        #if DEBUG
        Trial.listen(in: settings.userContentController)
        #endif
        let view = WKWebView(frame: .zero, configuration: settings)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.isOpaque = false // lets the spinner behind it show until the page is there
        view.backgroundColor = .clear
        view.scrollView.isScrollEnabled = false // the page scrolls its own parts
        view.scrollView.contentInsetAdjustmentBehavior = .never // and minds the notch itself
        view.load(URLRequest(url: Pages.start))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    /// Opens links in Safari, and starts the page again if iOS had to end it.
    final class Guide: NSObject, WKNavigationDelegate, WKUIDelegate {
        func webView(
            _ view: WKWebView, createWebViewWith settings: WKWebViewConfiguration, for action: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = action.request.url { UIApplication.shared.open(url) }
            return nil
        }

        func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
            #if DEBUG
            Trial.say("PAGE error: its process ended")
            #endif
            view.load(URLRequest(url: Pages.start))
        }

        #if DEBUG
        func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
            Trial.run(in: view)
        }
        #endif
    }
}
