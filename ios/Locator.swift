import CoreLocation
import WebKit

/// Tells the page where the phone is, from the moment someone taps the location button. See web/location.js.
final class Locator: NSObject, WKScriptMessageHandler, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private weak var view: WKWebView?

    override init() {
        super.init()
        manager.delegate = self
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        view = message.webView
        if message.body as? Bool == true {
            manager.requestWhenInUseAuthorization()
            manager.startUpdatingLocation()
        } else {
            manager.stopUpdatingLocation()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let place = locations.last else { return }
        let (lat, lon) = (place.coordinate.latitude, place.coordinate.longitude)
        view?.evaluateJavaScript("locationFound(\(lat), \(lon), \(place.horizontalAccuracy))")
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        view?.evaluateJavaScript("locationFailed(\((error as? CLError)?.code == .denied))")
    }
}
