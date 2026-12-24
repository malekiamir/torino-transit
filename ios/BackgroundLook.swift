import BackgroundTasks

/// While the app is closed, iOS now and then lets it fetch the live feeds. The page goes through them when it is next
/// open: see catchUp in web/core/engine.js.
enum BackgroundLook {
    static let id = "look"

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: id)
        request.earliestBeginDate = .now + 15 * 60
        try? BGTaskScheduler.shared.submit(request)
    }

    static func run() async {
        let time = Int(Date.now.timeIntervalSince1970)
        async let positions = GTT.fetch("vehicle_position")
        async let trips = GTT.fetch("trip_update")
        guard let (positions, trips) = try? await (positions.0, trips.0) else { return }
        try? Files.write(positions, to: "look-\(time)-vehicle_position")
        try? Files.write(trips, to: "look-\(time)-trip_update")
    }
}
