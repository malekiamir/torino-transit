import Foundation

/// GTT's open data, which web pages are not allowed to read directly.
enum GTT {
    private static let addresses = [
        "vehicle_position": "https://percorsieorari.gtt.to.it/das_gtfsrt/vehicle_position.aspx",
        "trip_update": "https://percorsieorari.gtt.to.it/das_gtfsrt/trip_update.aspx",
        "alerts": "https://percorsieorari.gtt.to.it/das_gtfsrt/alerts.aspx",
        "timetable": "https://www.gtt.to.it/open_data/gtt_gtfs.zip",
    ]

    static func fetch(_ name: String, method: String = "GET") async throws -> (Data, HTTPURLResponse) {
        guard let address = addresses[name], let url = URL(string: address) else { throw URLError(.badURL) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60)
        request.httpMethod = method
        let (body, reply) = try await URLSession.shared.data(for: request)
        guard let reply = reply as? HTTPURLResponse, reply.statusCode == 200 else { throw URLError(.badServerResponse) }
        return (body, reply)
    }
}
