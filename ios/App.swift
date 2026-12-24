import SwiftUI

/// A thin shell around web/, which holds everything you see and all the logic. The shell only does what a web page
/// cannot: read GTT's feeds, keep files, find the phone's position, and fetch now and then while the app is closed.
@main
struct TorinoTransitApp: App {
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            ZStack {
                ProgressView() // seen until the page is drawn over it
                WebScreen()
            }
            .ignoresSafeArea()
        }
        .onChange(of: phase) {
            if phase == .background { BackgroundLook.schedule() }
        }
        .backgroundTask(.appRefresh(BackgroundLook.id)) {
            BackgroundLook.schedule() // the one after this
            await BackgroundLook.run()
        }
    }
}
