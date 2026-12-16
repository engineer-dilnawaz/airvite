// LANDrop's Wi-Fi helper for Macs: prints the name of the Wi-Fi this Mac is on, or nothing. It only reads, at once:
// macOS gives the name only once LANDrop has Location access, which LANDrop's window asks for (macOS asks only an app).
import CoreWLAN

print(CWWiFiClient.shared().interface()?.ssid() ?? "")
