import SwiftUI

@main
struct PlasticoApp: App {
    var body: some Scene {
        WindowGroup {
            WebScreen()
                .ignoresSafeArea()
                .background(Color(red: 0.929, green: 0.941, blue: 0.918))
        }
    }
}
