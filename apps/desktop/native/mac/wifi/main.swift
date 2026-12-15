// LANDrop's Wi-Fi helper for Macs: prints the name of the Wi-Fi this Mac is on, or nothing. macOS hides the name from
// apps without Location access, so `landrop-wifi ask` first asks for it (once; macOS remembers the answer), and plain
// `landrop-wifi` only reads, never asking.
import CoreLocation
import CoreWLAN
import Foundation

func name() -> String? { CWWiFiClient.shared().interface()?.ssid() }

final class Asker: NSObject, CLLocationManagerDelegate {
    let manager = CLLocationManager()
    func start() {
        manager.delegate = self
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() } else { finish() }
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus != .notDetermined { finish() }
    }
    func finish() {
        print(name() ?? "")
        exit(0)
    }
}

if CommandLine.arguments.dropFirst().first == "ask" {
    let asker = Asker()
    asker.start()
    // Nobody answered: say what can be read and go.
    DispatchQueue.main.asyncAfter(deadline: .now() + 120) { asker.finish() }
    RunLoop.main.run()
} else {
    print(name() ?? "")
}
