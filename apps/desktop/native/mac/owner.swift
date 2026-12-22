// Asks this Mac's owner to confirm it's them, with Touch ID or the login password, before AirVite clears a lot at
// once. The reason is the first argument, shown as "AirVite is trying to <reason>."
// Exits 0 when confirmed, 1 when not (cancelled or failed), 2 when the Mac has nothing to ask with.
import Foundation
import LocalAuthentication

let reason = CommandLine.arguments.dropFirst().first ?? "confirm it's you"
let context = LAContext()
var error: NSError?
guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { exit(2) }
context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in exit(ok ? 0 : 1) }
dispatchMain()
